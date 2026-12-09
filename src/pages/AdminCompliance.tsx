import { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { Download } from 'lucide-react';
import Navigation from '@/components/Navigation';
import ListPager from '@/components/ListPager';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState, ErrorState, LoadingRows } from '@/components/shared/States';
import { useToast } from '@/hooks/use-toast';
import { useStaleGuard } from '@/hooks/useStaleGuard';
import { api, ApiError, saveBlob } from '@/lib/api';
import type { ContentReportDTO, InsuranceCertificateDTO, ReportStatus } from '@/lib/apiTypes';
import { REPORT_CATEGORY_LABELS, REPORT_STATUS_LABELS } from '@/lib/contentReports';
import { INSURANCE_STATUS_LABELS } from '@/lib/insurance';
import { HOST_STATUS_LABELS } from '@/lib/hostStatus';

const PAGE = 20;
const when = (iso: string) => format(new Date(iso), 'dd MMM yyyy HH:mm', { locale: fr });
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

function StatusFilter<T extends string>({ value, options, labels, counts, onChange }: {
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  counts: Partial<Record<T, number>>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrer par statut">
      {options.map((o) => (
        <Button key={o} size="sm" variant={value === o ? 'default' : 'outline'} aria-pressed={value === o} onClick={() => onChange(o)}>
          {labels[o]} ({counts[o] ?? 0})
        </Button>
      ))}
    </div>
  );
}

