import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';

/** Crée une réservation confirmée sur la fenêtre demandée. */
async function booking(conciergeId: string, cyclistToken: string, dayOffset: number) {
  const res = await api()
    .post('/api/reservations')
    .set(auth(cyclistToken))
    .send({ concierge_id: conciergeId, ...window(dayOffset) });
  expect(res.status).toBe(201);
  return res.body;
}

const list = async (token: string, query: Record<string, string | number>) => {
  const res = await api().get('/api/reservations').query(query).set(auth(token));
  expect(res.status).toBe(200);
  return res.body;
};

describe('GET /reservations — fenêtre de temps', () => {
  it('ne renvoie que les séjours qui chevauchent [from, to)', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    // window() ancre au 1er janvier 2030 : J+40 est en février, J+70 en mars.
    await booking(concierge.id, cyclist.token, 40);
    await booking(concierge.id, cyclist.token, 70);

    // La route n'acceptait aucune borne : l'agenda propriétaire téléchargeait
    // tout l'historique du compte pour n'en afficher qu'un mois.
    const february = await list(owner.token, {
      scope: 'owner',
      concierge_id: concierge.id,
      from: new Date(Date.UTC(2030, 1, 1)).toISOString(),
      to: new Date(Date.UTC(2030, 2, 1)).toISOString(),
    });
    const all = await list(owner.token, { scope: 'owner', concierge_id: concierge.id });

    expect(february).toHaveLength(1);
    expect(all).toHaveLength(2);
  });

  it('garde un séjour à cheval sur la borne', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const start = new Date(Date.UTC(2030, 3, 30, 20, 0, 0));
    const end = new Date(Date.UTC(2030, 4, 1, 10, 0, 0));
    const created = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, start_date: start.toISOString(), end_date: end.toISOString() });
    expect(created.status).toBe(201);

    // Un filtre sur la seule date de début ferait disparaître ce séjour du mois
    // de mai, alors qu'il occupe encore la place le 1er.
    const may = await list(owner.token, {
      scope: 'owner',
      concierge_id: concierge.id,
      from: new Date(Date.UTC(2030, 4, 1)).toISOString(),
      to: new Date(Date.UTC(2030, 5, 1)).toISOString(),
    });
    expect(may.map((r: { id: string }) => r.id)).toContain(created.body.id);
  });

  it('refuse une borne illisible plutôt que de l’ignorer', async () => {
    const { concierge, owner } = await createApprovedConcierge(2);
    const res = await api()
      .get('/api/reservations')
      .query({ scope: 'owner', concierge_id: concierge.id, from: 'la semaine prochaine' })
      .set(auth(owner.token));
    expect(res.status).toBe(400);
  });

  it('plafonne la liste et respecte une limite plus petite', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    for (const offset of [80, 81, 82]) await booking(concierge.id, cyclist.token, offset);

    const capped = await list(owner.token, { scope: 'owner', concierge_id: concierge.id, limit: 2 });
    expect(capped).toHaveLength(2);
  });

  it('n’élargit jamais le périmètre : un cycliste ne voit que les siennes', async () => {
    const { concierge } = await createApprovedConcierge(5);
    const mine = await signup('cyclist');
    const other = await signup('cyclist');
    await booking(concierge.id, other.token, 90);

    // `scope=owner` reste refusé à un cycliste, bornes ou pas.
    const denied = await api()
      .get('/api/reservations')
      .query({ scope: 'owner', concierge_id: concierge.id, from: new Date(Date.UTC(2030, 0, 1)).toISOString() })
      .set(auth(mine.token));
    expect(denied.status).toBe(403);

    // Et le filtre par conciergerie n'ouvre pas les réservations d'autrui.
    const own = await list(mine.token, { scope: 'mine', concierge_id: concierge.id });
    expect(own).toHaveLength(0);
  });

  it('omet l’objet conciergerie quand l’appelant l’impose déjà', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await booking(concierge.id, cyclist.token, 100);

    const scoped = await list(owner.token, { scope: 'owner', concierge_id: concierge.id });
    const broad = await list(owner.token, { scope: 'owner' });

    // Le même objet de conciergerie était répété sur chaque ligne d'une liste
    // déjà restreinte à cette conciergerie.
    expect(scoped[0].concierge_services).toBeUndefined();
    expect(scoped[0].profiles).toBeDefined();
    expect(broad[0].concierge_services).toBeDefined();
  });
});
