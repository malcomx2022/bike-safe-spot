import { describe, it, expect } from 'vitest';
import { describeStatus, knownStatuses, statusClass, statusLabel } from './status';
import { RESERVATION_STATUS_LABELS, PAYMENT_STATUS_LABELS } from './reservationStatus';
import { commissionStatus } from './commissionStatus';
import { CONCIERGE_STATE_LABELS } from './conciergeStatus';

// Statuts effectivement écrits par le serveur. Les listes viennent des routes
// Express : un statut manquant s'afficherait en anglais technique à l'écran.
const SERVEUR = {
  reservation: ['pending', 'confirmed', 'in_progress', 'completed', 'cancelled'],
  payment: ['pending', 'paid', 'failed', 'refunded', 'partially_refunded'],
  concierge: ['online', 'pending', 'rejected', 'disabled'],
  commission: ['pending', 'paid', 'refunded', 'cancelled'],
  dispute: ['open', 'resolved', 'rejected'],
  payout: ['pending', 'processing', 'paid', 'failed', 'cancelled'],
} as const;

describe('status', () => {
  it('couvre tous les statuts que le serveur peut écrire, dans chaque domaine', () => {
    for (const [domain, statuses] of Object.entries(SERVEUR)) {
      for (const status of statuses) {
        const d = describeStatus(domain as keyof typeof SERVEUR, status);
        expect(d.label, `${domain}/${status}`).not.toBe(status);
        expect(d.icon, `${domain}/${status}`).toBeTruthy();
      }
    }
  });

  it('donne un sens différent au même mot selon le domaine', () => {
    // C'est la raison d'être de la clé à deux niveaux : « pending » n'annonce
    // pas la même chose à un cycliste qu'à un propriétaire.
    expect(statusLabel('reservation', 'pending')).toBe('En attente');
    expect(statusLabel('payment', 'pending')).toBe('Paiement en attente');
    expect(statusLabel('concierge', 'pending')).toBe('En attente de validation');
    expect(statusLabel('payout', 'pending')).toBe('À verser');
  });

  it('retombe sur la valeur brute et un ton neutre pour un statut inconnu', () => {
    // Un statut que le serveur introduirait ne doit ni faire planter l'écran ni
    // être présenté avec un sens inventé.
    const d = describeStatus('reservation', 'quelque_chose_de_neuf');
    expect(d.label).toBe('quelque_chose_de_neuf');
    expect(d.tone).toBe('neutre');
    expect(statusClass('reservation', 'quelque_chose_de_neuf')).toContain('bg-muted');
  });

  it('n’utilise que les quatre teintes de la DA, jamais la palette Tailwind', () => {
    // La régression que ce fichier corrige : les pastilles étaient en
    // `yellow-500` / `yellow-700`, que la DA interdit explicitement.
    for (const [domain, statuses] of Object.entries(SERVEUR)) {
      for (const status of statuses) {
        const classes = statusClass(domain as keyof typeof SERVEUR, status);
        expect(classes, `${domain}/${status}`).not.toMatch(
          /\b(?:yellow|red|green|blue|orange|amber|slate|gray|zinc)-\d{3}\b/,
        );
      }
    }
  });

  it('associe un échec au ton alerte et un acquis au ton succès', () => {
    expect(describeStatus('payment', 'failed').tone).toBe('alerte');
    expect(describeStatus('dispute', 'open').tone).toBe('alerte');
    expect(describeStatus('reservation', 'confirmed').tone).toBe('succes');
    expect(describeStatus('payout', 'paid').tone).toBe('succes');
  });
});

describe('adaptateurs de compatibilité', () => {
  // Les trois modules historiques délèguent désormais à `status.ts`. Les écrans
  // qui les importent encore doivent voir exactement les mêmes libellés.
  it('reservationStatus expose les mêmes libellés que la source unique', () => {
    for (const status of knownStatuses('reservation')) {
      expect(RESERVATION_STATUS_LABELS[status]).toBe(statusLabel('reservation', status));
    }
    for (const status of knownStatuses('payment')) {
      expect(PAYMENT_STATUS_LABELS[status]).toBe(statusLabel('payment', status));
    }
  });

  it('conciergeStatus expose les mêmes libellés que la source unique', () => {
    for (const status of knownStatuses('concierge')) {
      expect(CONCIERGE_STATE_LABELS[status as keyof typeof CONCIERGE_STATE_LABELS]).toBe(
        statusLabel('concierge', status),
      );
    }
  });

  it('commissionStatus conserve les variantes de badge attendues par les écrans admin', () => {
    expect(commissionStatus('pending')).toEqual({ label: 'En attente', variant: 'outline' });
    expect(commissionStatus('paid')).toEqual({ label: 'Payée', variant: 'default' });
    expect(commissionStatus('refunded')).toEqual({ label: 'Remboursée', variant: 'destructive' });
    expect(commissionStatus('cancelled')).toEqual({ label: 'Annulée', variant: 'secondary' });
    expect(commissionStatus('inconnu')).toEqual({ label: 'inconnu', variant: 'secondary' });
  });
});
