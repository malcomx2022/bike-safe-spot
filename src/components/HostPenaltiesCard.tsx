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
import { StripePaymentDialog } from '@/components/StripePaymentDialog';
import ListPager from '@/components/ListPager';
import { useStaleGuard } from '@/hooks/useStaleGuard';

export const PENALTIES_PAGE_SIZE = 20;

const STATUS: Record<HostPenaltyDTO['status'], { label: string; variant: 'destructive' | 'secondary' | 'outline' }> = {
  pending: { label: 'Due', variant: 'destructive' },
  settled: { label: 'Compensée', variant: 'secondary' },
  waived: { label: 'Remise', variant: 'outline' },
};

const day = (iso: string) => new Date(iso).toLocaleDateString('fr-FR');

/** Ce qui reste à recouvrer (les anciennes réponses sans détail valent le montant entier). */
const remaining = (p: HostPenaltyDTO) => (p.status === 'pending' ? (p.remaining_amount ?? p.amount) : 0);

/** Où en est la pénalité, dit en clair. */
function stateLine(p: HostPenaltyDTO) {
  const recovered = p.recovered_amount ?? 0;
  if (p.status === 'settled') {
    if (p.paid_at) {
      return `Réglée en ligne le ${day(p.paid_at)} (${formatMoney(p.paid_amount ?? 0)})`;
    }
    if ((p.offsets?.length ?? 0) > 1) {
      return `Déduite en ${p.offsets!.length} fois, soldée${p.settled_at ? ` le ${day(p.settled_at)}` : ''} (versement ${p.payout_reference ?? ''})`.trim();
    }
    return `Déduite du versement ${p.payout_reference ?? ''}${p.settled_at ? ` le ${day(p.settled_at)}` : ''}`.trim();
  }
  if (p.status === 'waived') {
    const kept = recovered > 0 ? ` (${formatMoney(recovered)} déjà déduits restent acquis)` : '';
    return `Remise${p.waived_at ? ` le ${day(p.waived_at)}` : ''}${p.waive_reason ? ` — ${p.waive_reason}` : ''}${kept}`;
  }
  const already = recovered > 0 ? `${formatMoney(recovered)} déjà déduits, reste ${formatMoney(remaining(p))}. ` : '';
  // Recouvrement (§ 7.2) : facturée après 60 jours sans versement, puis mise en demeure.
  if (p.formal_notice_at) {
    return `${already}Mise en demeure le ${day(p.formal_notice_at)} : à régler sans délai. Aucune nouvelle conciergerie ne peut être publiée d'ici là.`;
  }
  if (p.invoiced_at && p.due_at) {
    return `${already}Facturée le ${day(p.invoiced_at)}, à régler avant le ${day(p.due_at)}`;
  }
  if (p.payout_reference && (p.offset_amount ?? 0) > 0) {
    const whole = (p.offset_amount ?? 0) >= remaining(p);
    return `${already}${whole ? 'Sera déduite' : `${formatMoney(p.offset_amount ?? 0)} seront déduits`} du versement ${p.payout_reference}`;
  }
  return `${already}Sera déduite des prochains versements, en plusieurs fois si besoin`;
}

/**
 * Pénalités d'annulation : celles de l'hôte connecté (`owner`), ou toutes avec la
 * remise possible (`admin`). Côté hôte, la carte n'apparaît que s'il y en a.
 */
