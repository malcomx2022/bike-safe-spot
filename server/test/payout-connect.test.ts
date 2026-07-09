import { describe, it, expect } from 'vitest';
import { api, signup, auth } from './helpers.js';

// These run in mock mode (no STRIPE_SECRET_KEY), so onboarding marks the owner
// configured immediately without hitting Stripe.
describe('payout account onboarding (Stripe Connect, mock mode)', () => {
  it('reports not configured before onboarding, configured after', async () => {
    const owner = await signup('owner');

    const before = await api().get('/api/payouts/connect/status').set(auth(owner.token));
    expect(before.status).toBe(200);
    expect(before.body.mock).toBe(true);
    expect(before.body.configured).toBe(false);

    const connect = await api().post('/api/payouts/connect').set(auth(owner.token));
    expect(connect.status).toBe(200);
    expect(connect.body.configured).toBe(true);

    const after = await api().get('/api/payouts/connect/status').set(auth(owner.token));
    expect(after.body.configured).toBe(true);
    expect(after.body.payouts_enabled).toBe(true);
  });

  it('is idempotent (re-running onboarding keeps the same configured state)', async () => {
    const owner = await signup('owner');
    await api().post('/api/payouts/connect').set(auth(owner.token));
    const second = await api().post('/api/payouts/connect').set(auth(owner.token));
    expect(second.status).toBe(200);
    expect(second.body.configured).toBe(true);
  });

  it('forbids cyclists from onboarding a payout account', async () => {
    const cyclist = await signup('cyclist');
    expect((await api().post('/api/payouts/connect').set(auth(cyclist.token))).status).toBe(403);
    expect((await api().get('/api/payouts/connect/status').set(auth(cyclist.token))).status).toBe(403);
  });
});
