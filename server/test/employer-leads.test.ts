import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'crypto';
import { prisma } from '../src/prisma.js';
import { sentEmails } from '../src/email.js';
import { api, signup, auth, ADMIN_CODE, uniqueEmail } from './helpers.js';

const lead = (over: Record<string, unknown> = {}) => ({
  company: 'Acme Lyon',
  contact_name: 'Camille Martin',
  email: uniqueEmail('lead'),
  employees: 120,
  ...over,
});
const submit = (body: Record<string, unknown>) => api().post('/api/employer-leads').send(body);
const adminAccount = () => signup('admin', { adminCode: ADMIN_CODE });

beforeEach(() => {
  sentEmails.length = 0;
});

describe('POST /api/employer-leads', () => {
  it('enregistre la demande sans renvoyer aucune donnée', async () => {
    const body = lead({ siret: '123 456 789 00012', message: 'Deux sites à Lyon' });
    const res = await submit(body);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true });

    const row = await prisma.employerLead.findFirst({ where: { email: body.email as string } });
    expect(row).toMatchObject({ company: 'Acme Lyon', siret: '12345678900012', status: 'new', source: 'landing' });
    expect(sentEmails.filter((e) => e.to === body.email)).toHaveLength(1);
  });

  it('refuse une demande incomplète ou mal formée', async () => {
    for (const body of [
      lead({ company: '' }),
      lead({ email: 'pas-un-email' }),
      lead({ employees: 0 }),
      lead({ siret: '123' }),
    ]) {
      expect((await submit(body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('ignore en silence un robot qui remplit le pot de miel', async () => {
    const body = lead({ website: 'http://spam.example' });
    const res = await submit(body);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true });
    expect(await prisma.employerLead.count({ where: { email: body.email as string } })).toBe(0);
    expect(sentEmails).toHaveLength(0);
  });

  it('ne duplique pas une demande renvoyée dans les 24 h', async () => {
    const body = lead();
    await submit(body);
    const again = await submit({ ...body, company: 'ACME LYON' });
    expect(again.status).toBe(201);
    expect(await prisma.employerLead.count({ where: { email: body.email as string } })).toBe(1);
    expect(sentEmails.filter((e) => e.to === body.email)).toHaveLength(1);
  });

  it('ne reprend aucune saisie dans l’email de confirmation (Lot N : ni échappée, ni brute)', async () => {
    const body = lead({ company: '<a href="http://phish.example">Acme</a>', contact_name: '<b>Eve</b>' });
    await submit(body);
    const mail = sentEmails.find((e) => e.to === body.email)!;
    expect(mail.html).not.toContain('phish.example');
    expect(mail.html).not.toContain('Eve');
  });

  it('purge les prospects restés sans contact plus de 3 ans', async () => {
    const old = await prisma.employerLead.create({
      data: { company: 'Ancienne SA', contactName: 'X', email: uniqueEmail('old'), employees: 10 },
    });
    await prisma.$executeRaw`UPDATE employer_leads SET updated_at = now() - interval '4 years' WHERE id = ${old.id}::uuid`;
    await submit(lead());
    expect(await prisma.employerLead.findUnique({ where: { id: old.id } })).toBeNull();
  });
});

describe('administration des prospects', () => {
  it('réserve la liste, l’export et le suivi aux admins', async () => {
    expect((await api().get('/api/employer-leads')).status).toBe(401);
    const cyclist = await signup('cyclist');
    expect((await api().get('/api/employer-leads').set(auth(cyclist.token))).status).toBe(403);
    expect((await api().get('/api/employer-leads/export.csv').set(auth(cyclist.token))).status).toBe(403);
    const patch = await api().patch(`/api/employer-leads/${randomUUID()}`).set(auth(cyclist.token)).send({ status: 'lost' });
    expect(patch.status).toBe(403);
  });

  it('liste, change le statut, filtre et trace le changement', async () => {
    const admin = await adminAccount();
    const body = lead();
    await submit(body);

    const list = await api().get('/api/employer-leads').set(auth(admin.token));
    const row = list.body.find((l: { email: string }) => l.email === body.email);
    expect(row).toMatchObject({ company: 'Acme Lyon', contact_name: 'Camille Martin', employees: 120, status: 'new' });

    const patched = await api().patch(`/api/employer-leads/${row.id}`).set(auth(admin.token)).send({ status: 'contacted' });
    expect(patched.status).toBe(200);
    expect(patched.body.status).toBe('contacted');
    const invalid = await api().patch(`/api/employer-leads/${row.id}`).set(auth(admin.token)).send({ status: 'signed' });
    expect(invalid.status).toBe(400);
    const missing = await api().patch(`/api/employer-leads/${randomUUID()}`).set(auth(admin.token)).send({ status: 'lost' });
    expect(missing.status).toBe(404);

    const contacted = await api().get('/api/employer-leads').query({ status: 'contacted' }).set(auth(admin.token));
    expect(contacted.body.every((l: { status: string }) => l.status === 'contacted')).toBe(true);
    expect(contacted.body.some((l: { id: string }) => l.id === row.id)).toBe(true);

    const logs = await api()
      .get('/api/admin/audit-logs')
      .query({ action: 'lead.status_change' })
      .set(auth(admin.token));
    const entry = logs.body.logs.find((l: { target_id: string }) => l.target_id === row.id);
    expect(entry.metadata).toEqual({ from: 'new', to: 'contacted' });
  });

  it('exporte en CSV en neutralisant les formules', async () => {
    const admin = await adminAccount();
    const body = lead({ company: '=HYPERLINK("http://evil.example","clic")' });
    await submit(body);

    const res = await api().get('/api/employer-leads/export.csv').set(auth(admin.token));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain(body.email as string);
    expect(res.text).toContain(`"'=HYPERLINK(""http://evil.example"",""clic"")"`);
  });
});
