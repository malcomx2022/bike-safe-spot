import { describe, it, expect } from 'vitest';
import { api, signup, auth, ADMIN_CODE, uploadedRef } from './helpers.js';
import { prisma } from '../src/prisma.js';

// P1-12 — une fiche approuvée dont le contenu validé change repasse en validation.

const BASE = {
  name: 'Abri des Halles', description: 'Local fermé, accès par badge.',
  address: '4 rue des Halles', city: 'Lyon', postal_code: '69001', latitude: 45.76, longitude: 4.83,
  hourly_rate: 2, daily_rate: 15, weekly_rate: null, monthly_rate: 24.9,
  cancellation_cutoff_hours: 24, cancellation_fee_rate: 0.5,
  capacity: 6, amenities: ['Vidéosurveillance'], images: ['/uploads/11111111-1111-4111-8111-111111111111.jpg'],
};

async function approvedSite() {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  // Lot S : la photo de la fiche est une image envoyée par son hôte.
  const images = [await uploadedRef(owner.userId)];
  const c = await api().post('/api/concierges').set(auth(owner.token)).send({ ...BASE, images, name: `Reval-${Date.now()}` });
  expect(c.status).toBe(201);
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  return { admin, owner, images, id: c.body.id as string, name: c.body.name as string };
}

const patch = (token: string, id: string, body: object) => api().patch(`/api/concierges/${id}`).set(auth(token)).send(body);
const isListed = async (id: string) =>
  ((await api().get('/api/concierges')).body as { id: string }[]).some((c) => c.id === id);

describe('concierge re-validation (P1-12)', () => {
  it('sends an approved listing back to review when its address, photos or rates change', async () => {
    for (const change of [{ address: '99 rue Ailleurs' }, { images: 'new' }, { daily_rate: 40 }, { name: 'Tout autre nom' }]) {
      const { owner, id } = await approvedSite();
      expect(await isListed(id)).toBe(true);

      const body = 'images' in change ? { images: [await uploadedRef(owner.userId)] } : change;
      const res = await patch(owner.token, id, body);
      expect(res.status).toBe(200);
      expect(res.body.approval_status).toBe('pending');
      // Hors ligne tant qu'un admin n'a pas revu la fiche : ni recherche, ni réservation.
      expect(await isListed(id)).toBe(false);
      const cyclist = await signup('cyclist');
      const start = new Date(Date.now() + 5 * 86_400_000);
      const booking = await api().post('/api/reservations').set(auth(cyclist.token)).send({
        concierge_id: id, start_date: start.toISOString(), end_date: new Date(start.getTime() + 86_400_000).toISOString(),
      });
      expect(booking.status).toBe(404);
    }
  });

  it('keeps the listing online when nothing validated actually changes', async () => {
    const { owner, id, name, images } = await approvedSite();
    // Le formulaire renvoie tous les champs : des valeurs identiques ne déclenchent rien.
    const same = await patch(owner.token, id, { ...BASE, images, name });
    expect(same.body.approval_status).toBe('approved');
    // Capacité, équipements, politique d'annulation et mise hors ligne se règlent sans relecture.
    const free = await patch(owner.token, id, {
      capacity: 8, amenities: ['Casiers'], cancellation_cutoff_hours: 48, cancellation_fee_rate: 0.2, is_active: false,
    });
    expect(free.status).toBe(200);
    expect(free.body.approval_status).toBe('approved');
    expect(free.body.capacity).toBe(8);
  });

  it('records which fields changed, and re-approval puts the listing back online', async () => {
    const { admin, owner, id } = await approvedSite();
    await patch(owner.token, id, { address: '12 quai Neuf', monthly_rate: 30 });

    const audit = await prisma.auditLog.findFirst({ where: { action: 'concierge.revalidation_required', targetId: id } });
    expect((audit!.metadata as { fields: string[] }).fields.sort()).toEqual(['address', 'monthlyRate']);
    const row = await prisma.conciergeService.findUniqueOrThrow({ where: { id } });
    expect(row.approvedAt).toBeNull();
    expect(row.approvedById).toBeNull();

    // La fiche est dans la file d'attente de l'admin, qui la remet en ligne.
    const queue = await api().get('/api/concierges/admin').query({ status: 'pending', q: row.name }).set(auth(admin.token));
    expect(queue.body.concierges.some((c: { id: string }) => c.id === id)).toBe(true);
    expect((await api().post(`/api/concierges/${id}/approve`).set(auth(admin.token))).body.approval_status).toBe('approved');
    expect(await isListed(id)).toBe(true);
  });

  it('lets an admin edit without review, and leaves a rejected listing rejected', async () => {
    const { admin, owner, id } = await approvedSite();
    expect((await patch(admin.token, id, { address: '1 place Corrigée' })).body.approval_status).toBe('approved');

    await api().post(`/api/concierges/${id}/reject`).set(auth(admin.token)).send({ reason: 'Photos non conformes au lieu.' });
    // Corriger une fiche refusée ne la resoumet pas : c'est le rôle de /resubmit.
    expect((await patch(owner.token, id, { images: [await uploadedRef(owner.userId)] })).body.approval_status).toBe('rejected');
  });
});
