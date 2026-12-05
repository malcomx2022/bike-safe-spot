import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/prisma.js';
import { recordLedger } from '../src/ledger.js';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';

// Migration 20261205030000_db_invariants : la base refuse elle-même ce que le code s'interdit.

describe('grand-livre : ajout seul, imposé par la base', () => {
  it('refuse toute modification ou suppression d’une écriture', async () => {
    const reference = `INV-${randomUUID()}`;
    await recordLedger(prisma, { entryType: 'payment', occurredAt: new Date(), reference, description: 'Test' }, [
      { account: 'gmv', amount: 10 },
      { account: 'owner_payable', amount: 10 },
    ]);
    const row = await prisma.ledgerEntry.findFirstOrThrow({ where: { reference, account: 'gmv' } });

    await expect(prisma.ledgerEntry.update({ where: { id: row.id }, data: { amount: 1 } })).rejects.toThrow(/ajout seul/);
    await expect(prisma.ledgerEntry.delete({ where: { id: row.id } })).rejects.toThrow(/ajout seul/);
    await expect(prisma.$executeRawUnsafe('TRUNCATE ledger_entries')).rejects.toThrow(/ajout seul/);
    expect(Number((await prisma.ledgerEntry.findUniqueOrThrow({ where: { id: row.id } })).amount)).toBe(10);
  });

  it('refuse un compte ou un type d’écriture inconnu', async () => {
    const base = { occurredAt: new Date(), reference: `INV-${randomUUID()}`, description: 'Test' };
    await expect(
      prisma.ledgerEntry.create({ data: { ...base, entryType: 'payment', account: 'caisse_noire', amount: 1 } }),
    ).rejects.toThrow(/ledger_entries_account_check/);
    await expect(
      prisma.ledgerEntry.create({ data: { ...base, entryType: 'gift', account: 'gmv', amount: 1 } }),
    ).rejects.toThrow(/ledger_entries_entry_type_check/);
  });
});

describe('journal d’audit : ajout seul, sauf l’effacement RGPD', () => {
  const entry = () =>
    prisma.auditLog.create({
      data: {
        action: 'test.action',
        targetType: 'user',
        targetId: randomUUID(),
        ip: '203.0.113.7',
        metadata: { email: 'x@example.com', reason: 'texte libre', amount: 12 },
      },
    });

  it('laisse vider l’IP et retirer des clés de metadata', async () => {
    const log = await entry();
    await prisma.$executeRaw`UPDATE audit_logs SET ip = NULL, metadata = metadata - 'email' - 'reason' WHERE id = ${log.id}::uuid`;
    const after = await prisma.auditLog.findUniqueOrThrow({ where: { id: log.id } });
    expect(after.ip).toBeNull();
    expect(after.metadata).toEqual({ amount: 12 });
  });

  it('refuse de réécrire qui, quoi, quand, ou d’ajouter une donnée', async () => {
    const log = await entry();
    const id = log.id;
    await expect(prisma.auditLog.update({ where: { id }, data: { action: 'autre.action' } })).rejects.toThrow(/ajout seul/);
    await expect(prisma.auditLog.update({ where: { id }, data: { targetId: randomUUID() } })).rejects.toThrow(/ajout seul/);
    await expect(prisma.auditLog.update({ where: { id }, data: { createdAt: new Date(0) } })).rejects.toThrow(/ajout seul/);
    await expect(prisma.auditLog.update({ where: { id }, data: { ip: '198.51.100.1' } })).rejects.toThrow(/ajout seul/);
    await expect(
      prisma.auditLog.update({ where: { id }, data: { metadata: { email: 'x@example.com', reason: 'texte libre', amount: 99 } } }),
    ).rejects.toThrow(/ajout seul/);
    await expect(
      prisma.auditLog.update({
        where: { id },
        data: { metadata: { email: 'x@example.com', reason: 'texte libre', amount: 12, ajout: true } },
      }),
    ).rejects.toThrow(/ajout seul/);
    await expect(prisma.auditLog.delete({ where: { id } })).rejects.toThrow(/ajout seul/);
  });
});

describe('statuts bornés par la base', () => {
  it('refuse un statut inconnu, accepte les statuts du cycle de vie', async () => {
    const { concierge } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: concierge.id, ...window(2200) });
    expect(r.status).toBe(201);

    await expect(prisma.reservation.update({ where: { id: r.body.id }, data: { status: 'no_show' } })).rejects.toThrow(
      /reservations_status_check/,
    );
    await expect(
      prisma.reservation.update({ where: { id: r.body.id }, data: { paymentStatus: 'free' } }),
    ).rejects.toThrow(/reservations_payment_status_check/);
    await expect(prisma.conciergeService.update({ where: { id: concierge.id }, data: { approvalStatus: 'maybe' } })).rejects.toThrow(
      /concierge_services_approval_status_check/,
    );
    await prisma.reservation.update({ where: { id: r.body.id }, data: { status: 'cancelled' } });
  });
});
