import { describe, it, expect } from 'vitest';
import * as front from './pricing';
// Le barème du serveur n'a aucune dépendance : on l'importe tel quel pour comparer.
import * as server from '../../server/src/pricing';

const H = 3_600_000;
const start = new Date('2031-03-02T08:00:00.000Z');

// Durées autour de chaque palier (minutes entamées, frontières heure / jour / semaine / mois).
const durationsMs = [
  1, 30 * 60_000, H, H + 1, 5 * H, 23 * H, 23 * H + 1, 24 * H, 24 * H + 1, 47 * H, 3 * 24 * H,
  6 * 24 * H, 6 * 24 * H + 1, 7 * 24 * H, 13 * 24 * H, 29 * 24 * H, 29 * 24 * H + 1, 30 * 24 * H,
  31 * 24 * H, 45 * 24 * H, 61 * 24 * H, 120 * 24 * H,
];

const rateSets: server.Rates[] = [
  { hourly: 2, daily: 10 },
  { hourly: 1.5, daily: 9.99, weekly: 45, monthly: 120 },
  { hourly: 3, daily: 12, weekly: 50 },
  { hourly: 2.25, daily: 8, monthly: 99.9 },
  { hourly: 2, daily: 10, weekly: 0, monthly: 0 },
];

describe('barème de prix : le front affiche ce que le serveur débite', () => {
  it('même montant pour chaque durée et chaque jeu de tarifs', () => {
    for (const rates of rateSets) {
      for (const ms of durationsMs) {
        const end = new Date(start.getTime() + ms);
        expect(front.computeTotal(start, end, rates), `${JSON.stringify(rates)} / ${ms} ms`).toBe(
          server.computeTotal(start, end, rates),
        );
        expect(front.billedHours(start, end)).toBe(server.billedHours(start, end));
      }
    }
  });

  it('même prix de pass mensuel et annuel', () => {
    expect(front.SUBSCRIPTION_MONTHS).toEqual(server.SUBSCRIPTION_MONTHS);
    for (const monthly of [0, 19.9, 25, 33.33]) {
      for (const code of ['monthly', 'yearly'] as const) {
        expect(front.subscriptionPrice(code, monthly)).toBe(server.subscriptionPrice(code, monthly));
      }
    }
  });

  it('applique les paliers attendus', () => {
    const rates = { hourly: 2, daily: 10, weekly: 50, monthly: 150 };
    const at = (ms: number) => front.computeTotal(start, new Date(start.getTime() + ms), rates);
    expect(at(30 * 60_000)).toBe(2); // une heure entamée
    expect(at(23 * H + 1)).toBe(10); // 24 h facturées → 1 jour
    expect(at(5 * H)).toBe(10); // 5 h au tarif horaire
    expect(at(8 * 24 * H)).toBe(100); // 8 jours → 2 semaines
    expect(at(31 * 24 * H)).toBe(300); // 31 jours → 2 mois
    expect(front.subscriptionPrice('yearly', 25)).toBe(250);
  });
});
