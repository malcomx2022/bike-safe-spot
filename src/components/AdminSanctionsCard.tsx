import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import type { SanctionSiteDTO } from '@/lib/apiTypes';
import { availableActions, type SanctionAction as Action } from '@/lib/sanctions';
import { ErrorState } from '@/components/shared/States';

const ACTION_LABEL: Record<Action, string> = {
  notice: 'Ouvrir la procédure',
  suspend: 'Suspendre 30 jours',
  unsuspend: 'Lever / clore',
};

const day = (iso: string | Date) => new Date(iso).toLocaleDateString('fr-FR');

/**
 * Annulations répétées par les hôtes (DECISIONS_JURIDIQUES § 7.3). Le système avertit et
 * signale ; la procédure et la suspension sont des décisions humaines, motivées par écrit.
 */
export default function AdminSanctionsCard() {
  const { toast } = useToast();
  const [sites, setSites] = useState<SanctionSiteDTO[] | null>(null);
  const [pending, setPending] = useState<{ site: SanctionSiteDTO; action: Action } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  // Lot H : un échec n'est pas une liste vide — l'admin manquerait des hôtes à sanctionner.
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setSites((await api.listSanctions()).sites);
    } catch (e) {
      setLoadError(e instanceof ApiError ? e.message : 'Impossible de charger le suivi des annulations.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const decide = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const { site, action } = pending;
      if (action === 'notice') await api.openSanctionNotice(site.id, reason.trim());
      else if (action === 'suspend') {
        const res = await api.suspendConcierge(site.id, reason.trim());
        if (res.recidivism) {
          toast({
            title: 'Récidive dans les 12 mois',
            description: 'Une résiliation avec préavis de 30 jours peut être envisagée (décision hors application).',
          });
        }
      } else await api.unsuspendConcierge(site.id, reason.trim());
      toast({ title: 'Décision enregistrée', description: "L'hôte en est informé par email." });
      setPending(null);
      setReason('');
      await load();
    } catch (e) {
      toast({
        variant: 'destructive',
        title: 'Décision impossible',
        description: e instanceof ApiError ? e.message : 'Une erreur est survenue',
      });
    } finally {
      setBusy(false);
    }
  };

  if (sites === null && !loadError) return null;

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>Annulations répétées</CardTitle>
        <CardDescription>
          Annulations de réservations payées par l'hôte sur 90 jours, hors force majeure. Avertissement automatique
          à 2 ; à partir de 3, ouvrez la procédure (observations sous 7 jours) avant toute suspension motivée.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {loadError || sites === null ? (
          <ErrorState className="py-6" message={loadError ?? ''} onRetry={load} />
        ) : sites.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun site à suivre.</p>
        ) : (
          sites.map((site) => (
            <div key={site.id} className="rounded-lg border p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">{site.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {site.profiles?.full_name || site.profiles?.email || 'Hôte'} · {site.cancellations} annulation(s)
                    {site.sanction_notice_at && ` · procédure ouverte le ${day(site.sanction_notice_at)}`}
                    {site.suspended_until && new Date(site.suspended_until) > new Date() && ` · suspendu jusqu'au ${day(site.suspended_until)}`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!site.owner_accepted_terms && <Badge variant="outline">CGU non acceptées</Badge>}
                  {site.suspensions_12_months > 0 && <Badge variant="destructive">Déjà suspendu (12 mois)</Badge>}
                  {availableActions(site).map((action) => (
                    <Button
                      key={action}
                      size="sm"
                      variant={action === 'suspend' ? 'destructive' : 'outline'}
                      onClick={() => {
                        setPending({ site, action });
                        setReason('');
                      }}
                    >
                      {ACTION_LABEL[action]}
                    </Button>
                  ))}
                </div>
              </div>
              {pending?.site.id === site.id && (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (reason.trim().length >= 10 && !busy) decide();
                  }}
                >
                  <Label htmlFor={`sanction-${site.id}`}>Motif écrit ({ACTION_LABEL[pending.action].toLowerCase()})</Label>
                  <Textarea
                    id={`sanction-${site.id}`}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={1000}
                    placeholder="Faits retenus, observations de l'hôte, proportionnalité…"
                  />
                  <div className="flex gap-2">
                    <Button type="submit" disabled={reason.trim().length < 10 || busy}>
                      {busy ? 'Enregistrement…' : 'Confirmer'}
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setPending(null)} disabled={busy}>
                      Annuler
                    </Button>
                  </div>
                </form>
              )}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
