import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window, endServices } from './helpers.js';

async function bookAndPay(conciergeId: string, cyclistToken: string, w: { start_date: string; end_date: string }) {
  const created = await api().post('/api/reservations').set(auth(cyclistToken)).send({ concierge_id: conciergeId, ...w });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id;
}

describe('accounting exports (CSV + PDF bordereau)', () => {
  it('exports the commission ledger as CSV for the owner', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, window(360));

    const res = await api().get('/api/commissions/export.csv').query({ scope: 'owner' }).set(auth(owner.token));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('commissions.csv');
    expect(res.text).toContain('Réservation'); // header row
    expect(res.text).toContain('Commission');
    const lines = res.text.trim().split('\r\n');
    expect(lines.length).toBeGreaterThanOrEqual(2); // header + at least one row
  });

  it('exports payouts as CSV and a PDF bordereau per batch (admin)', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, window(361));
    await bookAndPay(concierge.id, cyclist.token, window(362));

    await endServices(owner.userId);
    const run = await api().post('/api/payouts/run').set(auth(admin.token)).send({});
    const payout = run.body.payouts.find((p: any) => p.owner_id === owner.userId);
    expect(payout.commission_count).toBe(2);

    // CSV export of payouts.
    const csv = await api().get('/api/payouts/export.csv').query({ scope: 'admin' }).set(auth(admin.token));
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('Référence');
    expect(csv.text).toContain(payout.reference);

    // PDF bordereau for the batch (binary body -> collect and check the magic bytes).
    const pdf = await api()
      .get(`/api/payouts/${payout.id}/bordereau`)
      .set(auth(admin.token))
      .buffer(true)
      .parse((res: any, cb: (err: Error | null, body: Buffer) => void) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['content-disposition']).toContain(`bordereau-${payout.reference}.pdf`);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('scopes the owner CSV to the caller and lets the owner fetch their own bordereau', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, window(363));
    await endServices(owner.userId);
    const run = await api().post('/api/payouts/run').set(auth(admin.token)).send({});
    const payout = run.body.payouts.find((p: any) => p.owner_id === owner.userId);

    // Another owner cannot fetch this bordereau.
    const other = await signup('owner');
    const forbidden = await api().get(`/api/payouts/${payout.id}/bordereau`).set(auth(other.token));
    expect(forbidden.status).toBe(403);

    // The rightful owner can.
    const ok = await api().get(`/api/payouts/${payout.id}/bordereau`).set(auth(owner.token));
    expect(ok.status).toBe(200);

    // Owner CSV export only contains the owner's own payouts (not others').
    const csv = await api().get('/api/payouts/export.csv').query({ scope: 'owner' }).set(auth(other.token));
    expect(csv.status).toBe(200);
    expect(csv.text).not.toContain(payout.reference);
  });
});
