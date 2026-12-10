import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'crypto';
import { prisma } from '../src/prisma.js';
import { sentEmails } from '../src/email.js';
import { api, signup, auth, ADMIN_CODE, uniqueEmail } from './helpers.js';

// Funnel d'acquisition des hôtes (/devenir-hote) : même contrat que les prospects employeurs.
const lead = (over: Record<string, unknown> = {}) => ({
  business_name: 'Hôtel des Canuts',
  business_type: 'hotel',
  contact_name: 'Camille Martin',
  email: uniqueEmail('host-lead'),
  spots: 8,
  ...over,
});
const submit = (body: Record<string, unknown>) => api().post('/api/host-leads').send(body);
const adminAccount = () => signup('admin', { adminCode: ADMIN_CODE });

beforeEach(() => {
  sentEmails.length = 0;
});

describe('POST /api/host-leads', () => {
  it('enregistre la demande sans renvoyer aucune donnée', async () => {
    const body = lead({ address: 'Croix-Rousse, Lyon 4e', message: 'Une cour fermée' });
    const res = await submit(body);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true });

    const row = await prisma.hostLead.findFirst({ where: { email: body.email as string } });
    expect(row).toMatchObject({ businessName: 'Hôtel des Canuts', businessType: 'hotel', spots: 8, status: 'new', source: 'landing' });
    expect(sentEmails.filter((e) => e.to === body.email)).toHaveLength(1);
  });

  it('refuse une demande incomplète ou mal formée', async () => {
    for (const body of [
      lead({ business_name: '' }),
      lead({ business_type: 'casino' }),
      lead({ email: 'pas-un-email' }),
      lead({ spots: 0 }),
      lead({ spots: 1.5 }),
    ]) {
      expect((await submit(body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('ignore en silence un robot qui remplit le pot de miel', async () => {
    const body = lead({ website: 'http://spam.example' });
    const res = await submit(body);
    expect(res.status).toBe(201);
    expect(await prisma.hostLead.count({ where: { email: body.email as string } })).toBe(0);
    expect(sentEmails).toHaveLength(0);
  });

  it('ne duplique pas une demande renvoyée dans les 24 h et n’envoie qu’un accusé par adresse', async () => {
    const body = lead();
    await submit(body);
    await submit({ ...body, business_name: 'HÔTEL DES CANUTS' });
    expect(await prisma.hostLead.count({ where: { email: body.email as string } })).toBe(1);
    await submit({ ...body, business_name: 'Café du Rhône', business_type: 'cafe' });
    expect(await prisma.hostLead.count({ where: { email: body.email as string } })).toBe(2);
    expect(sentEmails.filter((e) => e.to === body.email)).toHaveLength(1);
  });

  it('ne reprend aucune saisie dans l’email de confirmation', async () => {
    const body = lead({ business_name: '<a href="http://phish.example">Hôtel</a>', contact_name: '<b>Eve</b>' });
    await submit(body);
    const mail = sentEmails.find((e) => e.to === body.email)!;
    expect(mail.html).not.toContain('phish.example');
    expect(mail.html).not.toContain('Eve');
  });

  it('purge les prospects restés sans contact plus de 3 ans', async () => {
    const old = await prisma.hostLead.create({
      data: { businessName: 'Ancien café', businessType: 'cafe', contactName: 'X', email: uniqueEmail('old'), spots: 4 },
    });
    await prisma.$executeRaw`UPDATE host_leads SET updated_at = now() - interval '4 years' WHERE id = ${old.id}::uuid`;
    await submit(lead());
    expect(await prisma.hostLead.findUnique({ where: { id: old.id } })).toBeNull();
  });
});

describe('administration des prospects hôtes', () => {
  it('réserve la liste, l’export et le suivi aux admins', async () => {
    expect((await api().get('/api/host-leads')).status).toBe(401);
    const owner = await signup('owner');
    expect((await api().get('/api/host-leads').set(auth(owner.token))).status).toBe(403);
    expect((await api().get('/api/host-leads/export.csv').set(auth(owner.token))).status).toBe(403);
    const patch = await api().patch(`/api/host-leads/${randomUUID()}`).set(auth(owner.token)).send({ status: 'lost' });
    expect(patch.status).toBe(403);
  });

  it('fait avancer le prospect dans le pipeline, filtre et trace le changement', async () => {
    const admin = await adminAccount();
    const body = lead();
    await submit(body);

    const list = await api().get('/api/host-leads').set(auth(admin.token));
    const row = list.body.find((l: { email: string }) => l.email === body.email);
    expect(row).toMatchObject({ business_name: 'Hôtel des Canuts', business_type: 'hotel', spots: 8, status: 'new' });

    const patched = await api().patch(`/api/host-leads/${row.id}`).set(auth(admin.token)).send({ status: 'meeting' });
    expect(patched.status).toBe(200);
    expect(patched.body.status).toBe('meeting');
    const invalid = await api().patch(`/api/host-leads/${row.id}`).set(auth(admin.token)).send({ status: 'qualified' });
    expect(invalid.status).toBe(400);
    const missing = await api().patch(`/api/host-leads/${randomUUID()}`).set(auth(admin.token)).send({ status: 'lost' });
    expect(missing.status).toBe(404);

    const meeting = await api().get('/api/host-leads').query({ status: 'meeting' }).set(auth(admin.token));
    expect(meeting.body.every((l: { status: string }) => l.status === 'meeting')).toBe(true);
    expect(meeting.body.some((l: { id: string }) => l.id === row.id)).toBe(true);

    const logs = await api().get('/api/admin/audit-logs').query({ action: 'lead.status_change' }).set(auth(admin.token));
    const entry = logs.body.logs.find((l: { target_id: string }) => l.target_id === row.id);
    expect(entry).toMatchObject({ target_type: 'host_lead', metadata: { from: 'new', to: 'meeting' } });
  });

  it('exporte en CSV en neutralisant les formules', async () => {
    const admin = await adminAccount();
    const body = lead({ business_name: '=HYPERLINK("http://evil.example","clic")' });
    await submit(body);

    const res = await api().get('/api/host-leads/export.csv').set(auth(admin.token));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain(body.email as string);
    expect(res.text).toContain(`"'=HYPERLINK(""http://evil.example"",""clic"")"`);
  });

  it('la base refuse une étape inconnue', async () => {
    const row = await prisma.hostLead.create({
      data: { businessName: 'Parking Bellecour', businessType: 'parking', contactName: 'X', email: uniqueEmail('db'), spots: 20 },
    });
    await expect(prisma.hostLead.update({ where: { id: row.id }, data: { status: 'won' } })).rejects.toThrow();
  });
});