/** DSA art. 16-17 : file des signalements, décision motivée notifiée au signalant (et à l'auteur si retenue). */
function ReportsTab() {
  const { toast } = useToast();
  const [status, setStatus] = useState<ReportStatus>('open');
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<ContentReportDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Partial<Record<ReportStatus, number>>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const beginLoad = useStaleGuard();

  const load = useCallback(async () => {
    const stale = beginLoad();
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.listContentReports({ status, limit: PAGE, offset: page * PAGE });
      if (stale()) return;
      setRows(res.reports);
      setTotal(res.total);
      setCounts(res.counts);
    } catch (e) {
      if (!stale()) setLoadError(errorText(e, 'Impossible de charger les signalements.'));
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [beginLoad, status, page]);

  useEffect(() => {
    load();
  }, [load]);

  const decide = async (id: string, outcome: 'actioned' | 'dismissed') => {
    setBusy(id);
    try {
      const res = await api.decideContentReport(id, { outcome, decision: (drafts[id] ?? '').trim() });
      if (res.status === outcome) {
        toast({ title: outcome === 'actioned' ? 'Mesure enregistrée' : 'Signalement classé sans suite', description: 'Le signalant est prévenu.' });
        setDrafts((d) => ({ ...d, [id]: '' }));
        await load();
      }
    } catch (e) {
      toast({ variant: 'destructive', title: 'Décision impossible', description: errorText(e, 'Réessayez.') });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <StatusFilter value={status} options={['open', 'actioned', 'dismissed'] as const} labels={REPORT_STATUS_LABELS} counts={counts} onChange={(v) => { setStatus(v); setPage(0); }} />
      {loading ? (
        <LoadingRows />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={load} />
      ) : rows.length === 0 ? (
        <EmptyState title="Aucun signalement" />
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => {
            const draft = drafts[r.id] ?? '';
            return (
              <li key={r.id}>
                <Card>
                  <CardContent className="space-y-2 pt-6 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">{r.target_type === 'concierge' ? 'Fiche' : 'Avis'}</Badge>
                      <Badge variant="secondary">{REPORT_CATEGORY_LABELS[r.category]}</Badge>
                      <span className="text-muted-foreground">{when(r.created_at)} · {r.from_account ? 'depuis un compte' : 'sans compte'}</span>
                    </div>
                    <p>
                      <span className="font-medium">Cible : </span>
                      {r.target === null || r.target === undefined
                        ? 'contenu supprimé'
                        : r.target_type === 'concierge'
                          ? `${r.target.name ?? ''}${r.target.closed ? ' (fermée)' : ''}`
                          : `« ${r.target.comment ?? '(sans texte)'} » — ${r.target.rating ?? '?'}/5`}
                    </p>
                    <p className="whitespace-pre-wrap"><span className="font-medium">Signalement : </span>{r.description}</p>
                    {r.status === 'open' ? (
                      <div className="space-y-2">
                        <Label htmlFor={`decision-${r.id}`}>Décision motivée (envoyée au signalant)</Label>
                        <Textarea id={`decision-${r.id}`} value={draft} onChange={(e) => setDrafts((d) => ({ ...d, [r.id]: e.target.value }))} />
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" disabled={busy === r.id || draft.trim().length < 10} onClick={() => decide(r.id, 'actioned')}>
                            Prendre une mesure
                          </Button>
                          <Button size="sm" variant="outline" disabled={busy === r.id || draft.trim().length < 10} onClick={() => decide(r.id, 'dismissed')}>
                            Classer sans suite
                          </Button>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          La mesure elle-même (retrait d’un avis, rejet ou suspension d’une fiche) se prend depuis la page concernée.
                        </p>
                      </div>
                    ) : (
                      <p className="text-muted-foreground"><span className="font-medium">Décision : </span>{r.decision}</p>
                    )}
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      <ListPager page={page} pageSize={PAGE} total={total} onPageChange={setPage} disabled={loading} />
    </div>
  );
}

/** D1 : vérification des attestations d'assurance des hôtes. */
function InsuranceTab() {
  const { toast } = useToast();
  type Status = InsuranceCertificateDTO['status'];
  const [status, setStatus] = useState<Status>('pending');
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<InsuranceCertificateDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Partial<Record<Status, number>>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const beginLoad = useStaleGuard();

  const load = useCallback(async () => {
    const stale = beginLoad();
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.listInsuranceQueue({ status, limit: PAGE, offset: page * PAGE });
      if (stale()) return;
      setRows(res.certificates);
      setTotal(res.total);
      setCounts(res.counts);
    } catch (e) {
      if (!stale()) setLoadError(errorText(e, 'Impossible de charger les attestations.'));
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [beginLoad, status, page]);

  useEffect(() => {
    load();
  }, [load]);

  const openFile = async (c: InsuranceCertificateDTO) => {
    try {
      const blob = await api.insuranceFile(c.id);
      saveBlob(blob, `attestation-${c.id.slice(0, 8)}${blob.type === 'application/pdf' ? '.pdf' : blob.type === 'image/png' ? '.png' : '.jpg'}`);
    } catch (e) {
      toast({ variant: 'destructive', title: 'Fichier indisponible', description: errorText(e, 'Réessayez.') });
    }
  };

  const decide = async (c: InsuranceCertificateDTO, accept: boolean) => {
    setBusy(c.id);
    try {
      const res = accept ? await api.acceptInsurance(c.id) : await api.rejectInsurance(c.id, (reasons[c.id] ?? '').trim());
      if (res.status === (accept ? 'accepted' : 'rejected')) {
        toast({ title: accept ? 'Attestation acceptée' : 'Attestation refusée', description: 'L’hôte est prévenu.' });
        await load();
      }
    } catch (e) {
      toast({ variant: 'destructive', title: 'Décision impossible', description: errorText(e, 'Réessayez.') });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <StatusFilter value={status} options={['pending', 'accepted', 'rejected'] as const} labels={INSURANCE_STATUS_LABELS} counts={counts} onChange={(v) => { setStatus(v); setPage(0); }} />
      {loading ? (
        <LoadingRows />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={load} />
      ) : rows.length === 0 ? (
        <EmptyState title="Aucune attestation" />
      ) : (
        <ul className="space-y-3">
          {rows.map((c) => (
            <li key={c.id}>
              <Card>
                <CardContent className="space-y-2 pt-6 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{c.owner_name || c.owner_email}</span>
                    <Badge variant="outline">
                      {c.host_info?.host_status ? HOST_STATUS_LABELS[c.host_info.host_status] : 'Statut non déclaré'}
                    </Badge>
                    {c.host_info && !c.host_info.complete && <Badge variant="secondary">Informations fiscales incomplètes</Badge>}
                  </div>
                  <p>{c.insurer} — police {c.policy_number}, échéance {c.valid_until} · déposée le {when(c.created_at)}</p>
                  {c.rejection_reason && <p className="text-destructive">Motif du refus : {c.rejection_reason}</p>}
                  <div className="flex flex-wrap items-end gap-2">
                    {c.has_file && (
                      <Button size="sm" variant="outline" onClick={() => openFile(c)}>
                        <Download className="mr-1 h-4 w-4" aria-hidden="true" />
                        Télécharger l’attestation
                      </Button>
                    )}
                    {c.status === 'pending' && (
                      <>
                        <Button size="sm" disabled={busy === c.id} onClick={() => decide(c, true)}>Accepter</Button>
                        <div>
                          <Label htmlFor={`reason-${c.id}`} className="sr-only">Motif du refus</Label>
                          <Input
                            id={`reason-${c.id}`}
                            placeholder="Motif du refus"
                            value={reasons[c.id] ?? ''}
                            onChange={(e) => setReasons((r) => ({ ...r, [c.id]: e.target.value }))}
                          />
                        </div>
                        <Button size="sm" variant="destructive" disabled={busy === c.id || (reasons[c.id] ?? '').trim().length < 3} onClick={() => decide(c, false)}>
                          Refuser
                        </Button>
                      </>
                    )}
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <ListPager page={page} pageSize={PAGE} total={total} onPageChange={setPage} disabled={loading} />
    </div>
  );
}

/** DAC7 : export annuel des revenus des hôtes, à transmettre à l'administration fiscale avant le 31 janvier. */
function Dac7Tab() {
  const { toast } = useToast();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(thisYear - 1));
  const [busy, setBusy] = useState(false);

  const exportCsv = async () => {
    setBusy(true);
    try {
      saveBlob(await api.exportDac7(Number(year)), `dac7-${year}.csv`);
    } catch (e) {
      toast({ variant: 'destructive', title: 'Export impossible', description: errorText(e, 'Réessayez.') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Déclaration DAC7</CardTitle>
        <CardDescription>
          Par hôte : identité, qualité, données fiscales, adresses des sites, montants nets versés, commissions et nombre de
          prestations par trimestre (ventes remboursées exclues). L’export est tracé au journal d’audit.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor="dac7-year">Année</Label>
          <Input id="dac7-year" type="number" min={2023} max={thisYear} value={year} onChange={(e) => setYear(e.target.value)} className="w-32" />
        </div>
        <Button onClick={exportCsv} disabled={busy}>
          <Download className="mr-1 h-4 w-4" aria-hidden="true" />
          {busy ? 'Export…' : 'Exporter en CSV'}
        </Button>
      </CardContent>
    </Card>
  );
}

/** Lot AL : obligations d'intermédiaire (D1, D3) — signalements, assurances des hôtes, DAC7. */
export default function AdminCompliance() {
  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <main id="contenu" className="container mx-auto px-4 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Conformité</h1>
          <p className="text-sm text-muted-foreground">
            Signalements de contenus, attestations d’assurance des hôtes et déclaration annuelle de leurs revenus.
          </p>
        </div>
        <Tabs defaultValue="reports">
          <TabsList>
            <TabsTrigger value="reports">Signalements</TabsTrigger>
            <TabsTrigger value="insurance">Assurances</TabsTrigger>
            <TabsTrigger value="dac7">DAC7</TabsTrigger>
          </TabsList>
          <TabsContent value="reports" className="mt-4"><ReportsTab /></TabsContent>
          <TabsContent value="insurance" className="mt-4"><InsuranceTab /></TabsContent>
          <TabsContent value="dac7" className="mt-4"><Dac7Tab /></TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
