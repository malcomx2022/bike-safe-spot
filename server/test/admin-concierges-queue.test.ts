import { describe, it, expect } from 'vitest';
import { api, signup, auth, ADMIN_CODE } from './helpers.js';
import { sentEmails } from '../src/email.js';

const createConcierge = async (token: string, over: Record<string, unknown> = {}) => {
  const res = await api()
    .post('/api/concierges')
    .set(auth(token))
    .send({
      name: 'Abri du Marché',
      address: '4 rue des Halles',
      city: 'Lyon',
      postal_code: '69001',
      hourly_rate: 2,
      daily_rate: 15,
      capacity: 6,
      ...over,
    });
  expect(res.status).toBe(201);
  return res.body;
};

const queue = async (token: string, qs: Record<string, string | number> = {}) => {
  const res = await api().get('/api/concierges/admin').query(qs).set(auth(token));
  expect(res.status).toBe(200);
  return res.body;
};

describe('admin concierge queue', () => {
  it('renvoie le propriétaire de chaque fiche', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const c = await createConcierge(owner.token, { name: `Prop-${Date.now()}` });

    const body = await queue(admin.token, { q: c.name });
    const found = body.concierges.find((x: { id: string }) => x.id === c.id);
    // La page lisait `profiles.full_name` alors qu'aucune route ne l'émettait :
    // elle plantait entièrement sur la première fiche affichée.
    expect(found.profiles).toBeTruthy();
    expect(found.profiles.email).toBe(owner.email);
    expect(found.profiles.full_name).toBe('Test User');
  });

  it('filtre par statut et par recherche, et pagine', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const tag = `Q${Date.now()}`;
    const a = await createConcierge(owner.token, { name: `${tag} Alpha`, city: 'Nantes' });
    await createConcierge(owner.token, { name: `${tag} Beta`, city: 'Nantes' });
    await api().post(`/api/concierges/${a.id}/approve`).set(auth(admin.token));

    const search = await queue(admin.token, { q: tag });
    expect(search.total).toBe(2);

    const pending = await queue(admin.token, { q: tag, status: 'pending' });
    expect(pending.total).toBe(1);
    expect(pending.concierges[0].name).toBe(`${tag} Beta`);

    // La route chargeait toute la table sans borne ; le front n'utilisait aucun
    // de ses filtres.
    const firstPage = await queue(admin.token, { q: tag, limit: 1, offset: 0 });
    const secondPage = await queue(admin.token, { q: tag, limit: 1, offset: 1 });
    expect(firstPage.concierges).toHaveLength(1);
    expect(secondPage.concierges[0].id).not.toBe(firstPage.concierges[0].id);
  });

  it('compte les fiches par statut indépendamment du filtre affiché', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    await createConcierge(owner.token, { name: `Cnt-${Date.now()}` });

    const all = await queue(admin.token, { limit: 1 });
    const filtered = await queue(admin.token, { status: 'approved', limit: 1 });
    // Les compteurs servent d'onglets : ils doivent rester stables quand on en
    // sélectionne un, sinon l'onglet actif se vide lui-même.
    expect(filtered.counts).toEqual(all.counts);
    expect(all.counts.pending).toBeGreaterThan(0);
  });

  it('trie la file par ancienneté', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const tag = `Ord${Date.now()}`;
    const first = await createConcierge(owner.token, { name: `${tag} un` });
    await createConcierge(owner.token, { name: `${tag} deux` });

    const body = await queue(admin.token, { q: tag });
    // Une file de modération se traite dans l'ordre d'arrivée.
    expect(body.concierges[0].id).toBe(first.id);
  });

  it('refuse la file aux non-admins', async () => {
    const owner = await signup('owner');
    const res = await api().get('/api/concierges/admin').set(auth(owner.token));
    expect(res.status).toBe(403);
  });
});

describe('concierge moderation decisions', () => {
  it('exige un motif de refus', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const c = await createConcierge(owner.token);

    // Un refus sans motif ne laissait au propriétaire rien à corriger, et le
    // journal d'audit consignait `reason: null`.
    const empty = await api().post(`/api/concierges/${c.id}/reject`).set(auth(admin.token)).send({});
    const short = await api()
      .post(`/api/concierges/${c.id}/reject`)
      .set(auth(admin.token))
      .send({ reason: 'RAS' });
    expect(empty.status).toBe(400);
    expect(short.status).toBe(400);

    const ok = await api()
      .post(`/api/concierges/${c.id}/reject`)
      .set(auth(admin.token))
      .send({ reason: 'Adresse sans numéro de rue, accès impossible à localiser.' });
    expect(ok.status).toBe(200);
    expect(ok.body.rejection_reason).toContain('numéro de rue');
  });

  it('prévient le propriétaire par email, motif compris', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const approved = await createConcierge(owner.token, { name: 'Abri Approuvé' });
    const rejected = await createConcierge(owner.token, { name: 'Abri Refusé' });

    const before = sentEmails.length;
    await api().post(`/api/concierges/${approved.id}/approve`).set(auth(admin.token));
    await api()
      .post(`/api/concierges/${rejected.id}/reject`)
      .set(auth(admin.token))
      .send({ reason: 'Photos illisibles, merci de les reprendre en journée.' });

    const mails = sentEmails.slice(before).filter((m) => m.to === owner.email);
    // L'écran d'administration annonçait « Le propriétaire sera notifié de la
    // décision » alors qu'aucun email ne partait.
    expect(mails).toHaveLength(2);
    expect(mails[0].subject).toContain('approuvée');
    expect(mails[1].subject).toContain('refusée');
    expect(mails[1].html).toContain('Photos illisibles');
  });

  it("respecte l'opt-out du propriétaire", async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const c = await createConcierge(owner.token);
    await api()
      .patch('/api/profiles/me/notifications')
      .set(auth(owner.token))
      .send({ concierge_decision: false });

    const before = sentEmails.length;
    await api().post(`/api/concierges/${c.id}/approve`).set(auth(admin.token));
    expect(sentEmails.slice(before).filter((m) => m.to === owner.email)).toHaveLength(0);
  });

  it('échappe le motif dans l’email', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const c = await createConcierge(owner.token);

    const before = sentEmails.length;
    await api()
      .post(`/api/concierges/${c.id}/reject`)
      .set(auth(admin.token))
      .send({ reason: 'Adresse <script>alert(1)</script> invalide' });

    const mail = sentEmails.slice(before).find((m) => m.to === owner.email);
    // Invariant du dépôt : toute donnée utilisateur interpolée dans un email
    // passe par escapeHtml.
    expect(mail!.html).not.toContain('<script>');
    expect(mail!.html).toContain('&lt;script&gt;');
  });
});
