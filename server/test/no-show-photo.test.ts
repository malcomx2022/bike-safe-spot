import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { api, signup, auth, ADMIN_CODE, pinCommissionRate, evidencePhoto, noShowWithPhoto } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';
import { purgeNoShowPhotos } from '../src/retention.js';
import { EVIDENCE_RETENTION_DAYS } from '../src/evidence.js';
import { anonymizeUser } from '../src/gdpr.js';

// Décision 2 — photo facultative du constat de non-présentation : jamais obligatoire, jamais
// publique, ré-encodée sans métadonnées, purgée après 30 jours. Sans photo, frais plafonnés
// à la première heure (ou au premier jour). Tarifs : 2 €/h, 15 €/jour ; taux épinglé à 15 %.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

beforeAll(async () => {
  await pinCommissionRate(0.15);
});

/** Réservation payée de `hours` heures, commencée depuis `ago` heures, deux contacts tracés. */
async function lateBooking(hours = 12, ago = 3) {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const c = await api()
    .post('/api/concierges')
    .set(auth(owner.token))
    .send({ name: `Photo-${Date.now()}`, address: '2 rue P', city: 'Lyon', postal_code: '69002', hourly_rate: 2, daily_rate: 15, capacity: 3 });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  const cyclist = await signup('cyclist');
  const start = Date.now() + 26 * HOUR;
  const r = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({ concierge_id: c.body.id, start_date: new Date(start).toISOString(), end_date: new Date(start + hours * HOUR).toISOString() });
  expect(r.status).toBe(201);
  expect((await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token))).status).toBe(200);
  const shift = start - (Date.now() - ago * HOUR);
  await prisma.reservation.update({
    where: { id: r.body.id },
    data: { startDate: new Date(start - shift), endDate: new Date(start + hours * HOUR - shift) },
  });
  for (const channel of ['sms', 'phone']) {
    expect((await api().post(`/api/reservations/${r.body.id}/contact-attempts`).set(auth(owner.token)).send({ channel })).status).toBe(201);
  }
  return { admin, owner, cyclist, id: r.body.id as string };
}

const storedPath = (key: string) => path.join(env.evidenceDir, key);

