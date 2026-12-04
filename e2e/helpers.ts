import { execFileSync } from 'node:child_process';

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

/** Connexion par le formulaire, attend la sortie de /auth. */
export async function login(page: import('@playwright/test').Page, email: string) {
  await page.goto('/auth');
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/auth'));
}

/** Réservation réglée en paiement simulé (mode mock, sans clé Stripe). */
export async function createPaidReservation(cyclist: Account, conciergeId: string, start: Date, end: Date) {
  const r = await createReservation(cyclist, conciergeId, start.toISOString(), end.toISOString());
  await post(`/payments/${r.id}/pay`, {}, cyclist.token);
  return r as { id: string; total_amount: number };
}

/** Appel authentifié brut, pour préparer ou vérifier l'état côté API. */
export async function apiCall(path: string, token: string, body?: unknown, method?: string) {
  const res = await fetch(`${API}${path}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} -> ${res.status}: ${await res.text()}`);
  return res.json();
}

/**
 * Déplace une réservation déjà créée pour qu'elle commence à `start` (durée conservée).
 * L'API refuse un début passé : un créneau « en cours » ou « commencé il y a 3 h » se
 * prépare donc en base, comme dans les tests serveur. Passe par `psql` (base de l'API,
 * `DATABASE_URL`) : aucune dépendance ajoutée, aucune route de test exposée.
 */
export function moveReservationStart(id: string, start: Date) {
  const url = (process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/bikeconciergerie').split('?')[0];
  execFileSync('psql', [url, '-v', 'ON_ERROR_STOP=1', '-v', `id=${id}`, '-v', `start=${start.toISOString()}`, '-q'], {
    input: `UPDATE reservations
       SET end_date = (:'start'::timestamptz AT TIME ZONE 'UTC') + (end_date - start_date),
           start_date = :'start'::timestamptz AT TIME ZONE 'UTC'
     WHERE id = :'id'::uuid;`,
    stdio: ['pipe', 'ignore', 'inherit'],
  });
}
