import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

interface CodeBlockProps {
  /** La valeur telle qu'elle sera lue ou dictée : PIN, référence de lot, n° de réservation. */
  value: string;
  /** Ce que la valeur désigne. Rendu en `<dt>` au-dessus du code. */
  label?: string;
  /** `lg` pour un code qu'on lit à voix haute face à un comptoir. */
  size?: 'sm' | 'md' | 'lg';
  /** Ajoute un bouton de copie. Inutile pour un code qui se dicte. */
  copyable?: boolean;
  className?: string;
}

/**
 * Une valeur qui se lit caractère par caractère.
 *
 *   <CodeBlock label="Code PIN" value={validation.pin_code} size="lg" />
 *   <CodeBlock label="Référence" value={batch.reference} copyable />
 *
 * Trois choix qui ne sont pas cosmétiques :
 * - **Chasse fixe.** En proportionnelle, `1` et `l`, `0` et `O` se confondent ;
 *   c'est une erreur de saisie au comptoir.
 * - **`tracking-widest`.** Les caractères sont séparés pour qu'on les dicte un
 *   par un plutôt que de lire un mot.
 * - **`user-select: all`.** Un clic sélectionne le code entier : personne ne
 *   copie la moitié d'un PIN.
 */
export function CodeBlock({
  value,
  label,
  size = 'md',
  copyable = false,
  className,
}: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  // Lot C : le minuteur « Copié » est annulé au démontage (et à chaque nouvelle copie).
  const copiedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Presse-papiers refusé (contexte non sécurisé, permission) : le code
      // reste sélectionnable à la main, on n'affiche pas d'erreur pour ça.
    }
  };

  return (
    <div className={cn('space-y-1', className)}>
      {label && (
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{label}</p>
      )}
      <div className="flex items-center gap-2">
        <code
          className={cn(
            'font-mono tracking-widest select-all rounded-md border border-border bg-muted px-3 py-2',
            SIZES[size],
          )}
        >
          {value}
        </code>
        {copyable && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={copy}
            aria-label={copied ? 'Code copié' : `Copier ${label ?? 'le code'}`}
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          </Button>
        )}
      </div>
      {/* L'issue de la copie est annoncée aux lecteurs d'écran, que le changement
          d'icône laisserait muette. */}
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? 'Code copié dans le presse-papiers' : ''}
      </span>
    </div>
  );
}

const SIZES = {
  sm: 'text-sm',
  md: 'text-base',
  lg: 'text-2xl font-medium',
} as const;