describe('photo du constat de non-présentation', () => {
  it('reste facultative : sans photo, le constat passe et les frais sont plafonnés à la première heure', async () => {
    const b = await lateBooking(12); // 24 € payés : 12 € au barème complet, 2 € sans photo
    const res = await api().post(`/api/reservations/${b.id}/no-show`).set(auth(b.owner.token)).send({ note: 'Personne, aucun message' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ cancellation_fee: 2, refund_amount: 22, no_show_photo: false, no_show_photo_at: null });
    const audit = await prisma.auditLog.findFirst({ where: { action: 'reservation.no_show', targetId: b.id } });
    expect(audit?.metadata).toMatchObject({ fee: 2, with_photo: false });
    expect((await api().get(`/api/reservations/${b.id}/no-show-photo`).set(auth(b.owner.token))).status).toBe(404);
  });

  it('plafonne au premier jour une réservation longue sans photo', async () => {
    const b = await lateBooking(24 * 10, 25); // 10 jours = 150 € : 37,50 € au barème, 15 € sans photo
    const res = await api().post(`/api/reservations/${b.id}/no-show`).set(auth(b.owner.token)).send({ note: 'Personne, aucun message' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ cancellation_fee: 15, refund_amount: 135 });
  });

  it('avec photo et attestation : barème complet, fichier privé ré-encodé sans EXIF', async () => {
    const original = await evidencePhoto();
    expect((await sharp(original).metadata()).exif).toBeDefined();

    const b = await lateBooking(12);
    const res = await noShowWithPhoto(b.owner.token, b.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ cancellation_fee: 12, refund_amount: 12, no_show_photo: true });
    expect(res.body.no_show_photo_at).toEqual(expect.any(String));
    // La clé de stockage ne sort jamais dans l'API.
    expect(JSON.stringify(res.body)).not.toMatch(/no_show_photo_key|\.jpg/);

    const row = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(row.noShowPhotoKey).toMatch(/\.jpg$/);
    const stored = fs.readFileSync(storedPath(row.noShowPhotoKey!));
    const meta = await sharp(stored).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.exif).toBeUndefined();
    expect(stored.includes(Buffer.from('AB-123-CD'))).toBe(false);
    // Hors du dossier public /uploads.
    expect(path.relative(env.uploadDir, env.evidenceDir).startsWith('..')).toBe(true);

    // L'hôte et un admin la lisent, en flux, sans cache.
    const read = await api().get(`/api/reservations/${b.id}/no-show-photo`).set(auth(b.owner.token)).buffer(true);
    expect(read.status).toBe(200);
    expect(read.headers['content-type']).toBe('image/jpeg');
    expect(read.headers['cache-control']).toBe('private, no-store');
    expect(Buffer.compare(read.body as Buffer, stored)).toBe(0);
    expect((await api().get(`/api/reservations/${b.id}/no-show-photo`).set(auth(b.admin.token))).status).toBe(200);
    fs.unlinkSync(storedPath(row.noShowPhotoKey!));
  });

  it("n'est lisible ni sans connexion, ni par un autre hôte, ni par le cycliste, ni en public", async () => {
    const b = await lateBooking(12);
    expect((await noShowWithPhoto(b.owner.token, b.id)).status).toBe(200);
    const url = `/api/reservations/${b.id}/no-show-photo`;
    expect((await api().get(url)).status).toBe(401);
    const stranger = await signup('owner');
    expect((await api().get(url).set(auth(stranger.token))).status).toBe(403);
    expect((await api().get(url).set(auth(b.cyclist.token))).status).toBe(403);
    expect((await api().get('/api/reservations/00000000-0000-4000-8000-000000000000/no-show-photo').set(auth(b.owner.token))).status).toBe(404);
    // Aucune route publique ne la sert : ni /uploads, ni la fiche.
    const key = (await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } })).noShowPhotoKey!;
    expect((await api().get(`/uploads/${key}`)).status).toBe(404);
    fs.unlinkSync(storedPath(key));
  });

  it('exige l’attestation, refuse un format autre que JPEG/PNG et ne touche alors à rien', async () => {
    const b = await lateBooking(12);
    const photo = await evidencePhoto();
    const noAttestation = await api()
      .post(`/api/reservations/${b.id}/no-show`)
      .set(auth(b.owner.token))
      .field('note', 'Place vide')
      .attach('photo', photo, { filename: 'p.jpg', contentType: 'image/jpeg' });
    expect(noAttestation.status).toBe(400);
    expect(noAttestation.body.error).toMatch(/ni personne, ni plaque/);

    const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } }).gif().toBuffer();
    const wrongType = await api()
      .post(`/api/reservations/${b.id}/no-show`)
      .set(auth(b.owner.token))
      .field('note', 'Place vide')
      .field('attestation', 'true')
      .attach('photo', gif, { filename: 'p.gif', contentType: 'image/gif' });
    expect(wrongType.status).toBe(400);
    // Un texte déguisé en JPEG est refusé au décodage (format lu dans les pixels).
    const fake = await api()
      .post(`/api/reservations/${b.id}/no-show`)
      .set(auth(b.owner.token))
      .field('note', 'Place vide')
      .field('attestation', 'true')
      .attach('photo', Buffer.from('<script>alert(1)</script>'), { filename: 'p.jpg', contentType: 'image/jpeg' });
    expect(fake.status).toBe(400);

    const still = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(still).toMatchObject({ status: 'confirmed', noShowPhotoKey: null });
  });

  it('refuse une photo de plus de 5 Mo', async () => {
    const b = await lateBooking(12);
    const big = Buffer.alloc(5 * 1024 * 1024 + 1, 0xff);
    const res = await api()
      .post(`/api/reservations/${b.id}/no-show`)
      .set(auth(b.owner.token))
      .field('note', 'Place vide')
      .field('attestation', 'true')
      .attach('photo', big, { filename: 'p.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/5 Mo/);
  });

  it('est purgée 30 jours après le constat, ou 30 jours après la clôture d’un litige', async () => {
    const a = await lateBooking(12);
    const b = await lateBooking(12);
    expect((await noShowWithPhoto(a.owner.token, a.id)).status).toBe(200);
    expect((await noShowWithPhoto(b.owner.token, b.id)).status).toBe(200);
    const keyA = (await prisma.reservation.findUniqueOrThrow({ where: { id: a.id } })).noShowPhotoKey!;
    const keyB = (await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } })).noShowPhotoKey!;
    // Litige ouvert sur b : sa photo est retenue.
    const dispute = await prisma.dispute.create({ data: { reservationId: b.id, cyclistId: b.cyclist.userId, reason: 'Je suis venu' } });

    const before = new Date(Date.now() + (EVIDENCE_RETENTION_DAYS - 1) * DAY);
    await purgeNoShowPhotos(before);
    expect(fs.existsSync(storedPath(keyA))).toBe(true);

    const after = new Date(Date.now() + (EVIDENCE_RETENTION_DAYS + 1) * DAY);
    await purgeNoShowPhotos(after);
    expect(fs.existsSync(storedPath(keyA))).toBe(false);
    const rowA = await prisma.reservation.findUniqueOrThrow({ where: { id: a.id } });
    expect(rowA.noShowPhotoKey).toBeNull();
    expect(rowA.noShowPhotoAt).toBeInstanceOf(Date); // la trace du constat reste
    expect((await api().get(`/api/reservations/${a.id}/no-show-photo`).set(auth(a.owner.token))).status).toBe(404);
    expect(fs.existsSync(storedPath(keyB))).toBe(true);

    // Litige clos : 30 jours à compter de la clôture.
    const closedAt = new Date(Date.now() + 40 * DAY);
    await prisma.dispute.update({ where: { id: dispute.id }, data: { status: 'rejected', resolvedAt: closedAt } });
    await purgeNoShowPhotos(new Date(closedAt.getTime() + (EVIDENCE_RETENTION_DAYS - 1) * DAY));
    expect(fs.existsSync(storedPath(keyB))).toBe(true);
    await purgeNoShowPhotos(new Date(closedAt.getTime() + (EVIDENCE_RETENTION_DAYS + 1) * DAY));
    expect(fs.existsSync(storedPath(keyB))).toBe(false);
  });

  it("n'expose pas la clé dans l'export RGPD et supprime la photo à l'effacement du cycliste", async () => {
    const b = await lateBooking(12);
    expect((await noShowWithPhoto(b.owner.token, b.id)).status).toBe(200);
    const key = (await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } })).noShowPhotoKey!;

    const exported = await api().get('/api/profiles/me/export').set(auth(b.cyclist.token));
    expect(exported.status).toBe(200);
    expect(JSON.stringify(exported.body)).not.toContain(key);
    expect(exported.body.reservations.find((r: { id: string }) => r.id === b.id)).toMatchObject({ noShowPhoto: true });

    await anonymizeUser(b.cyclist.userId);
    expect(fs.existsSync(storedPath(key))).toBe(false);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } })).noShowPhotoKey).toBeNull();
  });
});
