import { describe, it, expect } from 'vitest';
import { api, signup, auth, ADMIN_CODE, createApprovedConcierge, inviteAndAccept, type Account } from './helpers.js';

// B2 — organisations : appartenance lue en base, IDOR, auto-promotion, validation admin.

async function createOrg(token: string, type: 'operator' | 'employer' = 'operator') {
  const res = await api()
    .post('/api/organizations')
    .set(auth(token))
    .send({ name: `Org ${Date.now()}`, type, siret: '123 456 789 00012' });
  expect(res.status).toBe(201);
  return res.body as { id: string; status: string; role: string; siret: string };
}

// Lot B : un membre entre par invitation acceptée (plus d'ajout direct par email).
const addMember = (token: string, orgId: string, member: Account, role: string) => inviteAndAccept(token, orgId, member, role);

describe('organizations (B2)', () => {
  it('creates a pending organisation owned by its creator, listed in /me', async () => {
    const owner = await signup('owner');
    const org = await createOrg(owner.token);
    expect(org.status).toBe('pending');
    expect(org.role).toBe('owner');
    expect(org.siret).toBe('12345678900012');

    const mine = await api().get('/api/organizations/me').set(auth(owner.token));
    expect(mine.body.map((o: { id: string }) => o.id)).toContain(org.id);

    const bad = await api().post('/api/organizations').set(auth(owner.token)).send({ name: 'X', type: 'bank' });
    expect(bad.status).toBe(400);
    expect((await api().post('/api/organizations').send({ name: 'Org', type: 'operator' })).status).toBe(401);
  });

  it('hides an organisation from non-members (404, no IDOR)', async () => {
    const owner = await signup('owner');
    const stranger = await signup('owner');
    const org = await createOrg(owner.token);

    for (const path of ['', '/members', '/sites']) {
      expect((await api().get(`/api/organizations/${org.id}${path}`).set(auth(stranger.token))).status).toBe(404);
    }
    expect((await addMember(stranger.token, org.id, stranger, 'owner')).status).toBe(404);
    expect((await api().get('/api/organizations/not-a-uuid').set(auth(stranger.token))).status).toBe(404);
  });

  it('enforces org roles: staff cannot manage, a manager cannot promote anyone (or self) to owner', async () => {
    const owner = await signup('owner');
    const manager = await signup('cyclist');
    const staff = await signup('cyclist');
    const org = await createOrg(owner.token);
    expect((await addMember(owner.token, org.id, manager, 'manager')).status).toBe(201);
    expect((await addMember(owner.token, org.id, staff, 'staff')).status).toBe(201);
    expect((await addMember(owner.token, org.id, staff, 'billing')).status).toBe(409);
    // Une adresse sans compte reçoit une invitation comme une autre : aucune énumération.
    const nobody = await api()
      .post(`/api/organizations/${org.id}/invitations`)
      .set(auth(owner.token))
      .send({ email: 'nobody@example.com', role: 'staff' });
    expect(nobody.status).toBe(201);

    const outsider = await signup('cyclist');
    expect((await addMember(staff.token, org.id, outsider, 'staff')).status).toBe(403);
    expect((await addMember(manager.token, org.id, outsider, 'owner')).status).toBe(403);
    const selfPromote = await api()
      .patch(`/api/organizations/${org.id}/members/${manager.userId}`)
      .set(auth(manager.token))
      .send({ role: 'owner' });
    expect(selfPromote.status).toBe(403);

    // L'owner ne change pas son propre rôle et reste le dernier owner.
    const selfDemote = await api()
      .patch(`/api/organizations/${org.id}/members/${owner.userId}`)
      .set(auth(owner.token))
      .send({ role: 'staff' });
    expect(selfDemote.status).toBe(400);
    const leaveAlone = await api().delete(`/api/organizations/${org.id}/members/${owner.userId}`).set(auth(owner.token));
    expect(leaveAlone.status).toBe(400);
    const managerRemovesOwner = await api()
      .delete(`/api/organizations/${org.id}/members/${owner.userId}`)
      .set(auth(manager.token));
    expect(managerRemovesOwner.status).toBe(403);
  });

  it('cuts access on the very next request once a member is removed (no token state)', async () => {
    const owner = await signup('owner');
    const member = await signup('cyclist');
    const org = await createOrg(owner.token);
    await addMember(owner.token, org.id, member, 'staff');
    expect((await api().get(`/api/organizations/${org.id}`).set(auth(member.token))).status).toBe(200);

    const removed = await api().delete(`/api/organizations/${org.id}/members/${member.userId}`).set(auth(owner.token));
    expect(removed.status).toBe(204);
    // Même access token, appartenance relue en base.
    expect((await api().get(`/api/organizations/${org.id}`).set(auth(member.token))).status).toBe(404);
  });

  it('lets only an admin validate or suspend; a suspended organisation is closed to members', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const org = await createOrg(owner.token);

    expect((await api().patch(`/api/organizations/${org.id}/status`).set(auth(owner.token)).send({ status: 'active' })).status).toBe(403);
    const queue = await api().get('/api/organizations').query({ status: 'pending' }).set(auth(admin.token));
    expect(queue.body.some((o: { id: string }) => o.id === org.id)).toBe(true);

    const activated = await api().patch(`/api/organizations/${org.id}/status`).set(auth(admin.token)).send({ status: 'active' });
    expect(activated.body.status).toBe('active');
    await api().patch(`/api/organizations/${org.id}/status`).set(auth(admin.token)).send({ status: 'suspended' });
    expect((await api().get(`/api/organizations/${org.id}/sites`).set(auth(owner.token))).status).toBe(403);

    const audit = await api().get('/api/admin/audit-logs').query({ action: 'organization.status_change' }).set(auth(admin.token));
    expect(audit.body.logs.some((l: { target_id: string }) => l.target_id === org.id)).toBe(true);
  });

  it('attaches only a site the caller owns, once, and lists it to every member', async () => {
    const { concierge, owner } = await createApprovedConcierge(2);
    const other = await createApprovedConcierge(2);
    const org = await createOrg(owner.token);
    const staff = await signup('cyclist');
    await addMember(owner.token, org.id, staff, 'staff');

    const attach = (conciergeId: string) =>
      api().post(`/api/organizations/${org.id}/sites`).set(auth(owner.token)).send({ concierge_id: conciergeId });
    expect((await attach(other.concierge.id)).status).toBe(404); // pas son site
    expect((await attach(concierge.id)).status).toBe(201);

    const sites = await api().get(`/api/organizations/${org.id}/sites`).set(auth(staff.token));
    expect(sites.body.map((s: { id: string }) => s.id)).toEqual([concierge.id]);

    const otherOrg = await createOrg(owner.token);
    const steal = await api()
      .post(`/api/organizations/${otherOrg.id}/sites`)
      .set(auth(owner.token))
      .send({ concierge_id: concierge.id });
    expect(steal.status).toBe(409);

    expect((await api().delete(`/api/organizations/${org.id}/sites/${concierge.id}`).set(auth(staff.token))).status).toBe(403);
    expect((await api().delete(`/api/organizations/${org.id}/sites/${concierge.id}`).set(auth(owner.token))).status).toBe(204);
  });
});
