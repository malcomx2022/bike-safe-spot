import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';

const ledger = async (token: string, qs: Record<string, string | number> = {}) => {
  const res = await api().get('/api/admin/ledger').query(qs).set(auth(token));
  expect(res.status).toBe(200);
  return res.body;
};

async function paidReservation(conciergeId: string, cyclistToken: string, dayOffset: number) {
  const created = await api()
    .post('/api/reservations')
    .set(auth(cyclistToken))
    .send({ concierge_id: conciergeId, ...window(dayOffset) });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id;
}

describe('admin ledger — filters, scope and pagination', () => {
  it('scopes the account balances to the active filter', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await paidReservation(concierge.id, cyclist.token, 940);

    const all = await ledger(admin.token, { limit: 5 });
    const payments = await ledger(admin.token, { type: 'payment', limit: 5 });

    // Les soldes portaient sur toute la table quel que soit le filtre, juste
    // au-dessus d'un journal filtré, sans que rien ne le signale.
    expect(all.balances_scope).toBe('all');
    expect(payments.balances_scope).toBe('filtered');
    // Un paiement n'écrit jamais au compte `refund` : le solde filtré doit
    // s'annuler là où le solde global ne le fait pas.
    expect(payments.balances.refund).toBe(0);
    expect(all.balances.refund).not.toBe(0);
  });

  it('keeps the reconciliation global, so a filter never raises a false alarm', async () => {
    const { admin } = await createApprovedConcierge(5);

    const all = await ledger(admin.token, { limit: 5 });
    const refunds = await ledger(admin.token, { type: 'refund', limit: 5 });

    // Un sous-ensemble filtré ne s'équilibre pas par construction : le contrôle
    // reste global, et le périmètre est annoncé.
    expect(refunds.reconciled).toBe(all.reconciled);
    expect(refunds.net_in).toBeCloseTo(all.net_in, 2);
    expect(refunds.reconciliation_scope).toBe('all');
  });

  it('marks the reconciliation as range-scoped when dates are given', async () => {
    const { admin } = await createApprovedConcierge(5);
    const body = await ledger(admin.token, { from: '2020-01-01T00:00:00.000Z', limit: 5 });
    expect(body.reconciliation_scope).toBe('range');
  });

  it('pages through the journal instead of stopping at the first slice', async () => {
    const { admin } = await createApprovedConcierge(5);

    const first = await ledger(admin.token, { limit: 10, offset: 0 });
    expect(first.total).toBeGreaterThan(10);

    const second = await ledger(admin.token, { limit: 10, offset: 10 });
    expect(second.entries).toHaveLength(10);
    // Deuxième page réellement distincte : la page n'exposait pas `offset`,
    // rendant tout au-delà des 200 dernières écritures inatteignable.
    const firstIds = new Set(first.entries.map((e: { id: string }) => e.id));
    expect(second.entries.every((e: { id: string }) => !firstIds.has(e.id))).toBe(true);
  });

  it('filters by account, and the CSV export follows the same filters', async () => {
    const { admin } = await createApprovedConcierge(5);

    const byAccount = await ledger(admin.token, { account: 'refund', limit: 20 });
    expect(byAccount.entries.length).toBeGreaterThan(0);
    expect(byAccount.entries.every((e: { account: string }) => e.account === 'refund')).toBe(true);

    const csv = await api()
      .get('/api/admin/ledger/export.csv')
      .query({ account: 'refund' })
      .set(auth(admin.token));
    expect(csv.status).toBe(200);
    const rows = csv.text.trim().split('\r\n').slice(1);
    expect(rows.length).toBeGreaterThan(0);
    // Colonne « Compte » : Date, Événement, Compte, …
    expect(rows.every((r) => r.split(',')[2] === 'refund')).toBe(true);
  });

  it('narrows the journal to a date range', async () => {
    const { admin } = await createApprovedConcierge(5);

    const all = await ledger(admin.token, { limit: 1 });
    const future = await ledger(admin.token, { from: '2099-01-01T00:00:00.000Z', limit: 1 });

    expect(future.total).toBe(0);
    expect(all.total).toBeGreaterThan(0);
  });
});
