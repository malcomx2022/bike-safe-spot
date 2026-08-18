// Test data helpers: seed the backend directly over its API so the browser
// tests can focus on the UI. Runs in the Node test process (not the page).
const API = process.env.E2E_API_URL || 'http://localhost:4000/api';
export const ADMIN_CODE = process.env.ADMIN_SIGNUP_CODE || 'SECRET-ADMIN-CODE';
// Satisfies the password policy (>=8 chars, upper + lower + digit).
export const TEST_PASSWORD = 'Pass1234';

async function post(path: string, body: unknown, token?: string) {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`POST ${path} -> ${res.status}: ${await res.text()}`);
  return res.json();
}

export function uniqueEmail(prefix = 'u'): string {
  return `${prefix}_${Math.random().toString(36).slice(2)}_${Date.now()}@test.com`;
}

export interface Account {
  email: string;
  token: string;
  id: string;
}

export async function signup(role: 'cyclist' | 'owner' | 'admin', extra: Record<string, unknown> = {}): Promise<Account> {
  const email = uniqueEmail(role);
  const r = await post('/auth/signup', {
    email,
    password: TEST_PASSWORD,
    fullName: 'E2E User',
    role,
    acceptTerms: true,
    ...extra,
  });
  return { email, token: r.accessToken, id: r.user?.id };
}

export async function createApprovedConcierge(
  admin: Account,
  owner: Account,
  data: Record<string, unknown>,
): Promise<{ id: string }> {
  const c = await post('/concierges', data, owner.token);
  await post(`/concierges/${c.id}/approve`, {}, admin.token);
  return c;
}

export async function createReservation(cyclist: Account, conciergeId: string, start: string, end: string) {
  return post('/reservations', { concierge_id: conciergeId, start_date: start, end_date: end }, cyclist.token);
}
