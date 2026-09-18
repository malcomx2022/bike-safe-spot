import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export interface SlotValue {
  /** Valeurs d'un `<input type="datetime-local">`, donc sans fuseau. */
  start: string;
  end: string;
}

interface SlotPickerProps {
  value: SlotValue;
  onChange: (value: SlotValue) => void;
  /**
   * Places libres sur le créneau, telles que `useAvailabilities` les rapporte.
   * `undefined` : créneau incomplet, rien à annoncer. `null` : décompte inconnu.
   */
  availableCount?: number | null;
  /** Le hook signale que le décompte est en cours de rafraîchissement. */
  loading?: boolean;
  /** Borne basse de la saisie. Par défaut, l'instant présent. */
  min?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Choix d'un créneau début/fin, avec les places libres en regard.
 *
 *   const [slot, setSlot] = useState({ start: '', end: '' });
 *   const window = slot.start && slot.end
 *     ? { start: new Date(slot.start).toISOString(), end: new Date(slot.end).toISOString() }
 *     : null;
 *   const { counts, loading } = useAvailabilities([concierge.id], window);
 *
 *   <SlotPicker
 *     value={slot}
 *     onChange={setSlot}
 *     availableCount={counts?.[concierge.id]}
 *     loading={loading}
 *   />
 *
 * **Le composant n'ouvre aucun flux.** Le temps réel passe par
 * `useAvailabilities`, qui tient UNE connexion SSE pour toute une liste ; un
 * composant qui ouvrirait la sienne épuiserait la limite de connexions par hôte
 * du navigateur dès qu'on en affiche plusieurs. La page appelle le hook, le
 * composant reçoit un nombre.
 *
 * Et il n'autorise ni ne refuse rien : le décompte affiché est une indication,
 * c'est le serveur qui tranche à la réservation. Un « complet » affiché ne doit
 * donc jamais désactiver la soumission ici.
 */
export function SlotPicker({
  value,
  onChange,
  availableCount,
  loading = false,
  min,
  disabled = false,
  className,
}: SlotPickerProps) {
  // Une fin antérieure au début est la faute de saisie la plus courante ; on la
  // dit tout de suite plutôt que d'attendre le refus du serveur.
  const inverted =
    value.start !== '' && value.end !== '' && new Date(value.end) <= new Date(value.start);

  return (
    <div className={cn('space-y-4', className)}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="slot-start">Début</Label>
          <Input
            id="slot-start"
            type="datetime-local"
            value={value.start}
            min={min}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, start: e.target.value })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="slot-end">Fin</Label>
          <Input
            id="slot-end"
            type="datetime-local"
            value={value.end}
            // La fin ne peut pas précéder le début : la contrainte est portée par
            // le champ lui-même, pas seulement par un message après coup.
            min={value.start || min}
            disabled={disabled}
            aria-invalid={inverted}
            aria-describedby={inverted ? 'slot-error' : undefined}
            onChange={(e) => onChange({ ...value, end: e.target.value })}
          />
        </div>
      </div>

      {inverted ? (
        <p id="slot-error" role="alert" className="text-sm text-statut-alerte">
          La fin doit être postérieure au début.
        </p>
      ) : (
        // `aria-live` : le décompte change tout seul quand une réservation tombe
        // ailleurs, et ce changement doit être annoncé sans voler le focus.
        <p className="text-sm" aria-live="polite">
          <SlotAvailability count={availableCount} loading={loading} />
        </p>
      )}
    </div>
  );
}

function SlotAvailability({ count, loading }: { count?: number | null; loading: boolean }) {
  if (loading) return <span className="text-muted-foreground">Recherche des places libres…</span>;
  if (count === undefined)
    return <span className="text-muted-foreground">Choisissez un créneau pour voir les places libres.</span>;
  if (count === null)
    return (
      <span className="text-muted-foreground">
        Places libres indisponibles pour l’instant ; la réservation reste possible.
      </span>
    );
  if (count === 0)
    return <span className="font-medium text-statut-alerte">Complet sur ce créneau.</span>;
  return (
    <span className="font-medium text-statut-succes">
      {count} place{count > 1 ? 's' : ''} libre{count > 1 ? 's' : ''} sur ce créneau.
    </span>
  );
}
