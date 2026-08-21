import { describe, it, expect } from 'vitest';
import { api } from './helpers.js';

describe('GET /auth/config', () => {
  it('expose l’état de l’inscription administrateur, sans authentification', async () => {
    // La page /auth/admin laissait remplir tout un formulaire pour finir sur un
    // 403 quand la fonction est désactivée — ce qui est le cas par défaut en
    // production. Elle a besoin de le savoir avant de s'afficher.
    const res = await api().get('/api/auth/config');
    expect(res.status).toBe(200);
    expect(typeof res.body.admin_signup_enabled).toBe('boolean');
  });

  it('ne divulgue aucun secret', async () => {
    const res = await api().get('/api/auth/config');
    // Le code administrateur est un secret serveur : seul le drapeau sort.
    expect(Object.keys(res.body)).toEqual(['admin_signup_enabled']);
    expect(JSON.stringify(res.body)).not.toContain(process.env.ADMIN_SIGNUP_CODE ?? '@@none@@');
  });
});
