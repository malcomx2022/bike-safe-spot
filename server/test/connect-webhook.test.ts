import { describe, it, expect } from 'vitest';
import { api, signup, auth } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { syncConnectAccount } from '../src/connect.js';

describe('Connect account.updated sync (cached payouts_enabled)', () => {
  it('caches payouts_enabled onto the matching owner profile', async () => {
    const owner = await signup('owner');
    await prisma.profile.update({
      where: { id: owner.userId },
      data: { stripeAccountId: `acct_test_${owner.userId.slice(0, 8)}`, payoutsEnabled: false },
    });

    const updated = await syncConnectAccount(`acct_test_${owner.userId.slice(0, 8)}`, true);
    expect(updated).toBe(1);
    const profile = await prisma.profile.findUnique({ where: { id: owner.userId } });
    expect(profile?.payoutsEnabled).toBe(true);

    // Unknown account -> no update.
    expect(await syncConnectAccount('acct_unknown', true)).toBe(0);
  });

  it('is reflected by the connect status endpoint (disable then enable)', async () => {
    const owner = await signup('owner');
    // Onboard (mock) -> configured + payouts_enabled.
    await api().post('/api/payouts/connect').set(auth(owner.token));
    const account = (await prisma.profile.findUnique({ where: { id: owner.userId } }))!.stripeAccountId!;

    // A webhook that disables payouts.
    await syncConnectAccount(account, false);
    let status = await api().get('/api/payouts/connect/status').set(auth(owner.token));
    expect(status.body.configured).toBe(true);
    expect(status.body.payouts_enabled).toBe(false);

    // A webhook that (re-)enables payouts.
    await syncConnectAccount(account, true);
    status = await api().get('/api/payouts/connect/status').set(auth(owner.token));
    expect(status.body.payouts_enabled).toBe(true);
  });
});
