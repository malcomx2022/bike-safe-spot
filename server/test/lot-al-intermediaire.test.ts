import { describe, it, expect, afterEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { api, signup, auth, ADMIN_CODE, createApprovedConcierge, window, pinCommissionRate } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { env, assertProductionHostCompliance } from '../src/env.js';
import { sentEmails } from '../src/email.js';
import { validSiret, sendInsuranceExpiryNotices, INSURANCE_NOTICE_DAYS } from '../src/hostCompliance.js';
import { promoteDueHostTerms, HOST_NOTICE_DAYS } from '../src/hostTerms.js';
import { commissionTerms } from '../src/settlement.js';
import { getSettings, SCHEDULED_PENALTY_KEY } from '../src/platformSettings.js';
import { purgeDecidedReports } from '../src/retention.js';
import { productionReadiness } from '../src/integrations.js';
import { exportUserData, anonymizeUser } from '../src/gdpr.js';

const DAY = 86_400_000;
const SIRET = '73282932000074';
const isoDay = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);
const pdf = () => Buffer.from('%PDF-1.4\n% attestation de test\n%%EOF\n');
const adminAccount = () => signup('admin', { adminCode: ADMIN_CODE });
const emailsTo = (to: string) => sentEmails.filter((e) => e.to === to);

const professional = {
  host_status: 'professional',
  legal_name: 'Vélo Garde SARL',
  siret: '732 829 320 00074',
  vat_number: 'fr40732829320',
  tax_address: '12 rue de la République, 69002 Lyon',
};

function uploadInsurance(token: string, fields: Record<string, string> = {}, file: Buffer | null = pdf(), name = 'attestation.pdf') {
  const req = api().post('/api/profiles/me/insurance').set(auth(token));
  const values = { insurer: 'Assureur Test', policy_number: 'POL-123', valid_until: isoDay(200), attestation: 'true', ...fields };
  for (const [k, v] of Object.entries(values)) req.field(k, v);
  if (file) req.attach('file', file, { filename: name, contentType: name.endsWith('.pdf') ? 'application/pdf' : 'image/png' });
  return req;
}

/** Hôte conforme : statut professionnel complet et attestation acceptée. */
async function makeCompliant(ownerToken: string, adminToken: string) {
  expect((await api().put('/api/profiles/me/host-info').set(auth(ownerToken)).send(professional)).status).toBe(200);
  const up = await uploadInsurance(ownerToken);
  expect(up.status).toBe(201);
  const ok = await api().post(`/api/compliance/insurance/${up.body.id}/accept`).set(auth(adminToken)).send({});
  expect(ok.status).toBe(200);
  return up.body.id as string;
}

