import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/prisma.js';
import { ensurePassPlans } from '../src/passPlans.js';
import {
  ACCESS_ENTRY_RETENTION_MIN_DAYS,
  TOKEN_PURGE_GRACE_DAYS,
  applyRetention,
  purgeExpiredTokens,
} from '../src/retention.js';
import { api, signup, auth, createApprovedConcierge } from './helpers.js';

const DAY = 86_400_000;
const NOW = new Date('2031-06-15T12:00:00.000Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);

describe('purge des jetons expirés', () => {
  it('supprime ceux expirés depuis plus de la marge, garde les autres', async () => {
    const { userId } = await signup('cyclist');
    const old = daysAgo(TOKEN_PURGE_GRACE_DAYS + 1);
    const recent = daysAgo(TOKEN_PURGE_GRACE_DAYS - 1);
    const refresh = (expiresAt: Date) =>
      prisma.refreshToken.create({ data: { id: randomUUID(), userId, tokenHash: randomUUID(), expiresAt } });
    const [oldRefresh, recentRefresh] = [await refresh(old), await refresh(recent)];
    const oldReset = await prisma.passwordResetToken.create({ data: { userId, tokenHash: randomUUID(), expiresAt: old } });
    const oldVerify = await prisma.emailVerificationToken.create({ data: { userId, tokenHash: randomUUID(), expiresAt: old } });
    const liveVerify = await prisma.emailVerificationToken.create({
      data: { userId, tokenHash: randomUUID(), expiresAt: new Date(NOW.getTime() + DAY) },
    });

    const result = await purgeExpiredTokens(NOW);
    expect(result.refresh_tokens).toBeGreaterThanOrEqual(1);
    expect(result.password_reset_tokens).toBeGreaterThanOrEqual(1);
    expect(result.email_verification_tokens).toBeGreaterThanOrEqual(1);

    expect(await prisma.refreshToken.findUnique({ where: { id: oldRefresh.id } })).toBeNull();
    expect(await prisma.passwordResetToken.findUnique({ where: { id: oldReset.id } })).toBeNull();
    expect(await prisma.emailVerificationToken.findUnique({ where: { id: oldVerify.id } })).toBeNull();
    expect(await prisma.refreshToken.findUnique({ where: { id: recentRefresh.id } })).not.toBeNull();
    expect(await prisma.emailVerificationToken.findUnique({ where: { id: liveVerify.id } })).not.toBeNull();
  });

  it('ne touche pas à la session en cours', async () => {
    const cyclist = await signup('cyclist');
    await purgeExpiredTokens();
    expect((await api().get('/api/auth/me').set(auth(cyclist.token))).status).toBe(200);
    expect(await prisma.refreshToken.count({ where: { userId: cyclist.userId } })).toBeGreaterThan(0);
  });
});

describe('durées de conservation', () => {
  beforeAll(async () => {
    await ensurePassPlans();
  });

  async function accessEntriesAt(ages: number[]) {
    const { concierge } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const plan = await prisma.passPlan.findFirstOrThrow({ where: { code: 'monthly' } });
    const pass = await prisma.pass.create({
      data: { userId: cyclist.userId, planId: plan.id, conciergeId: concierge.id, status: 'active' },
    });
    for (const [i, age] of ages.entries()) {
      await prisma.accessEntry.create({
        data: { passId: pass.id, conciergeId: concierge.id, method: 'qr', totpCounter: i, occurredAt: daysAgo(age) },
      });
    }
    return pass.id;
  }
  const ages = async (passId: string) =>
    (await prisma.accessEntry.findMany({ where: { passId }, orderBy: { totpCounter: 'asc' } })).map((e) =>
      Math.round((NOW.getTime() - e.occurredAt.getTime()) / DAY),
    );

  it('ne purge rien par défaut (durées non fixées)', async () => {
    const passId = await accessEntriesAt([400, 2]);
    const result = await applyRetention(NOW, { accessEntryDays: 0, auditPersonalDataDays: 0 });
    expect(result).toMatchObject({ access_entries_deleted: 0, audit_logs_cleared: 0 });
    expect(await ages(passId)).toEqual([400, 2]);
  });

  it('supprime les passages plus anciens que la durée fixée', async () => {
    const passId = await accessEntriesAt([400, 100, 2]);
    const result = await applyRetention(NOW, { accessEntryDays: 365, auditPersonalDataDays: 0 });
    expect(result.access_entries_deleted).toBeGreaterThanOrEqual(1);
    expect(await ages(passId)).toEqual([100, 2]);
  });

  it('ne descend jamais sous le délai de resynchronisation hors ligne (anti-rejeu)', async () => {
    const passId = await accessEntriesAt([ACCESS_ENTRY_RETENTION_MIN_DAYS + 1, ACCESS_ENTRY_RETENTION_MIN_DAYS - 1]);
    const result = await applyRetention(NOW, { accessEntryDays: 1, auditPersonalDataDays: 0 });
    expect(result.policy.access_entry_days).toBe(ACCESS_ENTRY_RETENTION_MIN_DAYS);
    expect(await ages(passId)).toEqual([ACCESS_ENTRY_RETENTION_MIN_DAYS - 1]);
  });

  it('retire IP et email des lignes d’audit anciennes, sans supprimer la ligne', async () => {
    const targetId = randomUUID();
    const log = (createdAt: Date) =>
      prisma.auditLog.create({
        data: {
          action: 'auth.login',
          targetType: 'user',
          targetId,
          ip: '203.0.113.9',
          metadata: { email: 'x@example.com', method: 'password' },
          createdAt,
        },
      });
    const [old, recent] = [await log(daysAgo(400)), await log(daysAgo(10))];

    await applyRetention(NOW, { accessEntryDays: 0, auditPersonalDataDays: 365 });
    const after = await prisma.auditLog.findMany({ where: { targetId }, orderBy: { createdAt: 'asc' } });
    expect(after.map((l) => l.id)).toEqual([old.id, recent.id]);
    expect(after[0]).toMatchObject({ ip: null, metadata: { method: 'password' }, action: 'auth.login' });
    expect(after[1]).toMatchObject({ ip: '203.0.113.9', metadata: { email: 'x@example.com', method: 'password' } });
  });
});

describe('POST /api/admin/retention/run', () => {
  it('est réservé à l’admin et tracé au journal', async () => {
    const { admin } = await createApprovedConcierge(1);
    const cyclist = await signup('cyclist');
    expect((await api().post('/api/admin/retention/run').set(auth(cyclist.token))).status).toBe(403);

    const res = await api().post('/api/admin/retention/run').set(auth(admin.token));
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('refresh_tokens');
    expect(res.body).toHaveProperty('access_entries_deleted');
    const trace = await prisma.auditLog.findFirst({ where: { action: 'retention.run', actorId: admin.userId } });
    expect(trace).not.toBeNull();
  });
});
