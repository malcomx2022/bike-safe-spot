import { describe, it, expect } from 'vitest';
import { api, signup, auth } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { TERMS_VERSION } from '../src/routes/auth.js';
import { acceptedSanctions, compareTermsVersions, SANCTIONS_TERMS_VERSION } from '../src/terms.js';

describe('versions des CGU (DECISIONS_JURIDIQUES § 7.0)', () => {
  it('compare la date puis la révision numérique', () => {
    expect(compareTermsVersions('2026-12-04.10', '2026-12-04.9')).toBeGreaterThan(0);
    expect(compareTermsVersions('2026-12-03.3', '2026-12-04.1')).toBeLessThan(0);
    expect(compareTermsVersions('2026-12-04.1', '2026-12-04.1')).toBe(0);
  });

  it('les sanctions ne visent que qui a accepté la version qui les prévoit', () => {
    expect(acceptedSanctions(null)).toBe(false);
    expect(acceptedSanctions('2026-12-03.3')).toBe(false);
    expect(acceptedSanctions(SANCTIONS_TERMS_VERSION)).toBe(true);
    expect(acceptedSanctions(TERMS_VERSION)).toBe(true);
  });
});

describe('POST /auth/accept-terms', () => {
  it('signale une version à accepter puis l’enregistre et la trace', async () => {
    const u = await signup('cyclist');
    await prisma.user.update({ where: { id: u.userId }, data: { termsVersion: '2026-12-03.3' } });

    const me = await api().get('/api/auth/me').set(auth(u.token));
    expect(me.body.user.terms_current).toBe(false);
    expect(me.body.user.terms_required_version).toBe(TERMS_VERSION);

    const res = await api().post('/api/auth/accept-terms').set(auth(u.token)).send({ version: TERMS_VERSION });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ terms_version: TERMS_VERSION, terms_current: true });

    const after = await api().get('/api/auth/me').set(auth(u.token));
    expect(after.body.user.terms_current).toBe(true);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'terms.accept', actorId: u.userId } });
    expect(audit).not.toBeNull();
  });

  it('refuse une version qui n’est plus en vigueur (409) sans rien écrire', async () => {
    const u = await signup('cyclist');
    await prisma.user.update({ where: { id: u.userId }, data: { termsVersion: '2026-12-03.3' } });
    const res = await api().post('/api/auth/accept-terms').set(auth(u.token)).send({ version: '2026-12-03.3' });
    expect(res.status).toBe(409);
    const user = await prisma.user.findUnique({ where: { id: u.userId } });
    expect(user?.termsVersion).toBe('2026-12-03.3');
  });

  it('exige d’être connecté', async () => {
    const res = await api().post('/api/auth/accept-terms').send({ version: TERMS_VERSION });
    expect(res.status).toBe(401);
  });
});