async function newSite(ownerToken: string) {
  const res = await api()
    .post('/api/concierges')
    .set(auth(ownerToken))
    .send({ name: `AL-${randomUUID().slice(0, 8)}`, address: '3 quai Test', city: 'Lyon', postal_code: '69002', hourly_rate: 2, daily_rate: 15, capacity: 2 });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

afterEach(() => {
  env.hostComplianceRequired = false;
});

describe('Lot AL — D3 : statut de l’hôte et données DAC7', () => {
  it('SIRET : 14 chiffres et clé de Luhn', () => {
    expect(validSiret(SIRET)).toBe(true);
    expect(validSiret('73282932000075')).toBe(false);
    expect(validSiret('1234')).toBe(false);
  });

  it('professionnel : SIRET contrôlé, TVA normalisée, déclaration tracée sans les données', async () => {
    const owner = await signup('owner');
    const empty = await api().get('/api/profiles/me/host-info').set(auth(owner.token));
    expect(empty.body).toMatchObject({ host_status: null, complete: false });

    const bad = await api().put('/api/profiles/me/host-info').set(auth(owner.token)).send({ ...professional, siret: '73282932000075' });
    expect(bad.status).toBe(400);

    const ok = await api().put('/api/profiles/me/host-info').set(auth(owner.token)).send(professional);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ host_status: 'professional', siret: SIRET, vat_number: 'FR40732829320', complete: true });

    const log = await prisma.auditLog.findFirst({ where: { action: 'host_info.update', actorId: owner.userId } });
    expect(log?.metadata).toEqual({ host_status: 'professional', from: null });
    expect(JSON.stringify(log?.metadata)).not.toContain(SIRET);
  });

  it('particulier : majeur, numéro fiscal, nom exigé ; les champs pro sont vidés', async () => {
    const owner = await signup('owner');
    await api().put('/api/profiles/me/host-info').set(auth(owner.token)).send(professional);
    const individual = { host_status: 'individual', birth_date: '1990-05-14', tax_address: '8 avenue Test, 69003 Lyon', tax_id: '1234567890123' };

    const minor = await api().put('/api/profiles/me/host-info').set(auth(owner.token)).send({ ...individual, birth_date: isoDay(-365 * 10) });
    expect(minor.status).toBe(400);

    await prisma.profile.update({ where: { id: owner.userId }, data: { fullName: '' } });
    const noName = await api().put('/api/profiles/me/host-info').set(auth(owner.token)).send(individual);
    expect(noName.status).toBe(400);

    await prisma.profile.update({ where: { id: owner.userId }, data: { fullName: 'Camille Hôte' } });
    const ok = await api().put('/api/profiles/me/host-info').set(auth(owner.token)).send(individual);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ host_status: 'individual', birth_date: '1990-05-14', siret: null, legal_name: null, complete: true });
  });

  it('réservé à l’hôte et à l’admin', async () => {
    const cyclist = await signup('cyclist');
    expect((await api().get('/api/profiles/me/host-info').set(auth(cyclist.token))).status).toBe(403);
    expect((await uploadInsurance(cyclist.token)).status).toBe(403);
  });

  it('la fiche publique ne montre que la qualité de l’hôte', async () => {
    const { concierge, owner } = await createApprovedConcierge(1);
    let detail = await api().get(`/api/concierges/${concierge.id}`);
    expect(detail.body.host_status).toBeNull();

    await api().put('/api/profiles/me/host-info').set(auth(owner.token)).send(professional);
    detail = await api().get(`/api/concierges/${concierge.id}`);
    expect(detail.body.host_status).toBe('professional');
    const body = JSON.stringify(detail.body);
    expect(body).not.toContain(SIRET);
    expect(body).not.toContain('Vélo Garde SARL');
    expect(body).not.toContain('République');

    const list = await api().get('/api/concierges');
    const row = list.body.find((c: { id: string }) => c.id === concierge.id);
    expect(row.host_status).toBe('professional');
    expect(JSON.stringify(row)).not.toContain(SIRET);
  });
});

