import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/lib/money';
import type { HostPenaltyDTO } from '@/lib/apiTypes';

const STATUS: Record<HostPenaltyDTO['status'], { label: string; variant: 'destructive' | 'secondary' | 'outline' }> = {
  pending: { label: 'Due', variant: 'destructive' },
  settled: { label: 'Compensée', variant: 'secondary' },
  waived: { label: 'Remise', variant: 'outline' },
};

const day = (iso: string) => new Date(iso).toLocaleDateString('fr-FR');

/** Où en est la pénalité, dit en clair. */
function stateLine(p: HostPenaltyDTO) {
  if (p.status === 'settled') {
    return `Déduite du versement ${p.payout_reference ?? ''}${p.settled_at ? ` le ${day(p.settled_at)}` : ''}`.trim();
  }
  if (p.status === 'waived') return `Remise${p.waived_at ? ` le ${day(p.waived_at)}` : ''}${p.waive_reason ? ` — ${p.waive_reason}` : ''}`;
  return p.payout_reference
    ? `Sera déduite du versement ${p.payout_reference}`
    : 'Sera déduite d’un prochain versement assez élevé pour la couvrir';
}

/**
 * Pénalités d'annulation : celles de l'hôte connecté (`owner`), ou toutes avec la
 * remise possible (`admin`). Côté hôte, la carte n'apparaît que s'il y en a.
 */
export default function HostPenaltiesCard({ scope }: { scope: 'owner' | 'admin' }) {
  const { toast } = useToast();
  const [penalties, setPenalties] = useState<HostPenaltyDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waiving, setWaiving] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError(null);
    return api.listPenalties(scope).then(setPenalties, (e) => {
      setPenalties([]);
      setError(e instanceof ApiError ? e.message : 'Impossible de charger les pénalités.');
    });
  }, [scope]);

  useEffect(() => {
    load();
  }, [load]);

  const waive = async (id: string) => {
    setBusy(true);
    try {
      await api.waivePenalty(id, reason.trim());
      toast({ title: 'Pénalité remise', description: 'Elle ne sera pas déduite des versements.' });
      setWaiving(null);
      setReason('');
      await load();
    } catch (e) {
      toast({
        variant: 'destructive',
        title: 'Remise impossible',
        description: e instanceof ApiError ? e.message : 'Une erreur est survenue',
      });
    } finally {
      setBusy(false);
    }
  };

  if (penalties === null) return null;
  if (scope === 'owner' && penalties.length === 0 && !error) return null;

  const due = penalties.filter((p) => p.status === 'pending').reduce((sum, p) => sum + p.amount, 0);

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>Pénalités d'annulation</CardTitle>
        <CardDescription>
          {scope === 'owner'
            ? "Dues quand vous annulez une réservation payée. Elles sont déduites de vos versements, jamais du remboursement du cycliste."
            : "Dues par les hôtes qui annulent une réservation payée, compensées sur leurs versements."}
          {due > 0 && ` Reste dû : ${formatMoney(due)}.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">{error}</p>
            <Button variant="outline" size="sm" onClick={load}>
              Réessayer
            </Button>
          </div>
        ) : penalties.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune pénalité.</p>
        ) : (
          penalties.map((p) => (
            <div key={p.id} className="rounded-lg border p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">
                    {p.concierge_name ?? 'Réservation'}
                    {p.reservation_start ? ` · réservation du ${day(p.reservation_start)}` : ''}
                  </p>
                  {scope === 'admin' && p.owner_profile && (
                    <p className="text-xs text-muted-foreground">
                      {p.owner_profile.full_name || p.owner_profile.email}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">{stateLine(p)}</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-semibold tabular-nums">{formatMoney(p.amount)}</span>
                  <Badge variant={STATUS[p.status].variant}>{STATUS[p.status].label}</Badge>
                  {scope === 'admin' && p.status === 'pending' && waiving !== p.id && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setWaiving(p.id);
                        setReason('');
                      }}
                    >
                      Remettre
                    </Button>
                  )}
                </div>
              </div>
              {waiving === p.id && (
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (reason.trim().length >= 3 && !busy) waive(p.id);
                  }}
                >
                  <div className="flex-1 min-w-48 space-y-1">
                    <Label htmlFor={`waive-${p.id}`}>Motif de la remise</Label>
                    <Input
                      id={`waive-${p.id}`}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Force majeure, erreur…"
                      maxLength={500}
                      required
                    />
                  </div>
                  <Button type="submit" disabled={reason.trim().length < 3 || busy}>
                    {busy ? 'Enregistrement…' : 'Confirmer la remise'}
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setWaiving(null)} disabled={busy}>
                    Annuler
                  </Button>
                </form>
              )}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
