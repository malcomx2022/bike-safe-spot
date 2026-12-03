import { describe, it, expect } from 'vitest';
import { canMarkNoShow, canOwnerCancel, noShowAvailableAt, noShowPendingUntil } from './hostDecisions';

const START = new Date('2030-06-14T09:00:00Z');
const r = (over: Record<string, unknown> = {}, hours = 2) => ({
  status: 'confirmed',
  payment_status: 'paid',
  start_date: START.toISOString(),
  end_date: new Date(START.getTime() + hours * 3_600_000).toISOString(),
  pass_id: null,
  ...over,
});
const after = (hours: number) => new Date(START.getTime() + hours * 3_600_000);

describe('hostDecisions', () => {
  it("laisse l'hôte annuler avant le dépôt seulement", () => {
    expect(canOwnerCancel(r({ status: 'pending', payment_status: 'pending' }))).toBe(true);
    expect(canOwnerCancel(r())).toBe(true);
    expect(canOwnerCancel(r({ status: 'in_progress' }))).toBe(false);
    expect(canOwnerCancel(r({ status: 'completed' }))).toBe(false);
    expect(canOwnerCancel(r({ payment_status: 'refunded' }))).toBe(false);
  });

  it('applique 2 h de grâce jusqu\'à 24 h réservées, 24 h au-delà', () => {
    expect(noShowAvailableAt(r({}, 24))).toEqual(after(2));
    expect(noShowAvailableAt(r({}, 25))).toEqual(after(24));
  });

  it('ne permet la non-présentation qu\'après la grâce, payée, non déposée, hors pass', () => {
    expect(canMarkNoShow(r(), after(1.9))).toBe(false);
    expect(canMarkNoShow(r(), after(2))).toBe(true);
    expect(canMarkNoShow(r({ payment_status: 'partially_refunded' }), after(3))).toBe(true);
    expect(canMarkNoShow(r({ payment_status: 'pending', status: 'pending' }), after(3))).toBe(false);
    expect(canMarkNoShow(r({ status: 'in_progress' }), after(3))).toBe(false);
    expect(canMarkNoShow(r({ pass_id: 'p1' }), after(3))).toBe(false);
  });

  it('n\'annonce le délai de grâce qu\'entre le début et sa fin', () => {
    expect(noShowPendingUntil(r(), after(-1))).toBeNull();
    expect(noShowPendingUntil(r(), after(1))).toEqual(after(2));
    expect(noShowPendingUntil(r(), after(2))).toBeNull();
    expect(noShowPendingUntil(r({ pass_id: 'p1' }), after(1))).toBeNull();
  });
});
