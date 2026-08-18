import { describe, it, expect } from 'vitest';
import { api, auth, signup, uniqueEmail, ADMIN_CODE, TEST_PASSWORD } from './helpers.js';

/** Fetches audit-log rows for a given action (admin-only endpoint). */
async function auditLogs(adminToken: string, action: string) {
  const res = await api()
    .get(`/api/admin/audit-logs?action=${encodeURIComponent(action)}&limit=500`)
    .set(auth(adminToken));
  expect(res.status).toBe(200);
  return res.body.logs as Array<{
    action: string;
    actor_id: string | null;
    target_type: string;
    target_id: string | null;
    metadata: Record<string, unknown> | null;
  }>;
}

describe('R1 — authentication events are audited', () => {
  it('records signup, successful login, and failed logins', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });

    // Signup (via helper) — a fresh cyclist.
    const email = uniqueEmail('audit');
    const signupRes = await api()
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email, password: TEST_PASSWORD, fullName: 'Audit User', role: 'cyclist' });
    expect(signupRes.status).toBe(201);
    const userId = signupRes.body.user.id as string;

    // auth.signup recorded for this user.
    const signups = await auditLogs(admin.token, 'auth.signup');
    expect(signups.some((l) => l.actor_id === userId && l.target_type === 'auth')).toBe(true);

    // Successful login.
    const ok = await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD });
    expect(ok.status).toBe(200);
    const logins = await auditLogs(admin.token, 'auth.login');
    expect(logins.some((l) => l.actor_id === userId)).toBe(true);

    // Wrong password → auth.login_failed reason bad_password, bound to the user.
    const bad = await api().post('/api/auth/login').send({ email, password: 'WrongPass9' });
    expect(bad.status).toBe(401);

    // Unknown email → auth.login_failed reason unknown_email, no actor.
    const unknownEmail = uniqueEmail('nouser');
    const unknown = await api().post('/api/auth/login').send({ email: unknownEmail, password: TEST_PASSWORD });
    expect(unknown.status).toBe(401);

    const failures = await auditLogs(admin.token, 'auth.login_failed');
    expect(
      failures.some((l) => l.actor_id === userId && l.metadata?.reason === 'bad_password'),
    ).toBe(true);
    expect(
      failures.some(
        (l) => l.actor_id === null && l.metadata?.reason === 'unknown_email' && l.metadata?.email === unknownEmail,
      ),
    ).toBe(true);
  });

  it('records account lockout after repeated failures', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const email = uniqueEmail('lock');
    const s = await api()
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email, password: TEST_PASSWORD, fullName: 'Lock User', role: 'cyclist' });
    const userId = s.body.user.id as string;

    // Hammer wrong passwords until the account locks (default threshold = 5).
    for (let i = 0; i < 5; i++) {
      await api().post('/api/auth/login').send({ email, password: 'WrongPass9' });
    }
    const locks = await auditLogs(admin.token, 'auth.account_locked');
    expect(locks.some((l) => l.actor_id === userId)).toBe(true);
  });

  it('records a password change', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const acc = await signup('cyclist');
    const res = await api()
      .post('/api/auth/change-password')
      .set(auth(acc.token))
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'NewPass123' });
    expect(res.status).toBe(200);

    const changes = await auditLogs(admin.token, 'auth.password_change');
    expect(changes.some((l) => l.actor_id === acc.userId)).toBe(true);
  });
});
