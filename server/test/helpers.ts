import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { app } from '../src/app.js';

type Role = 'cyclist' | 'owner' | 'admin';

export const api = () => request(app);
export const uniqueEmail = (prefix = 'u') => `${prefix}_${randomUUID()}@test.com`;
export const ADMIN_CODE = process.env.ADMIN_SIGNUP_CODE || 'SECRET-ADMIN-CODE';
// Satisfies the password policy (>=8 chars, upper + lower + digit).
export const TEST_PASSWORD = 'Pass1234';
export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

export interface Account {
  email: string;
  token: string;
  userId: string;
}

export async function signup(role: Role, extra: Record<string, unknown> = {}): Promise<Account> {
  const email = uniqueEmail(role);
  const res = await api()
    .post('/api/auth/signup')
    .send({ email, password: TEST_PASSWORD, fullName: 'Test User', role, acceptTerms: true, ...extra });
  return { email, token: res.body.accessToken, userId: res.body.user?.id };
}

export async function createApprovedConcierge(capacity = 1) {
  const owner = await signup('owner');
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const created = await api()
    .post('/api/concierges')
    .set(auth(owner.token))
    .send({
      name: `C-${randomUUID().slice(0, 8)}`,
      address: '12 rue Test',
      city: 'Lyon',
      postal_code: '69001',
      hourly_rate: 2,
      daily_rate: 15,
      capacity,
    });
  await api().post(`/api/concierges/${created.body.id}/approve`).set(auth(admin.token));
  return { concierge: created.body, owner, admin };
}

/** A future [start, end) window, offset by `dayOffset` days, `hours` long. */
export function window(dayOffset: number, startHour = 10, hours = 2) {
  const start = new Date(Date.UTC(2030, 0, 1 + dayOffset, startHour, 0, 0));
  const end = new Date(start.getTime() + hours * 3600_000);
  return { start_date: start.toISOString(), end_date: end.toISOString() };
}
