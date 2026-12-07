import { useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { api, ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import type { StripeReconciliationDTO } from '@/lib/apiTypes';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';

const KIND_LABELS: Record<string, string> = {
  payment: 'Encaissement',
  refund: 'Remboursement',
  overstay_payment: 'Dépassement — encaissement',
  overstay_refund: 'Dépassement — remboursement',
  penalty_payment: 'Pénalité payée',
  pass_payment: 'Pass — facture',
  pass_refund: 'Pass — remboursement',
  transfer: 'Versement',
  missing: 'Introuvable chez Stripe',
};

const TARGET_LABELS: Record<string, string> = {
  reservation: 'Réservation',
  host_penalty: 'Pénalité',
  payout: 'Versement',
};

/**
 * Rapprochement avec Stripe : compare, à la demande, nos encaissements, remboursements et
 * versements à ce que Stripe a réellement fait. Lecture seule — les écarts sont à instruire.
 * Reprend la période filtrée sur la page (30 derniers jours sinon).
 */
export default function StripeReconciliationCard({ from, to }: { from?: string; to?: string }) {
  const [result, setResult] = useState<StripeReconciliationDTO | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      setResult(await api.reconcileStripe({ from, to }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Rapprochement impossible.');
    } finally {
      setRunning(false);
    }
  };

  const day = (iso: string) => format(new Date(iso), 'dd/MM/yyyy', { locale: fr });
  const checked = result
    ? result.checked.payments + result.checked.overstays + result.checked.penalties + result.checked.passes + result.checked.transfers
    : 0;

  return (
    <Card className="mb-6">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Rapprochement avec Stripe</CardTitle>
            <CardDescription>
              Compare nos encaissements, remboursements et versements à ce que Stripe a réellement
              passé. Lecture seule : rien n'est corrigé automatiquement.
              {from || to ? ' Sur la période filtrée.' : ' Sur les 30 derniers jours.'}
            </CardDescription>
          </div>
          <Button variant="outline" onClick={run} disabled={running} className="flex items-center gap-2">
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            Lancer le rapprochement
          </Button>
        </div>
      </CardHeader>
      {(error || result) && (
        <CardContent className="space-y-4">
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : result?.mode === 'mock' ? (
            <p className="text-sm text-muted-foreground">
              Paiements simulés (aucune clé Stripe configurée) : rien à rapprocher.
            </p>
          ) : result ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                {result.discrepancies.length === 0 ? (
                  <CheckCircle2 className="w-5 h-5 text-bike-green" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-destructive" />
                )}
                <p className="font-semibold">
                  {result.discrepancies.length === 0
                    ? 'Aucun écart avec Stripe'
                    : `${result.discrepancies.length} écart(s) avec Stripe`}
                </p>
                <p className="text-sm text-muted-foreground">
                  {checked} objet(s) vérifié(s) du {day(result.from)} au {day(result.to)}
                </p>
              </div>
              {result.truncated && (
                <p className="text-sm text-amber-700">
                  Période trop chargée : seuls les objets les plus récents ont été vérifiés.
                  Réduisez la période pour tout couvrir.
                </p>
              )}
              {result.discrepancies.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-muted-foreground border-b">
                        <th className="py-2 pr-4 font-medium">Écart</th>
                        <th className="py-2 pr-4 font-medium">Objet</th>
                        <th className="py-2 pr-4 font-medium">Stripe</th>
                        <th className="py-2 pr-4 font-medium text-right">Nos écritures</th>
                        <th className="py-2 pr-4 font-medium text-right">Stripe</th>
                        <th className="py-2 font-medium">Détail</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.discrepancies.map((d) => (
                        <tr key={`${d.kind}-${d.target_id}-${d.stripe_id}`} className="border-b last:border-0">
                          <td className="py-2 pr-4">
                            <Badge variant="destructive" className="text-xs">
                              {KIND_LABELS[d.kind] ?? d.kind}
                            </Badge>
                          </td>
                          <td className="py-2 pr-4 whitespace-nowrap">
                            {TARGET_LABELS[d.target_type] ?? d.target_type}{' '}
                            <span className="font-mono text-xs">{d.target_id.slice(0, 8)}</span>
                          </td>
                          <td className="py-2 pr-4 font-mono text-xs">{d.stripe_id}</td>
                          <td className="py-2 pr-4 text-right tabular-nums">{formatMoney(d.expected)}</td>
                          <td className="py-2 pr-4 text-right tabular-nums">
                            {d.actual === null ? '—' : formatMoney(d.actual)}
                          </td>
                          <td className="py-2 text-muted-foreground">{d.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : null}
        </CardContent>
      )}
    </Card>
  );
}
