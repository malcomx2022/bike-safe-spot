import { describe, it, expect } from 'vitest';
import { cancelNotice, cancelledNotice } from './passCancel';

// Lot Z (F4) : la résiliation n'annonce que ce que le serveur fait (`cancelPass`).
describe('textes de résiliation d’un pass', () => {
  const ends_at = '2027-01-15T10:00:00.000Z';

  it('demande jamais payée : annulée tout de suite, sans prélèvement', () => {
    expect(cancelNotice({ status: 'pending', ends_at: null })).toContain('tout de suite');
    expect(cancelledNotice({ status: 'cancelled', ends_at: null })).toBe('Aucun prélèvement ne sera effectué.');
  });

  it('pass impayé : ne promet ni annulation immédiate ni absence de prélèvement', () => {
    const before = cancelNotice({ status: 'past_due', ends_at });
    expect(before).not.toContain('tout de suite');
    expect(before).not.toContain('sans prélèvement');
    expect(before).toContain('15 janvier 2027');
    expect(before).toContain('peut encore être prélevée');
    const after = cancelledNotice({ status: 'past_due', ends_at });
    expect(after).not.toContain('Aucun prélèvement');
    expect(after).not.toContain('reste valable');
  });

  it('pass actif : valable jusqu’à la fin de la période payée', () => {
    expect(cancelNotice({ status: 'active', ends_at })).toContain('15 janvier 2027');
    expect(cancelledNotice({ status: 'active', ends_at })).toBe('Il reste valable jusqu’au 15 janvier 2027.');
  });
});