describe('Lot AL — D1 : attestation d’assurance', () => {
  it('dépôt : fichier exigé, signature PDF, échéance future, attestation des montants', async () => {
    const owner = await signup('owner');
    expect((await uploadInsurance(owner.token, {}, null)).status).toBe(400);
    expect((await uploadInsurance(owner.token, {}, Buffer.from('pas un pdf'))).status).toBe(400);
    expect((await uploadInsurance(owner.token, { valid_until: isoDay(-1) })).status).toBe(400);
    expect((await uploadInsurance(owner.token, { attestation: 'false' })).status).toBe(400);

    const ok = await uploadInsurance(owner.token);
    expect(ok.status).toBe(201);
    expect(ok.body.status).toBe('pending');
    expect(JSON.stringify(ok.body)).not.toMatch(/file_key|\/uploads\//);
    const mine = await api().get('/api/profiles/me/insurance').set(auth(owner.token));
    expect(mine.body.certificates).toHaveLength(1);
    expect(mine.body.current_id).toBeNull();
  });

  it('trois attestations en attente au plus', async () => {
    const owner = await signup('owner');
    for (let i = 0; i < 3; i += 1) expect((await uploadInsurance(owner.token)).status).toBe(201);
    expect((await uploadInsurance(owner.token)).status).toBe(409);
  });

  it('admin : file, fichier en flux tracé, décision unique, hôte prévenu', async () => {
    const owner = await signup('owner');
    const admin = await adminAccount();
    const up = await uploadInsurance(owner.token);

    expect((await api().get('/api/compliance/insurance').set(auth(owner.token))).status).toBe(403);
    const queue = await api().get('/api/compliance/insurance').query({ status: 'pending', limit: 100 }).set(auth(admin.token));
    expect(queue.status).toBe(200);
    expect(queue.body.counts.pending).toBeGreaterThanOrEqual(1);

    const file = await api().get(`/api/compliance/insurance/${up.body.id}/file`).set(auth(admin.token));
    expect(file.status).toBe(200);
    expect(file.headers['cache-control']).toContain('no-store');
    expect(file.headers['content-type']).toContain('application/pdf');
    expect(await prisma.auditLog.count({ where: { action: 'insurance.read', targetId: up.body.id } })).toBe(1);

    const noReason = await api().post(`/api/compliance/insurance/${up.body.id}/reject`).set(auth(admin.token)).send({});
    expect(noReason.status).toBe(400);

    const accepted = await api().post(`/api/compliance/insurance/${up.body.id}/accept`).set(auth(admin.token)).send({});
    expect(accepted.status).toBe(200);
    expect(accepted.body.status).toBe('accepted');
    const again = await api().post(`/api/compliance/insurance/${up.body.id}/reject`).set(auth(admin.token)).send({ reason: 'Trop tard' });
    expect(again.status).toBe(409);
    expect(emailsTo(owner.email).length).toBeGreaterThanOrEqual(1);

    const mine = await api().get('/api/profiles/me/insurance').set(auth(owner.token));
    expect(mine.body.current_id).toBe(up.body.id);
  });

  it('échéances : un avertissement à J-30, un à l’échéance, jamais deux fois', async () => {
    const owner = await signup('owner');
    const admin = await adminAccount();
    const id = await makeCompliant(owner.token, admin.token);
    await prisma.insuranceCertificate.update({ where: { id }, data: { validUntil: new Date(isoDay(INSURANCE_NOTICE_DAYS - 2) + 'T00:00:00Z') } });

    const before = emailsTo(owner.email).length;
    await sendInsuranceExpiryNotices();
    await sendInsuranceExpiryNotices();
    expect(emailsTo(owner.email).length).toBe(before + 1);
    expect((await prisma.insuranceCertificate.findUniqueOrThrow({ where: { id } })).expirySoonNoticeAt).not.toBeNull();

    await prisma.insuranceCertificate.update({ where: { id }, data: { validUntil: new Date(isoDay(-1) + 'T00:00:00Z') } });
    await sendInsuranceExpiryNotices();
    await sendInsuranceExpiryNotices();
    expect(emailsTo(owner.email).length).toBe(before + 2);
  });
});

describe('Lot AL — approbation d’une fiche', () => {
  it('HOST_COMPLIANCE_REQUIRED : 409 tant que l’hôte n’est ni identifié ni assuré', async () => {
    env.hostComplianceRequired = true;
    const owner = await signup('owner');
    const admin = await adminAccount();
    const siteId = await newSite(owner.token);

    const refused = await api().post(`/api/concierges/${siteId}/approve`).set(auth(admin.token));
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/statut d.hôte/i);
    expect(refused.body.error).toMatch(/assurance/i);

    await makeCompliant(owner.token, admin.token);
    const approved = await api().post(`/api/concierges/${siteId}/approve`).set(auth(admin.token));
    expect(approved.status).toBe(200);
  });

  it('une attestation échue ne compte plus', async () => {
    env.hostComplianceRequired = true;
    const owner = await signup('owner');
    const admin = await adminAccount();
    const id = await makeCompliant(owner.token, admin.token);
    await prisma.insuranceCertificate.update({ where: { id }, data: { validUntil: new Date(isoDay(-1) + 'T00:00:00Z') } });
    const siteId = await newSite(owner.token);
    expect((await api().post(`/api/concierges/${siteId}/approve`).set(auth(admin.token))).status).toBe(409);
  });

  it('production : refusé désactivé ; élément requis de la mise en ligne', async () => {
    expect(() => assertProductionHostCompliance({ nodeEnv: 'production', hostComplianceRequired: false })).toThrow(/HOST_COMPLIANCE_REQUIRED/);
    expect(() => assertProductionHostCompliance({ nodeEnv: 'production', hostComplianceRequired: true })).not.toThrow();
    expect(() => assertProductionHostCompliance({ nodeEnv: 'development', hostComplianceRequired: false })).not.toThrow();
    const items = await productionReadiness();
    const item = items.find((i: { id: string }) => i.id === 'host_compliance');
    expect(item).toMatchObject({ required: true, ok: false });
  });
});

