import { useEffect, useState, useCallback } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, Banknote, CheckCircle2, AlertTriangle } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { ErrorState } from '@/components/shared/States';

/** Owner card: Stripe Connect payout account status + onboarding action. */
export default function PayoutAccountCard() {
  const { toast } = useToast();
  const [status, setStatus] = useState<{ mock: boolean; configured: boolean; payouts_enabled: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  // Lot H : sans réponse, on ne propose pas de « configurer » un compte peut-être déjà prêt.
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setStatus(await api.payoutConnectStatus());
    } catch (error) {
      setLoadError(error instanceof ApiError ? error.message : "Impossible de vérifier votre compte de versement.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const connect = async () => {
    setBusy(true);
    try {
      const res = await api.payoutConnect();
      if (res.url) {
        // Real Stripe: send the owner to the onboarding flow.
        window.location.href = res.url;
        return;
      }
      toast({ title: 'Compte de versement configuré', description: 'Vous pouvez désormais recevoir vos reversements.' });
      await load();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Configuration impossible',
      });
    } finally {
      setBusy(false);
    }
  };

  const ready = status?.configured && status?.payouts_enabled;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <div className="flex items-center gap-2">
          <Banknote className="h-5 w-5 text-bike-green" />
          <CardTitle className="text-base">Compte de versement</CardTitle>
        </div>
        {!loading && status && (
          <Badge variant={ready ? 'default' : 'secondary'} className="flex items-center gap-1">
            {ready ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
            {ready ? 'Configuré' : 'À configurer'}
          </Badge>
        )}
      </CardHeader>
      <CardContent>
        {loadError ? (
          <ErrorState className="py-4" message={loadError} onRetry={load} />
        ) : (
        <>
        <CardDescription className="mb-3">
          {loading
            ? 'Vérification…'
            : ready
              ? status?.mock
                ? 'Compte de versement actif (mode démonstration).'
                : 'Votre compte Stripe est prêt à recevoir les reversements.'
              : 'Configurez votre compte pour recevoir vos reversements (via Stripe).'}
        </CardDescription>
        {!loading && !ready && (
          <Button onClick={connect} disabled={busy} className="flex items-center gap-2">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Banknote className="h-4 w-4" />}
            {status?.configured ? 'Terminer la configuration' : 'Configurer les versements'}
          </Button>
        )}
        </>
        )}
      </CardContent>
    </Card>
  );
}
