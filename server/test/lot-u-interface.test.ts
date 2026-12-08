import { describe, it, expect } from 'vitest';
import { api, signup, auth, TEST_PASSWORD } from './helpers.js';
import { prisma } from '../src/prisma.js';

// Lot U : l'API répond en français même sur une validation sans message explicite, et un
// mauvais mot de passe à la suppression du compte répond 400 (un 401 était pris par le client
// pour un jeton expiré et la requête rejouée : deux échecs comptés pour une faute de frappe).
describe('lot U — réponses de l’API', () => {
  it('message de validation par défaut en français', async () => {
    const cyclist = await signup('cyclist');
    const res = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: 'pas-un-uuid', start_date: new Date().toISOString(), end_date: new Date().toISOString() });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('UUID invalide');
  });

  it('supprimer son compte avec un mauvais mot de passe : 400, un seul échec compté', async () => {
    const acc = await signup('cyclist');
    const res = await api().delete('/api/profiles/me').set(auth(acc.token)).send({ password: 'Mauvais123' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Mot de passe incorrect');
    const user = await prisma.user.findUniqueOrThrow({ where: { id: acc.userId } });
    expect(user.failedLoginAttempts).toBe(1);
    expect(user.deletedAt).toBeNull();
    expect((await api().delete('/api/profiles/me').set(auth(acc.token)).send({ password: TEST_PASSWORD })).status).toBe(204);
  });

  it('suppression avec un jeton invalide : toujours 401 (le client peut renouveler)', async () => {
    const res = await api().delete('/api/profiles/me').set(auth('jeton-faux')).send({ password: 'x' });
    expect(res.status).toBe(401);
  });
});
