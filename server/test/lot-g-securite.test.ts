import { describe, it, expect, beforeAll } from 'vitest';

// Lot G — sécurité et RGPD (revue du 2026-12-06) :
// G1. inscription push limitée aux services de notification (https), nombre d'appareils borné ;
// G2. l'effacement retire le motif des remboursements admin du journal d'audit ;
// G3. la fiche publique n'expose ni l'id de l'hôte, ni l'admin qui l'a approuvée, ni le motif de refus ;
// G5. listes publiques et exports bornés, export des prospects tracé.
import { api, signup, auth, createApprovedConcierge, pinCommissionRate, window, ADMIN_CODE, TEST_PASSWORD } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { isAllowedPushEndpoint, MAX_PUSH_SUBSCRIPTIONS_PER_USER } from '../src/push.js';
import { CSV_EXPORT_MAX_ROWS, exportTooLarge } from '../src/csv.js';
import { REVIEWS_PAGE_MAX } from '../src/routes/reviews.js';

const subscribe = (token: string, endpoint: string) =>
  api().post('/api/push/subscribe').set(auth(token)).send({ endpoint, keys: { p256dh: 'p', auth: 'a' } });

describe('Lot G — sécurité et RGPD', () => {
  beforeAll(async () => {
    await pinCommissionRate(0.15, 0);
  });

  describe('G1 — inscriptions push', () => {
    it('n’accepte que l’adresse https d’un service de notification', () => {
      for (const ok of [
        'https://fcm.googleapis.com/fcm/send/abc',
        'https://updates.push.services.mozilla.com/wpush/v2/abc',
        'https://web.push.apple.com/QGx',
        'https://wns2-par02p.notify.windows.com/w/?token=abc',
      ]) {
        expect(isAllowedPushEndpoint(ok), ok).toBe(true);
      }
      for (const bad of [
        'http://fcm.googleapis.com/fcm/send/abc', // pas https
        'https://10.0.0.5/redis',
        'https://169.254.169.254/latest/meta-data',
        'https://localhost/x',
        'https://push.example.com/sub/abc',
        'https://fcm.googleapis.com.evil.test/x', // suffixe trompeur
        'https://evilfcm.googleapis.com.attacker.io/x',
        'https://fcm.googleapis.com:8443/x', // port explicite
        'https://user:pw@fcm.googleapis.com/x',
        'pas-une-url',
      ]) {
        expect(isAllowedPushEndpoint(bad), bad).toBe(false);
      }
    });

    it('refuse (400) une adresse interne et borne le nombre d’appareils d’un compte', async () => {
      const cyclist = await signup('cyclist');
      expect((await subscribe(cyclist.token, 'http://10.0.0.5:6379/')).status).toBe(400);
      expect((await subscribe(cyclist.token, 'https://169.254.169.254/latest')).status).toBe(400);
      expect(await prisma.pushSubscription.count({ where: { userId: cyclist.userId } })).toBe(0);

      const total = MAX_PUSH_SUBSCRIPTIONS_PER_USER + 3;
      for (let i = 0; i < total; i++) {
        expect((await subscribe(cyclist.token, `https://fcm.googleapis.com/fcm/send/g1-${cyclist.userId}-${i}`)).status).toBe(201);
      }
      const kept = await prisma.pushSubscription.findMany({ where: { userId: cyclist.userId }, select: { endpoint: true } });
      expect(kept).toHaveLength(MAX_PUSH_SUBSCRIPTIONS_PER_USER);
      // Les plus anciennes ont cédé la place, la dernière est gardée.
      expect(kept.map((k) => k.endpoint)).toContain(`https://fcm.googleapis.com/fcm/send/g1-${cyclist.userId}-${total - 1}`);
      expect(kept.map((k) => k.endpoint)).not.toContain(`https://fcm.googleapis.com/fcm/send/g1-${cyclist.userId}-0`);
    });
  });

  describe('G2 — effacement et journal d’audit', () => {
    it('retire le motif d’un remboursement admin, garde la trace', async () => {
      const { concierge, admin } = await createApprovedConcierge(2);
      const cyclist = await signup('cyclist');
      const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: concierge.id, ...window(3300) });
      await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
      const refund = await api()
        .post(`/api/payments/${r.body.id}/refund`)
        .set(auth(admin.token))
        .send({ reason: 'Client mécontent, appel du 12 : voisin bruyant' });
      expect(refund.status).toBe(200);
      const before = await prisma.auditLog.findFirstOrThrow({ where: { action: 'payment.refund', targetId: r.body.id } });
      expect(before.metadata).toMatchObject({ reason: expect.stringContaining('voisin') });

      expect((await api().delete('/api/profiles/me').set(auth(cyclist.token)).send({ password: TEST_PASSWORD })).status).toBe(204);

      const after = await prisma.auditLog.findUniqueOrThrow({ where: { id: before.id } });
      expect(after.metadata).not.toHaveProperty('reason');
      expect(after.metadata).toMatchObject({ amount: expect.any(Number) });
    });
  });

  describe('G3 — fiche publique', () => {
    it('n’expose ni l’hôte, ni l’admin, ni le motif de refus ; l’hôte et l’admin les voient', async () => {
      const { concierge, owner, admin } = await createApprovedConcierge(2);
      const pub = await api().get(`/api/concierges/${concierge.id}`);
      expect(pub.status).toBe(200);
      for (const key of ['owner_id', 'approved_by', 'rejection_reason']) expect(pub.body).not.toHaveProperty(key);

      const list = await api().get('/api/concierges');
      const listed = list.body.find((c: { id: string }) => c.id === concierge.id);
      expect(listed).toBeDefined();
      expect(listed).not.toHaveProperty('owner_id');
      expect(listed).not.toHaveProperty('approved_by');

      const asHost = await api().get(`/api/concierges/${concierge.id}`).set(auth(owner.token));
      expect(asHost.body).toMatchObject({ owner_id: owner.userId });
      const asAdmin = await api().get(`/api/concierges/${concierge.id}`).set(auth(admin.token));
      expect(asAdmin.body).toMatchObject({ owner_id: owner.userId, approved_by: admin.userId });

      // Une réservation montre la fiche sans l'identifiant de l'hôte au cycliste.
      const cyclist = await signup('cyclist');
      const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: concierge.id, ...window(3310) });
      expect(r.status).toBe(201);
      const mine = await api().get(`/api/reservations/${r.body.id}`).set(auth(cyclist.token));
      expect(mine.body.concierge_services).not.toHaveProperty('owner_id');
    });
  });

  describe('G5 — listes et exports bornés', () => {
    it('pagine les avis publics (limite plafonnée), sans email', async () => {
      const { concierge } = await createApprovedConcierge(5);
      for (let i = 0; i < 3; i++) {
        const c = await signup('cyclist');
        const r = await prisma.reservation.create({
          data: {
            cyclistId: c.userId, conciergeId: concierge.id, startDate: new Date(Date.UTC(2031, 0, 1 + i)),
            endDate: new Date(Date.UTC(2031, 0, 1 + i, 2)), totalAmount: 4, status: 'completed', paymentStatus: 'paid',
            bookedHourlyRate: 2, bookedDailyRate: 15, bookedCancellationCutoffHours: 24, bookedCancellationFeeRate: 0,
          },
        });
        await prisma.review.create({ data: { reservationId: r.id, conciergeId: concierge.id, cyclistId: c.userId, rating: 4, comment: `Avis ${i}` } });
      }
      const page = (q: Record<string, unknown>) => api().get('/api/reviews').query({ concierge_id: concierge.id, ...q });
      expect((await page({ limit: 2 })).body).toHaveLength(2);
      expect((await page({ limit: 2, offset: 2 })).body).toHaveLength(1);
      const all = await page({ limit: 100_000 });
      expect(all.body).toHaveLength(3);
      expect(JSON.stringify(all.body)).not.toContain('@');
      expect(REVIEWS_PAGE_MAX).toBeLessThanOrEqual(100);
      expect((await api().get('/api/reviews/stats').query({ concierge_id: concierge.id })).body.count).toBe(3);
    });

    it('refuse un export au-delà du plafond plutôt que de le tronquer', () => {
      expect(exportTooLarge(CSV_EXPORT_MAX_ROWS)).toBeNull();
      expect(exportTooLarge(CSV_EXPORT_MAX_ROWS + 1)).toMatch(/réduisez la période/);
    });

    it('trace l’export des prospects employeurs, réservé aux admins', async () => {
      const admin = await signup('admin', { adminCode: ADMIN_CODE });
      const owner = await signup('owner');
      expect((await api().get('/api/employer-leads/export.csv').set(auth(owner.token))).status).toBe(403);
      const res = await api().get('/api/employer-leads/export.csv').query({ status: 'new' }).set(auth(admin.token));
      expect(res.status).toBe(200);
      const logged = await prisma.auditLog.findFirstOrThrow({ where: { action: 'lead.export', actorId: admin.userId } });
      expect(logged.metadata).toMatchObject({ count: expect.any(Number), status: 'new' });
    });
  });
});
