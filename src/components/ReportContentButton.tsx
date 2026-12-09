import { useId, useState } from 'react';
import { Flag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { api, ApiError } from '@/lib/api';
import type { ReportCategory, ReportTargetType } from '@/lib/apiTypes';
import { REPORT_CATEGORY_LABELS, REPORT_DESCRIPTION_MAX, REPORT_DESCRIPTION_MIN } from '@/lib/contentReports';

const CATEGORIES = Object.keys(REPORT_CATEGORY_LABELS) as ReportCategory[];

/**
 * Lot AL (DSA art. 16) : signaler une fiche ou un avis. Formulaire déplié sur place (la fiche est
 * déjà une fenêtre modale, et un menu en portail sortirait de son piège à focus : sélecteur natif).
 * Sans compte, une adresse est demandée pour recevoir la décision.
 */
export default function ReportContentButton({
  targetType,
  targetId,
  label = 'Signaler',
}: {
  targetType: ReportTargetType;
  targetId: string;
  label?: string;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<ReportCategory>('misleading');
  const [description, setDescription] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const tooShort = description.trim().length < REPORT_DESCRIPTION_MIN;
  const missingEmail = !user && !email.trim();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (tooShort || missingEmail) return;
    setBusy(true);
    try {
      const res = await api.reportContent({
        target_type: targetType,
        target_id: targetId,
        category,
        description: description.trim(),
        ...(user ? {} : { email: email.trim() }),
      });
      // Lot AI : le succès se lit sur la réponse du serveur.
      if (res.status === 'open') {
        setDone(true);
        setOpen(false);
        setDescription('');
        toast({ title: 'Signalement envoyé', description: 'Nous l’examinons et vous informerons de la décision.' });
      }
    } catch (error) {
      // La saisie est gardée : le message dit quoi corriger (doublon, limite, contenu retiré).
      toast({ variant: 'destructive', title: 'Signalement impossible', description: error instanceof ApiError ? error.message : 'Réessayez plus tard.' });
    } finally {
      setBusy(false);
    }
  };

  if (done) return <p className="text-xs text-muted-foreground">Signalement envoyé, merci.</p>;

  if (!open) {
    return (
      <Button type="button" variant="ghost" size="sm" className="h-auto px-2 py-1 text-xs text-muted-foreground" onClick={() => setOpen(true)}>
        <Flag className="mr-1 h-3 w-3" aria-hidden="true" />
        {label}
      </Button>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-md border p-3" aria-label={label}>
      <div className="space-y-1">
        <Label htmlFor={`${id}-category`}>Motif</Label>
        <select
          id={`${id}-category`}
          value={category}
          onChange={(e) => setCategory(e.target.value as ReportCategory)}
          className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {REPORT_CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-description`}>Ce qui pose problème</Label>
        <Textarea
          id={`${id}-description`}
          value={description}
          maxLength={REPORT_DESCRIPTION_MAX}
          onChange={(e) => setDescription(e.target.value)}
          aria-describedby={`${id}-hint`}
        />
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {REPORT_DESCRIPTION_MIN} caractères au moins. Un administrateur l’examine et vous informe de sa décision motivée.
        </p>
      </div>
      {!user && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-email`}>Votre email (pour recevoir la décision)</Label>
          <Input id={`${id}-email`} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || tooShort || missingEmail}>
          {busy ? 'Envoi…' : 'Envoyer le signalement'}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>
          Annuler
        </Button>
      </div>
    </form>
  );
}
