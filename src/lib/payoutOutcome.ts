/** Libellés des statuts d'un lot (en minuscules, dans une phrase). */
const PAYOUT_STATUS_LABELS: Record<string, string> = {
  pending: 'en attente',
  processing: 'en cours',
  paid: 'versé',
  failed: 'échec',
  cancelled: 'annulé',
};

export type Outcome = { title: string; description: string; variant?: 'destructive' };

/**
 * Lot AI (F1) : un traitement de lot répond 200 même quand le virement échoue (`failed`) ou
 * n'est pas encore tranché (`processing`) — le message le dit, au lieu d'un « versé » trompeur.
 */
export function payoutOutcome(done: string) {
  return (p: { reference: string; status: string; failure_reason?: string | null }): Outcome => {
    if (p.status === 'paid') return { title: 'Succès', description: `Reversement ${p.reference} ${done}.` };
    if (p.status === 'failed') {
      return {
        title: 'Virement en échec',
        description: `Reversement ${p.reference} non versé${p.failure_reason ? ` : ${p.failure_reason}` : '.'}`,
        variant: 'destructive',
      };
    }
    if (p.status === 'processing') {
      return {
        title: 'Virement en cours',
        description: `Reversement ${p.reference} : le résultat du virement n'est pas encore connu, il sera vérifié automatiquement.`,
      };
    }
    return { title: 'Reversement non versé', description: `Reversement ${p.reference} : ${PAYOUT_STATUS_LABELS[p.status] ?? p.status}.` };
  };
}

