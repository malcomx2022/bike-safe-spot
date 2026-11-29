import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, TEST_PASSWORD } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { ensurePassPlans } from '../src/passPlans.js';

// B1 — socle B2B : seed rejouable, contraintes de clés, couverture RGPD.

const plan = async (code: string) => prisma.passPlan.findUniqueOrThrow({ where: { code } });
const newOrg = (type = 'operator') => prisma.organization.create({ data: { name: `Org-${Date.now()}`, type } });

describe('B2B schema (B1)', () => {
  it('seeds the pass plans once, and never overwrites an edited price', async () => {
    await ensurePassPlans();
    await prisma.passPlan.update({ where: { code: 'yearly' }, data: { price: 199 } });
    expect(await ensurePassPlans()).toBe(0);

    expect((await plan('monthly')).price).toBeNull(); // D1 : tarif du site
    expect(Number((await plan('yearly')).price)).toBe(199);
    await prisma.passPlan.update({ where: { code: 'yearly' }, data: { price: null } });
  });

  it('detaches sites from a deleted organisation and keeps one membership per user', async () => {
    const { concierge, owner } = await createApprovedConcierge(2);
    const org = await newOrg();
    await prisma.conciergeService.update({ where: { id: concierge.id }, data: { orgId: org.id } });
    await prisma.organizationMember.create({ data: { orgId: org.id, userId: owner.userId, role: 'owner' } });

    await expect(
      prisma.organizationMember.create({ data: { orgId: org.id, userId: owner.userId, role: 'staff' } }),
    ).rejects.toThrow();

    await prisma.organization.delete({ where: { id: org.id } });
    const site = await prisma.conciergeService.findUniqueOrThrow({ where: { id: concierge.id } });
    expect(site.orgId).toBeNull(); // SetNull : le site et ses réservations survivent
    expect(await prisma.organizationMember.count({ where: { orgId: org.id } })).toBe(0);
  });

  it('refuses to delete a plan or an organisation that money depends on', async () => {
    await ensurePassPlans();
    const cyclist = await signup('cyclist');
    const temp = await prisma.passPlan.create({ data: { code: `tmp-${Date.now()}`, name: 'Temp', durationDays: 7 } });
    await prisma.pass.create({ data: { userId: cyclist.userId, planId: temp.id } });
    await expect(prisma.passPlan.delete({ where: { id: temp.id } })).rejects.toThrow();

    const employer = await newOrg('employer');
    await prisma.invoice.create({
      data: { orgId: employer.id, periodStart: new Date(), periodEnd: new Date(), amountHt: 100, vatAmount: 20 },
    });
    await expect(prisma.organization.delete({ where: { id: employer.id } })).rejects.toThrow();
  });

  it('exports memberships and passes, and blocks erasure while a pass is running', async () => {
    await ensurePassPlans();
    const cyclist = await signup('cyclist');
    const org = await newOrg('employer');
    await prisma.organizationMember.create({ data: { orgId: org.id, userId: cyclist.userId, role: 'billing' } });
    const pass = await prisma.pass.create({
      data: { userId: cyclist.userId, planId: (await plan('monthly')).id, status: 'active' },
    });

    const exported = await api().get('/api/profiles/me/export').set(auth(cyclist.token));
    expect(exported.status).toBe(200);
    expect(exported.body.organizations[0].role).toBe('billing');
    expect(exported.body.passes[0].plan.code).toBe('monthly');

    const blocked = await api().delete('/api/profiles/me').set(auth(cyclist.token)).send({ password: TEST_PASSWORD });
    expect(blocked.status).toBe(409);

    await prisma.pass.update({ where: { id: pass.id }, data: { status: 'cancelled' } });
    const erased = await api().delete('/api/profiles/me').set(auth(cyclist.token)).send({ password: TEST_PASSWORD });
    expect(erased.status).toBe(204);
    expect(await prisma.organizationMember.count({ where: { userId: cyclist.userId } })).toBe(0);
    expect(await prisma.pass.count({ where: { userId: cyclist.userId } })).toBe(1); // trace conservée
  });
});