describe('Lot AL — DSA : signalements', () => {
  it('sans compte : email exigé ; cible inconnue 404 ; doublon 409 ; aucune adresse servie à l’admin', async () => {
    const { concierge } = await createApprovedConcierge(1);
    const base = { target_type: 'concierge', target_id: concierge.id, category: 'misleading', description: 'Photos sans rapport avec le lieu' };
    expect((await api().post('/api/reports').send(base)).status).toBe(400);
    expect((await api().post('/api/reports').send({ ...base, target_id: randomUUID(), email: 'a@test.com' })).status).toBe(404);

    const email = `rep_${randomUUID()}@test.com`;
    const created = await api().post('/api/reports').send({ ...base, email });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ id: expect.any(String), status: 'open' });
    expect(emailsTo(email)).toHaveLength(1);
    // Accusé de réception à texte fixe : rien de la saisie n'y est repris.
    expect(emailsTo(email)[0].html).not.toContain('Photos sans rapport');
    expect((await api().post('/api/reports').send({ ...base, email })).status).toBe(409);

    const admin = await adminAccount();
    const queue = await api().get('/api/reports').query({ limit: 100 }).set(auth(admin.token));
    expect(queue.status).toBe(200);
    expect(JSON.stringify(queue.body)).not.toContain(email);
  });

  it('fiche fermée : 404', async () => {
    const { concierge } = await createApprovedConcierge(1);
    await prisma.conciergeService.update({ where: { id: concierge.id }, data: { deletedAt: new Date() } });
    const res = await api()
      .post('/api/reports')
      .send({ target_type: 'concierge', target_id: concierge.id, category: 'other', description: 'Contenu à vérifier svp', email: 'b@test.com' });
    expect(res.status).toBe(404);
  });

  it('avis signalé avec un compte, décision motivée unique, signalant et auteur prévenus', async () => {
    const { concierge } = await createApprovedConcierge(2);
    const author = await signup('cyclist');
    const created = await api().post('/api/reservations').set(auth(author.token)).send({ concierge_id: concierge.id, ...window(40) });
    const review = await prisma.review.create({
      data: { reservationId: created.body.id, conciergeId: concierge.id, cyclistId: author.userId, rating: 1, comment: 'Avis injurieux' },
    });
    const reporter = await signup('cyclist');
    const report = await api()
      .post('/api/reports')
      .set(auth(reporter.token))
      .send({ target_type: 'review', target_id: review.id, category: 'offensive', description: 'Propos injurieux envers l’hôte' });
    expect(report.status).toBe(201);

    const admin = await adminAccount();
    expect((await api().post(`/api/reports/${report.body.id}/decide`).set(auth(admin.token)).send({ outcome: 'actioned', decision: 'court' })).status).toBe(400);
    const authorBefore = emailsTo(author.email).length;
    const decided = await api()
      .post(`/api/reports/${report.body.id}/decide`)
      .set(auth(admin.token))
      .send({ outcome: 'actioned', decision: 'Avis retiré : propos injurieux contraires aux CGU' });
    expect(decided.status).toBe(200);
    expect(emailsTo(author.email).length).toBe(authorBefore + 1);
    expect(emailsTo(reporter.email).some((e) => e.html.includes('Avis retiré'))).toBe(true);
    expect((await api().post(`/api/reports/${report.body.id}/decide`).set(auth(admin.token)).send({ outcome: 'dismissed', decision: 'Deuxième décision refusée' })).status).toBe(409);
    expect(await prisma.auditLog.count({ where: { action: 'report.decide', targetId: report.body.id } })).toBe(1);

    const mine = await api().get('/api/reports/mine').set(auth(reporter.token));
    expect(mine.body.reports[0]).toMatchObject({ id: report.body.id, status: 'actioned' });
  });

  it('conservation : texte et adresse vidés un an après la décision', async () => {
    const { concierge } = await createApprovedConcierge(1);
    const row = await prisma.contentReport.create({
      data: {
        targetType: 'concierge',
        targetId: concierge.id,
        category: 'other',
        description: 'Texte ancien à purger',
        reporterEmail: 'old@test.com',
        status: 'dismissed',
        decision: 'Rien à redire',
        decidedAt: new Date(Date.now() - 400 * DAY),
      },
    });
    expect(await purgeDecidedReports()).toBeGreaterThanOrEqual(1);
    const after = await prisma.contentReport.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.description).toBe('');
    expect(after.reporterEmail).toBeNull();
    expect(after.decision).toBe('Rien à redire');
  });
});

