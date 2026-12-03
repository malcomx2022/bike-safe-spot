import { describe, it, expect } from 'vitest';
import { overstayEstimate } from './overstay';

const end = new Date('2026-06-01T12:00:00Z');
const short = { start_date: '2026-06-01T10:00:00Z', end_date: end.toISOString(), pass_id: null };
const long = { ...short, start_date: '2026-05-29T12:00:00Z' };
const rates = { hourly: 2, daily: 15 };
const at = (minutes: number) => new Date(end.getTime() + minutes * 60_000);

describe('overstayEstimate (même barème que le serveur)', () => {
  it('rien avant la fin', () => {
    expect(overstayEstimate(short, rates, at(-1))).toBeNull();
  });

  it('retard sans frais pendant les 15 minutes de tolérance', () => {
    expect(overstayEstimate(short, rates, at(15))).toEqual({ minutes: 15, hours: 0, amount: 0, capped: false });
  });

  it('chaque heure entamée depuis l’heure de fin', () => {
    expect(overstayEstimate(short, rates, at(16))).toMatchObject({ hours: 1, amount: 2 });
    expect(overstayEstimate(short, rates, at(150))).toMatchObject({ hours: 3, amount: 6, capped: false });
  });

  it('plafonné à un jour, sept pour un long séjour', () => {
    expect(overstayEstimate(short, rates, at(40 * 60))).toMatchObject({ amount: 15, capped: true });
    expect(overstayEstimate(long, rates, at(40 * 60))).toMatchObject({ amount: 80, capped: false });
    expect(overstayEstimate(long, rates, at(500 * 60))).toMatchObject({ amount: 105, capped: true });
  });

  it('jamais de frais sur une période de pass', () => {
    expect(overstayEstimate({ ...short, pass_id: 'p1' }, rates, at(300))).toMatchObject({ hours: 0, amount: 0 });
  });
});
