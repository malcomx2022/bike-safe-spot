import type { ReactNode } from 'react';
import { AlertTriangle, Inbox, RefreshCw, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/**
 * Les trois états qu'un écran qui charge des données doit savoir rendre :
 * vide, en erreur, en cours de chargement. Ils étaient jusqu'ici réécrits à la
 * main sur chaque écran, d'où des formulations et des espacements différents
 * pour la même situation.
 *
 * La règle d'écriture de la DA vaut ici plus qu'ailleurs : « un écran vide est
 * une invitation à agir, pas un message d'absence », et « les erreurs disent ce
 * qui s'est passé et quoi faire, elles ne s'excusent pas ».
 */

interface EmptyStateProps {
  /** Ce qui manque, du point de vue du lecteur. Pas « Aucune donnée ». */
  title: string;
  /** Ce qu'il peut faire maintenant. */
  description?: string;
  icon?: LucideIcon;
  /** L'action qui remplit l'écran : « Trouver une conciergerie », « Ajouter une fiche ». */
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon: Icon = Inbox,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center gap-3 px-6 py-12 text-center', className)}>
      <Icon className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
      <div className="space-y-1">
        <p className="font-medium">{title}</p>
        {description && (
          <p className="mx-auto max-w-sm text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {action}
    </div>
  );
}

interface ErrorStateProps {
  /**
   * Le message du serveur, tel quel. Le back renvoie `{ error: string }` en
   * français : le réécrire en « Une erreur est survenue » perd précisément
   * l'information qui permet d'agir.
   */
  message: string;
  title?: string;
  /** Branche le bouton « Réessayer ». Sans lui, pas de bouton — pas de faux espoir. */
  onRetry?: () => void;
  className?: string;
}

export function ErrorState({ message, title, onRetry, className }: ErrorStateProps) {
  return (
    // `role="alert"` : l'échec est annoncé aux lecteurs d'écran au lieu
    // d'apparaître silencieusement à la place du contenu attendu.
    <div
      role="alert"
      className={cn('flex flex-col items-center gap-3 px-6 py-12 text-center', className)}
    >
      <AlertTriangle className="h-8 w-8 text-statut-alerte" aria-hidden="true" />
      <div className="space-y-1">
        {title && <p className="font-medium">{title}</p>}
        <p className="mx-auto max-w-sm text-sm text-muted-foreground">{message}</p>
      </div>
      {onRetry && (
        <Button variant="outline" onClick={onRetry}>
          <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
          Réessayer
        </Button>
      )}
    </div>
  );
}

interface LoadingRowsProps {
  /** Combien de lignes fantômes afficher — la hauteur attendue, pas plus. */
  rows?: number;
  className?: string;
}

/**
 * Squelette de liste. Il occupe la place que le contenu prendra, pour que
 * l'écran ne saute pas à l'arrivée des données.
 *
 * `aria-hidden` et `aria-busy` : le squelette n'est pas lu, mais l'attente est
 * annoncée une fois, plutôt qu'un lecteur d'écran n'énumère des blocs vides.
 */
export function LoadingRows({ rows = 3, className }: LoadingRowsProps) {
  return (
    <div className={cn('space-y-3', className)} aria-busy="true" aria-live="polite">
      <span className="sr-only">Chargement en cours</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="space-y-2 rounded-lg border border-border p-4" aria-hidden="true">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      ))}
    </div>
  );
}
