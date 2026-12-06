import { describe, it, expect } from 'vitest';
import { api, signup, auth, ADMIN_CODE, TEST_PASSWORD } from './helpers.js';

const adminAccount = () => signup('admin', { adminCode: ADMIN_CODE });

describe('admin users console', () => {
  it('refuses to let an admin change their own role', async () => {
    const admin = await adminAccount();

    const res = await api()
      .patch(`/api/admin/users/${admin.userId}/role`)
      .set(auth(admin.token))
      .send({ role: 'cyclist' });

    // Sans cette garde, l'admin sortait de l'espace d'administration sans retour
    // possible : ADMIN_SIGNUP_ENABLED est désactivé en production.
    expect(res.status).toBe(400);
    const still = await api().get('/api/admin/users').set(auth(admin.token));
    expect(still.status).toBe(200);
  });

  it('applies a role change to the very next request, without waiting for the token to expire', async () => {
    const admin = await adminAccount();
    const victim = await adminAccount();

    // Le second admin travaille normalement avec son jeton.
    const before = await api().get('/api/admin/users').set(auth(victim.token));
    expect(before.status).toBe(200);

    const demote = await api()
      .patch(`/api/admin/users/${victim.userId}/role`)
      .set(auth(admin.token))
      .send({ role: 'cyclist' });
    expect(demote.status).toBe(200);

    // Le rôle est relu en base : le jeton d'accès encore valide ne donne plus rien.
    const after = await api().get('/api/admin/users').set(auth(victim.token));
    expect(after.status).toBe(403);
  });

  it('grants a promotion just as immediately', async () => {
    const admin = await adminAccount();
    const cyclist = await signup('cyclist');

    const denied = await api().get('/api/admin/users').set(auth(cyclist.token));
    expect(denied.status).toBe(403);

    await api()
      .patch(`/api/admin/users/${cyclist.userId}/role`)
      .set(auth(admin.token))
      .send({ role: 'admin' });

    const granted = await api().get('/api/admin/users').set(auth(cyclist.token));
    expect(granted.status).toBe(200);
  });

  it('answers 404 on an unknown user instead of leaking a database error', async () => {
    const admin = await adminAccount();

    const res = await api()
      .patch('/api/admin/users/00000000-0000-0000-0000-000000000000/role')
      .set(auth(admin.token))
      .send({ role: 'owner' });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Utilisateur introuvable');
  });

  it('exposes the erasure date and refuses to steer an erased account', async () => {
    const admin = await adminAccount();
    const victim = await signup('cyclist');

    const erase = await api()
      .delete('/api/profiles/me')
      .set(auth(victim.token))
      .send({ password: TEST_PASSWORD });
    expect(erase.status).toBe(204);

    const list = await api().get('/api/admin/users').query({ q: victim.userId }).set(auth(admin.token));
    const row = list.body.users.find((u: { id: string }) => u.id === victim.userId);
    expect(row.deleted_at).toBeTruthy();

    // Réactiver reviendrait à défaire la neutralisation posée par l'effacement.
    const reactivate = await api()
      .patch(`/api/admin/users/${victim.userId}/status`)
      .set(auth(admin.token))
      .send({ is_active: true });
    expect(reactivate.status).toBe(400);

    const role = await api()
      .patch(`/api/admin/users/${victim.userId}/role`)
      .set(auth(admin.token))
      .send({ role: 'owner' });
    expect(role.status).toBe(400);
  });

  it('records the suspension reason in the audit log', async () => {
    const admin = await adminAccount();
    const victim = await signup('cyclist');

    await api()
      .patch(`/api/admin/users/${victim.userId}/status`)
      .set(auth(admin.token))
      .send({ is_active: false, reason: 'spam signalé par trois cyclistes' });

    const audit = await api()
      .get('/api/admin/audit-logs')
      .query({ action: 'user.suspend' })
      .set(auth(admin.token));
    const entry = audit.body.logs.find(
      (l: { target_id: string }) => l.target_id === victim.userId,
    );
    expect(entry.metadata.reason).toBe('spam signalé par trois cyclistes');
  });
});
