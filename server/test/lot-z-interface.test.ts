import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { prisma } from '../src/prisma.js';
import { api, signup, auth, ADMIN_CODE } from './helpers.js';
import { ensurePassPlans } from '../src/passPlans.js';

// Lot Z : interface (point global du 2026-12-08). Côté serveur : le réglage `passes_enabled`
// refuse enfin la souscription (R1) ; un pass dont l'accès est coupé le dit au cycliste, en
// booléen seulement (F6).

afterEach(async () => {
  await prisma.platformSetting.deleteMany();
});
beforeAll(async () => {
  await ensurePassPlans();
});

async function passSite() {
  const owner = await signup('owner');
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const site = await api().post('/api/concierges').set(auth(owner.token)).send({
    name: `LotZ-${Date.now()}`, address: '1 rue du Pass', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 6, monthly_rate: 24.9, capacity: 3,
  });
  expect(site.status).toBe(201);
  await api().post(`/api/concierges/${site.body.id}/approve`).set(auth(admin.token));
  return { siteId: site.body.id as string, owner, admin };
}

describe('lot Z — R1 : pass désactivés', () => {
  it('la souscription est refusée (403) quand un admin désactive les pass, rien n’est créé', async () => {
    const { siteId, admin } = await passSite();
    expect((await api().patch('/api/config').set(auth(admin.token)).send({ passes_enabled: false })).status).toBe(200);
    const cyclist = await signup('cyclist');
    const res = await api().post('/api/passes').set(auth(cyclist.token)).send({ plan_code: 'monthly', concierge_id: siteId, immediate_start: true });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Les pass sont désactivés');
    expect(await prisma.pass.count({ where: { userId: cyclist.userId } })).toBe(0);
  });

  it('les pass existants restent consultables ; réactivés, la souscription repasse', async () => {
    const { siteId, admin } = await passSite();
    const cyclist = await signup('cyclist');
    expect((await api().post('/api/passes').set(auth(cyclist.token)).send({ plan_code: 'monthly', concierge_id: siteId, immediate_start: true })).status).toBe(201);
    await api().patch('/api/config').set(auth(admin.token)).send({ passes_enabled: false });
    const mine = await api().get('/api/passes/mine').set(auth(cyclist.token));
    expect(mine.status).toBe(200);
    expect(mine.body).toHaveLength(1);

    await api().patch('/api/config').set(auth(admin.token)).send({ passes_enabled: true });
    const other = await signup('cyclist');
    expect((await api().post('/api/passes').set(auth(other.token)).send({ plan_code: 'yearly', concierge_id: siteId, immediate_start: true })).status).toBe(201);
  });
});

describe('lot Z — F6 : accès coupé visible du cycliste', () => {
  it('`access_revoked` passe à vrai après une coupure, sans le motif', async () => {
    const { siteId, owner } = await passSite();
    const cyclist = await signup('cyclist');
    const sub = await api().post('/api/passes').set(auth(cyclist.token)).send({ plan_code: 'monthly', concierge_id: siteId, immediate_start: true });
    expect(sub.body.pass.access_revoked).toBe(false);

    const cut = await api()
      .post(`/api/access/passes/${sub.body.pass.id}/revoke`)
      .set(auth(owner.token))
      .send({ reason: 'Badge prêté à un tiers' });
    expect(cut.status).toBe(200);

    const mine = await api().get('/api/passes/mine').set(auth(cyclist.token));
    expect(mine.body[0].access_revoked).toBe(true);
    expect(JSON.stringify(mine.body)).not.toContain('Badge prêté');
  });
});
