import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { formatMoney } from '@/lib/money';
import type { PassDTO } from '@/lib/apiTypes';

/**
 * Lot AM (D4) — rétractation des pass en abonnement. Copie de `server/src/passWithdrawalRules.ts`
 * (comparée par `lotAMSync.test.ts`) : l'écran dit à l'avance ce que le serveur fera ; le montant
 * affiché après coup est toujours celui que le serveur renvoie.
 */
export const WITHDRAWAL_DAYS = 14;
const DAY_MS = 86_400_000;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Même calcul que le serveur : jours entamés de la période, au prorata du prix payé. */
export function withdrawalSplit(p: {
  total: number;
  acquired: number;
  periodStart: Date;
  periodEnd: Date;
  at: Date;
  owesElapsed: boolean;
}): { owed: number; refund: number } {
  const elapsedMs = p.at.getTime() - p.periodStart.getTime();
  const totalDays = Math.max(1, Math.round((p.periodEnd.getTime() - p.periodStart.getTime()) / DAY_MS));
  const days = elapsedMs <= 0 ? 0 : Math.min(totalDays, Math.ceil(elapsedMs / DAY_MS));
  const owed = p.owesElapsed ? round2(Math.min(p.acquired, (p.total * days) / totalDays)) : 0;
  return { owed, refund: round2(Math.max(0, p.acquired - owed)) };
}

/** Case de la souscription (L221-25) : le serveur exige qu'elle soit cochée. */
export const IMMEDIATE_START_LABEL =
  'Je demande que mon pass commence dès le paiement, avant la fin du délai de rétractation de 14 jours. Si je me rétracte, je paierai la part de la période déjà écoulée.';

/** Rappel du droit de rétractation sous la case (L221-5). */
export const WITHDRAWAL_RIGHT_NOTICE =
  'Vous disposez de 14 jours après la souscription pour vous rétracter, sans motif, depuis « Mes pass » : la part non écoulée vous est remboursée.';

/** Exclusion énoncée avant la réservation d'un stationnement daté (L221-28 12°). */
export const DATED_PARKING_NO_WITHDRAWAL =
  'Une réservation à date déterminée n’ouvre pas de droit de rétractation (article L221-28 12° du Code de la consommation) : la politique d’annulation ci-dessus s’applique.';

const day = (iso: string) => format(new Date(iso), 'd MMMM yyyy', { locale: fr });

/** Intitulé du bouton (directive 2023/2673 : la fonction est nommée sans ambiguïté). */
export function withdrawButtonLabel(p: Pick<PassDTO, 'withdrawal'>): string | null {
  const w = p.withdrawal;
  if (!w?.available) return null;
  if (w.withdrawn_at) return w.available === 'withdrawal' ? 'Terminer ma rétractation' : 'Terminer ma résiliation';
  return w.available === 'withdrawal' ? 'Se rétracter du contrat ici' : 'Résilier sans attendre';
}

/** Ce que la confirmation annonce, selon la situation. */
export function withdrawNotice(p: Pick<PassDTO, 'status' | 'withdrawal'>): string {
  const w = p.withdrawal;
  if (!w) return '';
  if (p.status === 'pending') return 'La demande est annulée tout de suite, sans prélèvement.';
  if (w.available === 'termination') {
    return 'Votre pass annuel a été reconduit sans que le rappel de reconduction vous parvienne : vous pouvez y mettre fin à tout moment. Il s’arrête tout de suite et la part non écoulée de la période vous est remboursée.';
  }
  const deadline = w.ends_at ? ` (jusqu’au ${day(w.ends_at)})` : '';
  return w.immediate_start
    ? `Vous êtes dans le délai de rétractation de 14 jours${deadline}. Le pass s’arrête tout de suite ; la période payée vous est remboursée, moins la part déjà écoulée (jours entamés), que vous aviez demandé de commencer avant la fin du délai.`
    : `Vous êtes dans le délai de rétractation de 14 jours${deadline}. Le pass s’arrête tout de suite et la période payée vous est remboursée en entier.`;
}

/** Message après coup : montants renvoyés par le serveur, jamais recalculés. */
export function withdrawnNotice(r: { kind: 'withdrawal' | 'termination'; refunded: number; retained: number }): string {
  const what = r.kind === 'withdrawal' ? 'Rétractation enregistrée.' : 'Résiliation enregistrée.';
  if (r.refunded <= 0 && r.retained <= 0) return `${what} Aucun prélèvement ne sera effectué.`;
  const kept = r.retained > 0 ? ` ${formatMoney(r.retained)} sont conservés pour la période écoulée.` : '';
  return `${what} ${formatMoney(r.refunded)} vous sont remboursés sur votre moyen de paiement.${kept} Un accusé de réception vous est envoyé par email.`;
}
