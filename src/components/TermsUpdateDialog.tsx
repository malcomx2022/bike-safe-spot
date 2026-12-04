import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

/** Pages lisibles sans avoir accepté la nouvelle version (on doit pouvoir la lire avant). */
const READABLE_PATHS = ['/cgu', '/confidentialite'];

/**
 * Nouvelle version des CGU à accepter (DECISIONS_JURIDIQUES §7.0) : présentée à la
 * connexion suivante. Tant qu'elle n'est pas acceptée, l'utilisateur garde ses droits
 * acquis, mais aucune des nouvelles clauses (sanctions) ne lui est opposable — le
 * serveur le vérifie lui-même (`acceptedSanctions`). On n'offre que deux issues :
 * accepter, ou se déconnecter.
 */
const TermsUpdateDialog = () => {
  const { user, acceptTerms, signOut } = useAuth();
  const { pathname } = useLocation();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user || user.terms_current !== false || !user.terms_required_version) return null;
  if (READABLE_PATHS.includes(pathname)) return null;

  const version = user.terms_required_version;

  const onAccept = async () => {
    setBusy(true);
    setError(null);
    try {
      await acceptTerms(version);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "L'acceptation a échoué. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog open>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Nos conditions évoluent</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2 text-sm">
              <p>Les conditions générales d'utilisation ont été mises à jour. Principaux changements :</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  Dépassement impayé : après la mise en demeure et un délai de 8 jours, plus de nouvelle
                  réservation ni de nouveau pass jusqu'au paiement (vos réservations payées restent
                  valables, votre vélo vous est toujours rendu).
                </li>
                <li>
                  Hôtes : une pénalité qu'aucun versement ne couvre est facturée ; impayée, elle bloque la
                  publication de nouvelles conciergeries.
                </li>
                <li>
                  Hôtes : des annulations répétées peuvent conduire, après vos observations et par une
                  décision motivée d'une personne de l'équipe, à suspendre les nouvelles réservations
                  d'une conciergerie pendant 30 jours.
                </li>
              </ul>
              <p>
                Lire les <Link to="/cgu" className="underline">CGU</Link> et la{' '}
                <Link to="/confidentialite" className="underline">politique de confidentialité</Link>.
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox
            checked={checked}
            onCheckedChange={(v) => setChecked(v === true)}
            aria-label="J'ai lu et j'accepte les nouvelles conditions"
          />
          <span>J'ai lu et j'accepte les nouvelles conditions générales d'utilisation.</span>
        </label>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" onClick={() => void signOut()} disabled={busy}>
            Se déconnecter
          </Button>
          <Button onClick={() => void onAccept()} disabled={!checked || busy}>
            J'accepte
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default TermsUpdateDialog;
