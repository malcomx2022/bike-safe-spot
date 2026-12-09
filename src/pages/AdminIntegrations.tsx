import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import Navigation from '@/components/Navigation';
import { ErrorState } from '@/components/shared/States';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { api, ApiError } from '@/lib/api';
import type { IntegrationDTO, IntegrationProbeDTO, IntegrationStatus, IntegrationsDTO } from '@/lib/apiTypes';

const STATUS: Record<IntegrationStatus, { label: string; variant: 'default' | 'secondary' | 'outline' }> = {
  active: { label: 'Actif', variant: 'default' },
  test: { label: 'Clé de test', variant: 'secondary' },
  mock: { label: 'Simulé', variant: 'outline' },
  disabled: { label: 'Désactivé', variant: 'outline' },
};

/** Résultat d'un test : celui du serveur, ou un refus de l'API ramené à la même forme. */
type ProbeOutcome = Pick<IntegrationProbeDTO, 'ok' | 'message'> & { duration_ms?: number };

function ServiceCard({ service }: { service: IntegrationDTO }) {
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<ProbeOutcome | null>(null);
  const status = STATUS[service.status];

  const runTest = async () => {
    setRunning(true);
    setOutcome(null);
    try {
      setOutcome(await api.testIntegration(service.id));
    } catch (error) {
      setOutcome({ ok: false, message: error instanceof ApiError ? error.message : 'Test impossible pour le moment.' });
    } finally {
      setRunning(false);
    }
  };

  return (
    <Card>
      <CardHeader className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <CardTitle as="h3" className="text-base">
            {service.label}
          </CardTitle>
          <Badge variant={status.variant}>{status.label}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="space-y-1 text-sm text-muted-foreground">
          {service.details.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {service.testable && (
          <Button variant="outline" size="sm" onClick={runTest} disabled={running} aria-label={`Tester ${service.label}`}>
            {running && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />}
            Tester
          </Button>
        )}
        {outcome && (
          <p role="status" className={`text-sm ${outcome.ok ? 'text-statut-succes' : 'text-destructive'}`}>
            {outcome.ok ? 'Réussi : ' : 'Échec : '}
            {outcome.message}
            {outcome.duration_ms !== undefined && ` (${outcome.duration_ms} ms)`}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export default function AdminIntegrations() {
  const { user, userRole, loading: authLoading } = useAuth();
  const [data, setData] = useState<IntegrationsDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    api.adminIntegrations().then(setData, (error) =>
      setLoadError(error instanceof ApiError ? error.message : 'Impossible de charger l’état des services.'),
    );
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (authLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'admin') return <Navigate to="/" replace />;

  const blocking = data ? data.readiness.filter((item) => item.required && !item.ok).length : 0;

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <main id="contenu" className="container mx-auto px-4 py-8 max-w-5xl space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">Intégrations</h1>
          <p className="text-sm text-muted-foreground">
            État des services externes de cette instance. Les clés se règlent dans l’environnement du serveur,
            jamais ici : cette page n’en montre aucune.
          </p>
        </div>

        {loadError ? (
          <ErrorState message={loadError} onRetry={load} />
        ) : !data ? (
          <Loader2 className="w-6 h-6 animate-spin" aria-label="Chargement des services" />
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Prêt pour la mise en ligne</CardTitle>
                <CardDescription>
                  Environnement : {data.environment}.{' '}
                  {blocking === 0
                    ? 'Aucun point bloquant : le serveur démarrerait en production.'
                    : `${blocking} point(s) bloquant(s) : le serveur refuserait de démarrer en production.`}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3">
                  {data.readiness.map((item) => (
                    <li key={item.id} className="flex items-start gap-3">
                      {item.ok ? (
                        <CheckCircle2 className="w-5 h-5 mt-0.5 shrink-0 text-statut-succes" aria-label="Prêt" />
                      ) : (
                        <XCircle
                          className={`w-5 h-5 mt-0.5 shrink-0 ${item.required ? 'text-destructive' : 'text-statut-attente'}`}
                          aria-label="À faire"
                        />
                      )}
                      <div className="space-y-0.5">
                        <p className="font-medium">
                          {item.label}{' '}
                          <Badge variant={item.required ? 'secondary' : 'outline'} className="ml-1">
                            {item.required ? 'Requis' : 'Recommandé'}
                          </Badge>
                        </p>
                        {!item.ok && <p className="text-sm text-muted-foreground">{item.hint}</p>}
                      </div>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>

            <section aria-labelledby="services-titre" className="space-y-3">
              <h2 id="services-titre" className="text-xl font-semibold">
                Services
              </h2>
              <div className="grid gap-4 md:grid-cols-2">
                {data.services.map((service) => (
                  <ServiceCard key={service.id} service={service} />
                ))}
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
