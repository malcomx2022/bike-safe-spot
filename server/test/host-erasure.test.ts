import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';
import { putImage } from '../src/storage.js';
import { ensurePassPlans } from '../src/passPlans.js';
import { applyRetention } from '../src/retention.js';
import { CLOSED_SITE_NAME } from '../src/gdpr.js';
import { api, signup, auth, createApprovedConcierge, window, TEST_PASSWORD } from './helpers.js';

// Décision 1 : l'hôte qui efface son compte ne laisse ni nom, ni adresse, ni photo en public.

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const onDisk = (url: string) => path.join(env.uploadDir, path.basename(url));
const erase = (token: string) => api().delete('/api/profiles/me').set(auth(token)).send({ password: TEST_PASSWORD });

/** Site approuvé avec deux photos, et une réservation payée puis terminée. */
async function siteWithHistory() {
  const { owner, admin, concierge } = await createApprovedConcierge(2);
  const photos = [await putImage(PNG_1PX, 'image/png'), await putImage(PNG_1PX, 'image/png')];
  await prisma.conciergeService.update({
    where: { id: concierge.id },
    data: { images: photos, amenities: ['Abri'], description: 'Cour fermée', latitude: 45.76, longitude: 4.83 },
  });
  await prisma.profile.update({ where: { id: owner.userId }, data: { phone: '0600000000', stripeAccountId: 'acct_test_host' } });

  const cyclist = await signup('cyclist');
  const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: concierge.id, ...window(3100) });
  expect(r.status).toBe(201);
  expect((await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token))).status).toBe(200);
  await prisma.reservation.update({ where: { id: r.body.id }, data: { status: 'completed' } });
  await prisma.review.create({
    data: { reservationId: r.body.id, conciergeId: concierge.id, cyclistId: cyclist.userId, rating: 4, comment: 'Bien' },
  });
  // Lot F (F2) : l'effacement attend que l'hôte ait reçu ce qui lui est dû.
  expect((await api().post('/api/payouts/run').set(auth(admin.token)).send({ auto_process: true })).status).toBe(201);
  expect(await prisma.commission.findFirstOrThrow({ where: { reservationId: r.body.id } })).toMatchObject({ status: 'paid' });
  return { owner, admin, cyclist, concierge, photos, reservationId: r.body.id as string };
}

