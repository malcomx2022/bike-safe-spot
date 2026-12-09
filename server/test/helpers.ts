import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

type Role = 'cyclist' | 'owner' | 'admin';

export const api = () => request(app);
export const uniqueEmail = (prefix = 'u') => `${prefix}_${randomUUID()}@test.com`;
export const ADMIN_CODE = process.env.ADMIN_SIGNUP_CODE || 'SECRET-ADMIN-CODE';
// Satisfies the password policy (>=8 chars, upper + lower + digit).
export const TEST_PASSWORD = 'Pass1234';
export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/**
 * Extracts the `bsc_refresh=...` cookie from a response so a test can replay a
 * specific session. The refresh token is never in the JSON body (anti-XSS), so
 * cookie-based tests are the only way to exercise rotation/reuse.
 */
export function refreshCookie(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw.map(String) : raw ? [String(raw)] : [];
  const cookie = list.find((c) => c.startsWith('bsc_refresh='));
  if (!cookie) throw new Error('bsc_refresh cookie missing from response');
  return cookie.split(';')[0];
}

export interface Account {
  email: string;
  token: string;
  userId: string;
}

export async function signup(role: Role, extra: Record<string, unknown> = {}): Promise<Account> {
  const email = uniqueEmail(role);
  const res = await api()
    .post('/api/auth/signup')
    .send({ email, password: TEST_PASSWORD, fullName: 'Test User', role, acceptTerms: true, ...extra });
  return { email, token: res.body.accessToken, userId: res.body.user?.id };
}

export async function createApprovedConcierge(capacity = 1) {
  const owner = await signup('owner');
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const created = await api()
    .post('/api/concierges')
    .set(auth(owner.token))
    .send({
      name: `C-${randomUUID().slice(0, 8)}`,
      address: '12 rue Test',
      city: 'Lyon',
      postal_code: '69001',
      hourly_rate: 2,
      daily_rate: 15,
      capacity,
    });
  await api().post(`/api/concierges/${created.body.id}/approve`).set(auth(admin.token));
  return { concierge: created.body, owner, admin };
}

/** A future [start, end) window, offset by `dayOffset` days, `hours` long. */
export function window(dayOffset: number, startHour = 10, hours = 2) {
  const start = new Date(Date.UTC(2030, 0, 1 + dayOffset, startHour, 0, 0));
  const end = new Date(start.getTime() + hours * 3600_000);
  return { start_date: start.toISOString(), end_date: end.toISOString() };
}

/**
 * Pins the platform commission rate for the current file.
 *
 * The rate is global platform state: a file that changes it (see refunds.test.ts,
 * which exercises versioning) silently changes the amounts every later file
 * computes. Any test asserting on commission amounts must therefore pin the rate
 * itself rather than trust the seed — file order is not guaranteed.
 */
export async function pinCommissionRate(rate = 0.15, fixedFee = 0) {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  // Lot AL : une hausse passe par l'API avec 15 jours de préavis aux hôtes. Les tests épinglent
  // donc le taux en base : version en vigueur dès maintenant, versions programmées annulées.
  const now = new Date();
  await prisma.$transaction([
    prisma.commissionSetting.updateMany({
      where: { cancelledAt: null, effectiveFrom: { gt: now } },
      data: { cancelledAt: now, isActive: false },
    }),
    prisma.commissionSetting.updateMany({ where: { isActive: true }, data: { isActive: false } }),
    prisma.commissionSetting.create({
      data: {
        commissionRate: rate,
        fixedFee,
        description: 'Taux épinglé par les tests',
        isActive: true,
        effectiveFrom: now,
      },
    }),
  ]);
  return admin;
}

/**
 * Photo JPEG de constat (Décision 2) portant des métadonnées EXIF identifiantes, pour vérifier
 * que le ré-encodage les retire.
 */
export async function evidencePhoto(): Promise<Buffer> {
  const { default: sharp } = await import('sharp');
  return sharp({ create: { width: 24, height: 16, channels: 3, background: '#7a7a7a' } })
    .jpeg()
    .withExif({ IFD0: { Artist: 'Plaque AB-123-CD', Copyright: 'GPS 45.76 4.83' } })
    .toBuffer();
}

/** Constat de non-présentation avec photo et attestation (barème complet). */
export async function noShowWithPhoto(token: string, id: string, note = 'Place vide, photo jointe') {
  return api()
    .post(`/api/reservations/${id}/no-show`)
    .set(auth(token))
    .field('note', note)
    .field('attestation', 'true')
    .attach('photo', await evidencePhoto(), { filename: 'constat.jpg', contentType: 'image/jpeg' });
}

/**
 * Lot B — fait entrer un compte dans une organisation par le vrai parcours : l'organisation
 * est validée (une organisation `pending` n'invite pas), l'owner / manager invite l'adresse,
 * l'invité·e vérifie son email puis accepte. Renvoie la réponse de l'invitation si elle est
 * refusée, sinon celle de l'acceptation.
 */
export async function inviteAndAccept(inviterToken: string, orgId: string, member: Account, role: string) {
  const { prisma } = await import('../src/prisma.js');
  await prisma.organization.updateMany({ where: { id: orgId, status: 'pending' }, data: { status: 'active' } });
  const invitation = await api()
    .post(`/api/organizations/${orgId}/invitations`)
    .set(auth(inviterToken))
    .send({ email: member.email, role });
  if (invitation.status !== 201) return invitation;
  await prisma.user.update({ where: { id: member.userId }, data: { emailVerifiedAt: new Date() } });
  return api().post(`/api/organizations/invitations/${invitation.body.id}/accept`).set(auth(member.token));
}

/**
 * Lot S — une photo de fiche doit avoir été envoyée par son hôte : inscrit une image (fictive,
 * sans fichier) au nom du compte, comme le fait `/uploads/images`, et renvoie sa référence.
 */
export async function uploadedRef(uploaderId: string): Promise<string> {
  const { prisma } = await import('../src/prisma.js');
  const ref = `/uploads/${randomUUID()}.jpg`;
  await prisma.uploadedImage.create({ data: { ref, uploaderId } });
  return ref;
}

/** Lot S — la 2FA exige une adresse vérifiée : marque l'email d'un compte de test comme vérifié. */
export async function markEmailVerified(email: string): Promise<void> {
  const { prisma } = await import('../src/prisma.js');
  await prisma.user.update({ where: { email: email.toLowerCase() }, data: { emailVerifiedAt: new Date() } });
}

/**
 * Lot AC (M3) : un hôte n'est payé qu'une fois la prestation rendue. Les tests de versement
 * font passer dans le passé (même durée, fin il y a une heure) les créneaux encore à venir des
 * sites de cet hôte, avant de lancer un passage des versements.
 */
export async function endServices(ownerId: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE reservations r
       SET start_date = r.start_date - (r.end_date - (now() - interval '1 hour')),
           end_date = now() - interval '1 hour'
      FROM concierge_services c
     WHERE c.id = r.concierge_id AND c.owner_id = ${ownerId}::uuid AND r.end_date > now()`;
}