describe('Lot AL — P2B : préavis de 15 jours aux hôtes', () => {
  afterAll(async () => {
    await pinCommissionRate();
    await prisma.platformSetting.deleteMany({ where: { key: { in: [SCHEDULED_PENALTY_KEY, 'host_cancel_penalty_rate', 'host_cancel_penalty_min', 'host_cancel_penalty_max'] } } });
  });

  it('une hausse de commission est programmée, annoncée aux hôtes, sans effet avant la date', async () => {
    const admin = await pinCommissionRate(0.15, 0);
    const { owner } = await createApprovedConcierge(1);
    const before = emailsTo(owner.email).length;

    const tooSoon = await api()
      .post('/api/commission-settings')
      .set(auth(admin.token))
      .send({ commission_rate: 0.2, description: 'Hausse trop proche', effective_from: new Date(Date.now() + 2 * DAY).toISOString() });
    expect(tooSoon.status).toBe(400);

    const up = await api().post('/api/commission-settings').set(auth(admin.token)).send({ commission_rate: 0.2, description: 'Hausse annoncée' });
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ status: 'scheduled', is_active: false });
    expect(new Date(up.body.effective_from).getTime()).toBeGreaterThanOrEqual(Date.now() + (HOST_NOTICE_DAYS * DAY) - 60_000);
    expect(up.body.hosts_notified).toBeGreaterThanOrEqual(1);
    expect(emailsTo(owner.email).length).toBe(before + 1);

    expect((await commissionTerms()).rate).toBe(0.15);
    const pub = await api().get('/api/commission-settings');
    expect(pub.body.commission_rate).toBe(0.15);
    expect(pub.body.scheduled).toMatchObject({ id: up.body.id, commission_rate: 0.2 });

    const cancel = await api().post(`/api/commission-settings/${up.body.id}/cancel`).set(auth(admin.token));
    expect(cancel.status).toBe(200);
    expect((await api().post(`/api/commission-settings/${up.body.id}/cancel`).set(auth(admin.token))).status).toBe(409);
    expect((await api().get('/api/commission-settings')).body.scheduled).toBeNull();
  });

  it('une baisse s’applique tout de suite', async () => {
    const admin = await pinCommissionRate(0.15, 0);
    const down = await api().post('/api/commission-settings').set(auth(admin.token)).send({ commission_rate: 0.1, description: 'Baisse immédiate' });
    expect(down.status).toBe(201);
    expect(down.body).toMatchObject({ status: 'in_force', is_active: true, hosts_notified: 0 });
    expect((await commissionTerms()).rate).toBe(0.1);
  });

  it('une hausse échue entre en vigueur et devient la version active', async () => {
    const admin = await pinCommissionRate(0.15, 0);
    const up = await api().post('/api/commission-settings').set(auth(admin.token)).send({ commission_rate: 0.18, description: 'Hausse à échoir' });
    // Échue maintenant (après la version épinglée, qui est plus ancienne).
    await prisma.commissionSetting.update({ where: { id: up.body.id }, data: { effectiveFrom: new Date() } });
    expect((await commissionTerms()).rate).toBe(0.18);
    await promoteDueHostTerms();
    const active = await prisma.commissionSetting.findMany({ where: { isActive: true } });
    expect(active.map((v) => v.id)).toEqual([up.body.id]);
  });

  it('pénalité : une hausse du barème est programmée, retirable, puis appliquée à l’échéance', async () => {
    const admin = await adminAccount();
    const current = await getSettings();
    const res = await api()
      .patch('/api/config')
      .set(auth(admin.token))
      .send({ host_cancel_penalty_rate: current.host_cancel_penalty_rate + 0.05 });
    expect(res.status).toBe(200);
    expect(res.body.host_cancel_penalty_rate).toBe(current.host_cancel_penalty_rate);
    expect(res.body.host_cancel_penalty_scheduled).toMatchObject({ host_cancel_penalty_rate: current.host_cancel_penalty_rate + 0.05 });

    const removed = await api().delete('/api/config/host-penalty-schedule').set(auth(admin.token));
    expect(removed.status).toBe(200);
    expect(removed.body.host_cancel_penalty_scheduled).toBeNull();
    expect((await api().delete('/api/config/host-penalty-schedule').set(auth(admin.token))).status).toBe(409);

    await api().patch('/api/config').set(auth(admin.token)).send({ host_cancel_penalty_max: current.host_cancel_penalty_max + 10 });
    const row = await prisma.platformSetting.findUniqueOrThrow({ where: { key: SCHEDULED_PENALTY_KEY } });
    await prisma.platformSetting.update({
      where: { key: SCHEDULED_PENALTY_KEY },
      data: { value: { ...(row.value as object), effective_from: new Date(Date.now() - 1000).toISOString() } },
    });
    expect((await getSettings()).host_cancel_penalty_max).toBe(current.host_cancel_penalty_max + 10);
    expect((await promoteDueHostTerms()).host_terms_promoted).toBeGreaterThanOrEqual(1);
    expect(await prisma.platformSetting.count({ where: { key: SCHEDULED_PENALTY_KEY } })).toBe(0);
    expect((await getSettings()).host_cancel_penalty_max).toBe(current.host_cancel_penalty_max + 10);

    // Une baisse n'attend pas.
    const down = await api().patch('/api/config').set(auth(admin.token)).send({ host_cancel_penalty_max: current.host_cancel_penalty_max });
    expect(down.body.host_cancel_penalty_max).toBe(current.host_cancel_penalty_max);
    expect(down.body.host_cancel_penalty_scheduled).toBeNull();
  });
});

