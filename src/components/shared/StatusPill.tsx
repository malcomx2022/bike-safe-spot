import { cn } from '@/lib/utils';
import { describeStatus, type StatusDomain } from '@/lib/status';

interface StatusPillProps {
  /** Le domaine décide du sens : « en attente » de paiement ≠ « en attente » de validation. */
  domain: StatusDomain;
  /** La valeur brute renvoyée par l'API, en anglais. Jamais un libellé déjà traduit. */
  status: string;
  /** Masque l'icône là où la densité prime (cellule de tableau, liste longue). */
  hideIcon?: boolean;
  className?: string;
}

/**
 * Pastille de statut — l'unique façon d'afficher un statut dans le produit.
 *
 *   <StatusPill domain="reservation" status={reservation.status} />
 *   <StatusPill domain="payment" status={r.payment_status} hideIcon />
 *
 * On lui passe la valeur brute de l'API : la traduction, le ton et l'icône
 * viennent de `src/lib/status.ts`. Un écran qui traduit lui-même son statut est
 * un écran qui divergera.
 *
 * L'information n'est jamais portée par la seule couleur : le libellé est
 * toujours écrit, et l'icône double le ton. C'est ce qui rend la pastille
 * lisible en noir et blanc comme pour un lecteur daltonien.
 */
export function StatusPill({ domain, status, hideIcon = false, className }: StatusPillProps) {
  const { label, tone, icon: Icon } = describeStatus(domain, status);

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
        TONE_CLASSES[tone],
        className,
      )}
    >
      {!hideIcon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      {label}
    </span>
  );
}

/**
 * Les classes sont écrites en toutes lettres et non composées à la volée :
 * Tailwind lit le source pour décider quelles règles générer, et
 * `bg-statut-${tone}/10` ne produirait aucun style.
 */
const TONE_CLASSES = {
  attente: 'bg-statut-attente/10 text-statut-attente border-statut-attente/20',
  succes: 'bg-statut-succes/10 text-statut-succes border-statut-succes/20',
  info: 'bg-statut-info/10 text-statut-info border-statut-info/20',
  alerte: 'bg-statut-alerte/10 text-statut-alerte border-statut-alerte/20',
  neutre: 'bg-muted text-muted-foreground border-border',
} as const;
