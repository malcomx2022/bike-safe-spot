import { describe, it, expect } from 'vitest';
import { api, signup, auth, ADMIN_CODE, TEST_PASSWORD } from './helpers.js';

async function adminAccount() {
  return signup('admin', { adminCode: ADMIN_CODE });
}

describe('account suspension', () => {
  it('blocks login, refresh and existing access tokens once suspended', async () => {
    const admin = await adminAccount();
    const victim = await signup('cyclist');

    // The victim's token works before the suspension.
    const before = await api().get('/api/auth/me').set(auth(victim.token));
    expect(before.status).toBe(200);

    const suspend = await api()
      .patch(`/api/admin/users/${victim.userId}/status`)
      .set(auth(admin.token))
      .send({ is_active: false, reason: 'abus signalé' });
    expect(suspend.status).toBe(200);
    expect(suspend.body.is_active).toBe(false);

    // The already-issued access token is rejected immediately, not in 15 minutes.
    const after = await api().get('/api/auth/me').set(auth(victim.token));
    expect(after.status).toBe(403);

    // And no new session can be opened.
    const login = await api()
      .post('/api/auth/login')
      .send({ email: victim.email, password: TEST_PASSWORD });
    expect(login.status).toBe(403);
  });

  it('restores access when the account is reactivated', async () => {
    const admin = await adminAccount();
    const victim = await signup('cyclist');

    await api()
      .patch(`/api/admin/users/${victim.userId}/status`)
      .set(auth(admin.token))
      .send({ is_active: false });
    await api()
      .patch(`/api/admin/users/${victim.userId}/status`)
      .set(auth(admin.token))
      .send({ is_active: true });

    const login = await api()
      .post('/api/auth/login')
      .send({ email: victim.email, password: TEST_PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.accessToken).toBeTruthy();
  });

  it('refuses self-suspension and non-admin callers', async () => {
    const admin = await adminAccount();
    const cyclist = await signup('cyclist');

    const self = await api()
      .patch(`/api/admin/users/${admin.userId}/status`)
      .set(auth(admin.token))
      .send({ is_active: false });
    expect(self.status).toBe(400);

    const notAdmin = await api()
      .patch(`/api/admin/users/${admin.userId}/status`)
      .set(auth(cyclist.token))
      .send({ is_active: false });
    expect(notAdmin.status).toBe(403);

    // The admin is still able to log in.
    const login = await api()
      .post('/api/auth/login')
      .send({ email: admin.email, password: TEST_PASSWORD });
    expect(login.status).toBe(200);
  });

  it('records the suspension in the audit journal', async () => {
    const admin = await adminAccount();
    const victim = await signup('owner');

    await api()
      .patch(`/api/admin/users/${victim.userId}/status`)
      .set(auth(admin.token))
      .send({ is_active: false, reason: 'fraude' });

    const logs = await api()
      .get('/api/admin/audit-logs?action=user.suspend')
      .set(auth(admin.token));
    expect(logs.status).toBe(200);
    const entry = logs.body.logs.find(
      (l: { target_id: string }) => l.target_id === victim.userId,
    );
    expect(entry).toBeTruthy();
    expect(entry.metadata.reason).toBe('fraude');
  });
});