export default function HostPenaltiesCard({ scope }: { scope: 'owner' | 'admin' }) {
  const { toast } = useToast();
  const [penalties, setPenalties] = useState<HostPenaltyDTO[] | null>(null);
  // Lot H : liste paginée ; le reste dû vient du serveur, jamais sommé sur la page reçue.
  const [total, setTotal] = useState(0);
  const [dueTotal, setDueTotal] = useState(0);
  const [page, setPage] = useState(0);
  const beginLoad = useStaleGuard();
  const [error, setError] = useState<string | null>(null);
  const [waiving, setWaiving] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState<string | null>(null);
  const [stripeSession, setStripeSession] = useState<{
    id: string;
    clientSecret: string;
    publishableKey: string;
    amount: number;
  } | null>(null);

  const load = useCallback(async () => {
    const stale = beginLoad();
    setError(null);
    try {
      const res = await api.listPenalties(scope, { limit: PENALTIES_PAGE_SIZE, offset: page * PENALTIES_PAGE_SIZE });
      if (stale()) return;
      setPenalties(res.penalties);
      setTotal(res.total);
      setDueTotal(res.due_total);
    } catch (e) {
      if (stale()) return;
      setPenalties([]);
      setError(e instanceof ApiError ? e.message : 'Impossible de charger les pénalités.');
    }
  }, [scope, page, beginLoad]);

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

  /**
   * Lot AI (F2) : « Pénalité réglée » seulement si le serveur l'a soldée. Un refus (409 : remise
   * ou soldée autrement entre-temps, paiement rendu ; 402 : Stripe pas encore confirmé) ou une
   * panne ne disent pas « réglée » : le paiement, s'il a abouti, est rendu ou enregistré par le
   * webhook, et la liste rechargée montre l'état réel.
   */
  const confirmPaid = async (id: string) => {
    try {
      const penalty = await api.confirmPenaltyPayment(id);
      if (penalty.status === 'settled') {
        toast({ title: 'Pénalité réglée', description: 'Merci, votre paiement est enregistré.' });
      } else {
        toast({
          title: 'Paiement en cours de vérification',
          description: 'Il sera enregistré dès que Stripe le confirme. Rechargez la page dans quelques minutes.',
        });
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 402) {
        toast({
          title: 'Paiement en cours de vérification',
          description: 'Stripe ne l’a pas encore confirmé : il sera enregistré automatiquement dès sa confirmation.',
        });
      } else if (e instanceof ApiError && e.status < 500) {
        toast({ variant: 'destructive', title: 'Pénalité non réglée', description: e.message });
      } else {
        toast({
          title: 'Paiement en cours de vérification',
          description: 'La confirmation n’a pas abouti ; un paiement accepté par Stripe sera enregistré automatiquement.',
        });
      }
    }
    await load();
  };

  const pay = async (p: HostPenaltyDTO) => {
    setPaying(p.id);
    try {
      const intent = await api.createPenaltyIntent(p.id);
      if (intent.mock) {
        await confirmPaid(p.id);
      } else {
        setStripeSession({
          id: p.id,
          clientSecret: intent.client_secret!,
          publishableKey: intent.publishable_key!,
          amount: intent.amount,
        });
      }
    } catch (e) {
      toast({
        variant: 'destructive',
        title: 'Paiement impossible',
        description: e instanceof ApiError ? e.message : 'Une erreur est survenue',
      });
    } finally {
      setPaying(null);
    }
  };

  const stripePaid = async () => {
    if (!stripeSession) return;
    const { id } = stripeSession;
    setStripeSession(null);
    await confirmPaid(id);
  };

  if (penalties === null) return null;
  if (scope === 'owner' && total === 0 && !error) return null;

  const due = dueTotal;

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
                  {scope === 'admin' && p.injunction_eligible && (
                    <Badge variant="outline" title="Plus de 150 € impayés après mise en demeure : injonction de payer à envisager">
                      Injonction possible
                    </Badge>
                  )}
                  {scope === 'owner' && p.status === 'pending' && (
                    <Button size="sm" onClick={() => pay(p)} disabled={paying === p.id}>
                      {paying === p.id ? 'Traitement…' : 'Régler en ligne'}
                    </Button>
                  )}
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
        {!error && (
          <ListPager page={page} pageSize={PENALTIES_PAGE_SIZE} total={total} onPageChange={setPage} />
        )}
      </CardContent>
      {stripeSession && (
        <StripePaymentDialog
          open
          onOpenChange={(o) => !o && setStripeSession(null)}
          clientSecret={stripeSession.clientSecret}
          publishableKey={stripeSession.publishableKey}
          amountLabel={formatMoney(stripeSession.amount)}
          description="Réglez votre pénalité d'annulation par carte bancaire via Stripe."
          onPaid={stripePaid}
        />
      )}
    </Card>
  );
}
