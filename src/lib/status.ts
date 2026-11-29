import {
  AlertTriangle,
  Ban,
  Bike,
  CheckCircle2,
  Clock,
  CreditCard,
  EyeOff,
  Loader2,
  RotateCcw,
  ShieldCheck,
  ShieldX,
  Undo2,
  XCircle,
  type LucideIcon,
} from 'lucide-react';

/**
 * Source de vérité UNIQUE des statuts du produit.
 *
 * Réservation, paiement, conciergerie, commission, litige, lot de versement :
 * tout ce qui a un statut se décrit ici, une fois, avec son libellé français,
 * son ton et son icône. Avant ce fichier, six écrans portaient chacun leur
 * propre table — d'où des libellés qui divergeaient (« Remboursée » ici,
 * `refunded` là) et des statuts inconnus affichés en anglais technique.
 *
 * Les modules `reservationStatus`, `commissionStatus` et `conciergeStatus`
 * délèguent désormais ici : ils gardent leur signature pour ne pas casser les
 * écrans qui les importent, mais ne portent plus de correspondance.
 *
 * Usage :
 *   import { StatusPill } from '@/components/shared/StatusPill';
 *   <StatusPill domain="reservation" status={reservation.status} />
 *
 * Ou, sans composant, pour composer soi-même :
 *   const { label, icon: Icon } = describeStatus('payment', 'refunded');
 */

/**
 * Quatre tons, et seulement quatre. Ils portent un sens, pas une couleur :
 * choisir le ton, c'est dire ce que le lecteur doit ressentir, pas quelle
 * teinte afficher. La teinte se règle dans `src/index.css`, en un endroit.
 */
export type StatusTone =
  | 'attente' /* rien à faire pour l'instant, ça avance */
  | 'succes' /* c'est acquis */
  | 'info' /* en cours, ou neutre mais notable */
  | 'alerte' /* échec, refus, annulation, litige */
  | 'neutre'; /* terminé, archivé, sans enjeu */

export interface StatusDescriptor {
  /** Libellé français destiné au lecteur, jamais la valeur technique. */
  label: string;
  tone: StatusTone;
  icon: LucideIcon;
}

/**
 * Les domaines de statut du produit. Un même mot (`pending`, `paid`) ne veut pas
 * dire la même chose selon le domaine : « en attente » de paiement n'est pas
 * « en attente » de validation. D'où la clé à deux niveaux.
 */
export type StatusDomain =
  | 'reservation'
  | 'payment'
  | 'concierge'
  | 'commission'
  | 'dispute'
  | 'payout';

const TABLE: Record<StatusDomain, Record<string, StatusDescriptor>> = {
  // Cycle serveur : pending -> (paiement) confirmed -> (check-in) in_progress
  //                        -> (check-out) completed ; cancelled depuis pending/confirmed.
  reservation: {
    pending: { label: 'En attente', tone: 'attente', icon: Clock },
    confirmed: { label: 'Confirmée', tone: 'succes', icon: CheckCircle2 },
    in_progress: { label: 'En cours', tone: 'info', icon: Bike },
    completed: { label: 'Terminée', tone: 'neutre', icon: CheckCircle2 },
    cancelled: { label: 'Annulée', tone: 'alerte', icon: XCircle },
  },
  payment: {
    pending: { label: 'Paiement en attente', tone: 'attente', icon: Clock },
    paid: { label: 'Payé', tone: 'succes', icon: CreditCard },
    failed: { label: 'Paiement échoué', tone: 'alerte', icon: XCircle },
    refunded: { label: 'Remboursé', tone: 'info', icon: Undo2 },
    // Écrit par la résolution partielle d'un litige (server/src/routes/disputes.ts).
    partially_refunded: { label: 'Partiellement remboursé', tone: 'info', icon: Undo2 },
  },
  // Clés de `conciergeState()` : l'état visible du point de vue du propriétaire,
  // qui combine `approval_status` et `is_active`.
  concierge: {
    online: { label: 'En ligne', tone: 'succes', icon: ShieldCheck },
    pending: { label: 'En attente de validation', tone: 'attente', icon: Clock },
    rejected: { label: 'Refusée', tone: 'alerte', icon: ShieldX },
    disabled: { label: 'Désactivée', tone: 'neutre', icon: EyeOff },
  },
  commission: {
    pending: { label: 'En attente', tone: 'attente', icon: Clock },
    paid: { label: 'Payée', tone: 'succes', icon: CheckCircle2 },
    refunded: { label: 'Remboursée', tone: 'alerte', icon: RotateCcw },
    // Contestation bancaire ouverte (P1-7b) : hors des lots jusqu'à son issue.
    on_hold: { label: 'Gelée (contestation)', tone: 'alerte', icon: AlertTriangle },
    cancelled: { label: 'Annulée', tone: 'neutre', icon: Ban },
  },
  dispute: {
    open: { label: 'Ouvert', tone: 'alerte', icon: AlertTriangle },
    resolved: { label: 'Résolu', tone: 'succes', icon: CheckCircle2 },
    rejected: { label: 'Rejeté', tone: 'neutre', icon: Ban },
  },
  payout: {
    pending: { label: 'À verser', tone: 'attente', icon: Clock },
    processing: { label: 'Virement en cours', tone: 'info', icon: Loader2 },
    paid: { label: 'Versé', tone: 'succes', icon: CheckCircle2 },
    failed: { label: 'Virement échoué', tone: 'alerte', icon: XCircle },
    cancelled: { label: 'Annulé', tone: 'neutre', icon: Ban },
  },
};

/**
 * Repli si le serveur introduit un statut que le client ne connaît pas encore.
 * On montre la valeur brute plutôt que rien : un statut inconnu est un défaut à
 * corriger, pas une case à masquer. Le ton neutre évite de lui prêter un sens.
 */
const UNKNOWN = (status: string): StatusDescriptor => ({
  label: status,
  tone: 'neutre',
  icon: AlertTriangle,
});

export function describeStatus(domain: StatusDomain, status: string): StatusDescriptor {
  return TABLE[domain][status] ?? UNKNOWN(status);
}

export const statusLabel = (domain: StatusDomain, status: string) =>
  describeStatus(domain, status).label;

/**
 * Classes utilitaires d'une pastille. Le fond est la teinte à 10 %, le texte la
 * teinte pleine, la bordure à 20 % : un seul réglage de couleur par ton, et les
 * quatre teintes basculent avec le thème (cf. `src/index.css`).
 */
const TONE_CLASSES: Record<StatusTone, string> = {
  attente: 'bg-statut-attente/10 text-statut-attente border-statut-attente/20',
  succes: 'bg-statut-succes/10 text-statut-succes border-statut-succes/20',
  info: 'bg-statut-info/10 text-statut-info border-statut-info/20',
  alerte: 'bg-statut-alerte/10 text-statut-alerte border-statut-alerte/20',
  neutre: 'bg-muted text-muted-foreground border-border',
};

export const toneClass = (tone: StatusTone) => TONE_CLASSES[tone];

export const statusClass = (domain: StatusDomain, status: string) =>
  toneClass(describeStatus(domain, status).tone);

/** Les statuts connus d'un domaine, dans leur ordre de cycle de vie. */
export const knownStatuses = (domain: StatusDomain) => Object.keys(TABLE[domain]);
