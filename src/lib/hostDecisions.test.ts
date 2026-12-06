import { describe, it, expect } from 'vitest';
import type { PlatformSettingsDTO } from './apiTypes';
import {
  canWaiveOverstay,
  canMarkNoShow,
  canOwnerCancel,
  canTraceContact,
  hostPenaltyEstimate,
  missingContacts,
  noShowAvailableAt,
  noShowPendingUntil,
} from './hostDecisions';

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
  it("ne laisse renoncer qu'à un dépassement encore dû", () => {
    expect(canWaiveOverstay({ status: 'completed', overstay_status: 'pending' })).toBe(true);
    expect(canWaiveOverstay({ status: 'completed', overstay_status: 'paid' })).toBe(false);
    expect(canWaiveOverstay({ status: 'completed', overstay_status: 'waived' })).toBe(false);
    expect(canWaiveOverstay({ status: 'completed', overstay_status: null })).toBe(false);
  });

  it("laisse l'hôte annuler avant le dépôt seulement", () => {
    expect(canOwnerCancel(r({ status: 'pending', payment_status: 'pending' }))).toBe(true);
    expect(canOwnerCancel(r())).toBe(true);
    expect(canOwnerCancel(r({ status: 'in_progress' }))).toBe(false);
    expect(canOwnerCancel(r({ status: 'completed' }))).toBe(false);
    expect(canOwnerCancel(r({ pass_id: 'p1' }))).toBe(false); // période de pass : jamais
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

  it('laisse tracer un contact dès le début du créneau, cinq au plus, et compte ce qui manque', () => {
    expect(canTraceContact(r(), after(-0.5))).toBe(false);
    expect(canTraceContact(r(), after(0))).toBe(true);
    expect(canTraceContact(r({ no_show_contacts: 4 }), after(1))).toBe(true);
    expect(canTraceContact(r({ no_show_contacts: 5 }), after(1))).toBe(false);
    expect(canTraceContact(r({ pass_id: 'p1' }), after(1))).toBe(false);
    expect(canTraceContact(r({ status: 'in_progress' }), after(1))).toBe(false);
    expect(missingContacts({})).toBe(2);
    expect(missingContacts({ no_show_contacts: 1 })).toBe(1);
    expect(missingContacts({ no_show_contacts: 3 })).toBe(0);
  });

  it('n\'annonce le délai de grâce qu\'entre le début et sa fin', () => {
    expect(noShowPendingUntil(r(), after(-1))).toBeNull();
    expect(noShowPendingUntil(r(), after(1))).toEqual(after(2));
    expect(noShowPendingUntil(r(), after(2))).toBeNull();
    expect(noShowPendingUntil(r({ pass_id: 'p1' }), after(1))).toBeNull();
  });

  it("estime la pénalité de l'hôte : taux, minimum, plafond, rien sur une réservation impayée", () => {
    const config = {
      host_cancel_penalty_rate: 0.15,
      host_cancel_penalty_min: 10,
      host_cancel_penalty_max: 50,
    } as PlatformSettingsDTO;
    const paid = (total_amount: number) => ({ payment_status: 'paid', total_amount });
    expect(hostPenaltyEstimate(paid(100), config)).toBe(15);
    expect(hostPenaltyEstimate(paid(4), config)).toBe(10);
    expect(hostPenaltyEstimate(paid(1000), config)).toBe(50);
    expect(hostPenaltyEstimate({ payment_status: 'pending', total_amount: 100 }, config)).toBe(0);
    // Réglages pas encore chargés : on ne sait pas, on n'affiche pas un faux montant.
    expect(hostPenaltyEstimate(paid(100), undefined)).toBeNull();
    // Lot I : après un remboursement partiel, la pénalité porte sur ce qui reste payé.
    expect(
      hostPenaltyEstimate({ payment_status: 'partially_refunded', total_amount: 300, acquired_amount: 100 }, config),
    ).toBe(15);
  });
});