describe('Lot AL — DAC7 et RGPD', () => {
  it('export DAC7 : hôte déclaré, montants du trimestre, tracé', async () => {
    await pinCommissionRate(0.15, 0);
    const { concierge, owner } = await createApprovedConcierge(2);
    await api().put('/api/profiles/me/host-info').set(auth(owner.token)).send(professional);
    const cyclist = await signup('cyclist');
    const created = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: concierge.id, ...window(41) });
    expect((await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclist.token))).status).toBe(200);

    const admin = await adminAccount();
    expect((await api().get('/api/compliance/dac7').query({ year: 1999 }).set(auth(admin.token))).status).toBe(400);
    const year = new Date().getUTCFullYear();
    const res = await api().get('/api/compliance/dac7').query({ year }).set(auth(admin.token));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const line = res.text.split('\n').find((l) => l.includes(owner.userId));
    expect(line).toBeDefined();
    expect(line).toContain(SIRET);
    expect(line).toContain('professional');
    expect(await prisma.auditLog.count({ where: { action: 'dac7.export', actorId: admin.userId } })).toBe(1);
  });

  it('export et effacement : déclaration, attestations et signalements', async () => {
    const owner = await signup('owner');
    const admin = await adminAccount();
    await makeCompliant(owner.token, admin.token);
    // Un hôte qui a eu un site : son identité et sa déclaration sont archivées à l'effacement.
    await newSite(owner.token);
    const { concierge } = await createApprovedConcierge(1);
    await api()
      .post('/api/reports')
      .set(auth(owner.token))
      .send({ target_type: 'concierge', target_id: concierge.id, category: 'fraud', description: 'Annonce frauduleuse à vérifier' });

    const data = await exportUserData(owner.userId);
    expect(data.host_info).toMatchObject({ host_status: 'professional', siret: SIRET });
    expect(data.insurance_certificates).toHaveLength(1);
    expect(data.content_reports).toHaveLength(1);

    await anonymizeUser(owner.userId);
    const profile = await prisma.profile.findUniqueOrThrow({ where: { id: owner.userId } });
    expect(profile.siret).toBeNull();
    expect(profile.hostStatus).toBeNull();
    expect(await prisma.insuranceCertificate.count({ where: { ownerId: owner.userId } })).toBe(0);
    const report = await prisma.contentReport.findFirstOrThrow({ where: { targetId: concierge.id, category: 'fraud' } });
    expect(report.reporterId).toBeNull();
    const archive = await prisma.erasedAccountArchive.findUnique({ where: { userId: owner.userId } });
    expect(archive?.taxData).toMatchObject({ host_status: 'professional', siret: SIRET });
  });
});