describe('effacement du compte d’un hôte', () => {
  it('ferme la fiche : contenu public vidé, photos supprimées du disque', async () => {
    const { owner, concierge, photos } = await siteWithHistory();
    for (const p of photos) expect(fs.existsSync(onDisk(p))).toBe(true);

    expect((await erase(owner.token)).status).toBe(204);

    const site = await prisma.conciergeService.findUniqueOrThrow({ where: { id: concierge.id } });
    expect(site).toMatchObject({
      name: CLOSED_SITE_NAME,
      description: null,
      address: '',
      city: '',
      postalCode: '',
      latitude: null,
      longitude: null,
      images: [],
      amenities: [],
      isActive: false,
    });
    expect(site.deletedAt).toBeInstanceOf(Date);
    for (const p of photos) expect(fs.existsSync(onDisk(p))).toBe(false);
    expect(await prisma.auditLog.count({ where: { action: 'concierge.close', targetId: concierge.id } })).toBe(1);
  });

  it('répond 410 sur la fiche, refuse réservation et pass, la retire des listes', async () => {
    await ensurePassPlans();
    const { owner, concierge, admin } = await siteWithHistory();
    expect((await erase(owner.token)).status).toBe(204);

    const detail = await api().get(`/api/concierges/${concierge.id}`);
    expect(detail.status).toBe(410);
    expect(detail.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(detail.body)).not.toContain('12 rue Test');

    const other = await signup('cyclist');
    const booking = await api()
      .post('/api/reservations')
      .set(auth(other.token))
      .send({ concierge_id: concierge.id, ...window(3200) });
    expect(booking.status).toBe(410);
    const pass = await api().post('/api/passes').set(auth(other.token)).send({ plan_code: 'monthly', concierge_id: concierge.id, immediate_start: true });
    expect(pass.status).toBe(410);

    const list = await api().get('/api/concierges');
    expect(list.body.map((c: { id: string }) => c.id)).not.toContain(concierge.id);
    const availability = await api()
      .get('/api/concierges/availability')
      .query({ ids: concierge.id, ...{ start: window(3200).start_date, end: window(3200).end_date } });
    expect(availability.body[concierge.id]).toBeUndefined();
    expect((await api().get(`/api/concierges/${concierge.id}/availability/stream`)).status).toBe(410);

    // Même un admin ne rouvre pas une fiche fermée.
    expect((await api().post(`/api/concierges/${concierge.id}/approve`).set(auth(admin.token))).status).toBe(410);
    expect(
      (await api().patch(`/api/concierges/${concierge.id}`).set(auth(admin.token)).send({ is_active: true })).status,
    ).toBe(410);
    // L'admin voit la fiche fermée (sans rien de son ancien contenu).
    const adminView = await api().get(`/api/concierges/${concierge.id}`).set(auth(admin.token));
    expect(adminView.status).toBe(200);
    expect(adminView.body).toMatchObject({ name: CLOSED_SITE_NAME, images: [], deleted_at: expect.any(String) });
  });

  it('garde la réservation, l’avis, la commission et le grand-livre', async () => {
    const { owner, concierge, reservationId } = await siteWithHistory();
    const ledgerBefore = await prisma.ledgerEntry.count({ where: { reservationId } });
    expect(ledgerBefore).toBeGreaterThan(0);

    expect((await erase(owner.token)).status).toBe(204);

    const reservation = await prisma.reservation.findUniqueOrThrow({ where: { id: reservationId } });
    expect(reservation).toMatchObject({ status: 'completed', paymentStatus: 'paid', conciergeId: concierge.id });
    expect(await prisma.commission.count({ where: { reservationId, ownerId: owner.userId } })).toBe(1);
    expect(await prisma.ledgerEntry.count({ where: { reservationId } })).toBe(ledgerBefore);
    // L'avis reste en base (il renvoie à la réservation), mais n'est plus public : une fiche
    // fermée répond 410 sur ses avis comme sur ses autres routes publiques (Lot AD).
    expect(await prisma.review.count({ where: { conciergeId: concierge.id } })).toBe(1);
    expect((await api().get('/api/reviews').query({ concierge_id: concierge.id })).status).toBe(410);
  });

  it('garde l’identité légale à part, en accès admin tracé, puis la purge aux échéances', async () => {
    const { owner, admin, cyclist } = await siteWithHistory();
    expect((await erase(owner.token)).status).toBe(204);

    const profile = await prisma.profile.findUniqueOrThrow({ where: { id: owner.userId } });
    expect(profile).toMatchObject({ fullName: 'Compte supprimé', phone: null, stripeAccountId: null });

    expect((await api().get(`/api/admin/legal-archive/${owner.userId}`).set(auth(cyclist.token))).status).toBe(403);
    const read = await api().get(`/api/admin/legal-archive/${owner.userId}`).set(auth(admin.token));
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ email: owner.email, full_name: 'Test User', phone: '0600000000', stripe_account_id: 'acct_test_host' });
    expect(await prisma.auditLog.count({ where: { action: 'legal_archive.read', targetId: owner.userId } })).toBe(1);
    expect((await api().get('/api/admin/legal-archive/pas-un-id').set(auth(admin.token))).status).toBe(404);

    // Un cycliste effacé ne laisse rien dans cette archive.
    const plain = await signup('cyclist');
    expect((await erase(plain.token)).status).toBe(204);
    expect(await prisma.erasedAccountArchive.count({ where: { userId: plain.userId } })).toBe(0);

    const archive = await prisma.erasedAccountArchive.findUniqueOrThrow({ where: { userId: owner.userId } });
    await applyRetention(new Date(archive.kycRetainUntil.getTime() + 1000), { accessEntryDays: 0, auditPersonalDataDays: 0 });
    expect(await prisma.erasedAccountArchive.findUniqueOrThrow({ where: { userId: owner.userId } })).toMatchObject({
      phone: null,
      stripeAccountId: null,
      email: owner.email,
    });
    await applyRetention(new Date(archive.accountingRetainUntil.getTime() + 1000), { accessEntryDays: 0, auditPersonalDataDays: 0 });
    expect(await prisma.erasedAccountArchive.count({ where: { userId: owner.userId } })).toBe(0);
  });

  it('transfère au prochain owner de l’organisation au lieu de fermer le site', async () => {
    const { owner, concierge, photos } = await siteWithHistory();
    const successor = await signup('cyclist');
    const org = await prisma.organization.create({ data: { name: 'Opérateur', type: 'operator', status: 'active' } });
    await prisma.organizationMember.createMany({
      data: [
        { orgId: org.id, userId: owner.userId, role: 'owner' },
        { orgId: org.id, userId: successor.userId, role: 'owner' },
      ],
    });
    const before = await prisma.conciergeService.update({ where: { id: concierge.id }, data: { orgId: org.id } });

    expect((await erase(owner.token)).status).toBe(204);

    const site = await prisma.conciergeService.findUniqueOrThrow({ where: { id: concierge.id } });
    expect(site).toMatchObject({ ownerId: successor.userId, name: before.name, address: before.address, isActive: true, deletedAt: null });
    expect(site.calendarSecret).not.toBe(before.calendarSecret);
    for (const p of photos) expect(fs.existsSync(onDisk(p))).toBe(true);
    expect(await prisma.userRole.count({ where: { userId: successor.userId, role: 'owner' } })).toBe(1);
    expect((await api().get(`/api/concierges/${concierge.id}`)).status).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: 'concierge.transfer', targetId: concierge.id } })).toBe(1);
    expect(await prisma.erasedAccountArchive.count({ where: { userId: owner.userId } })).toBe(1);
    for (const p of photos) fs.unlinkSync(onDisk(p));
  });

  it('refuse l’effacement tant qu’un cycliste a un pass en cours sur le site', async () => {
    await ensurePassPlans();
    const { owner, concierge } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const plan = await prisma.passPlan.findFirstOrThrow({ where: { code: 'monthly' } });
    await prisma.pass.create({ data: { userId: cyclist.userId, planId: plan.id, conciergeId: concierge.id, status: 'active' } });

    const res = await erase(owner.token);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/pass en cours/);
    expect((await prisma.conciergeService.findUniqueOrThrow({ where: { id: concierge.id } })).deletedAt).toBeNull();
  });
});
