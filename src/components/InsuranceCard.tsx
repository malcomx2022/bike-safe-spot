import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { ErrorState, LoadingRows } from '@/components/shared/States';
import { useToast } from '@/hooks/use-toast';
import { api, ApiError } from '@/lib/api';
import type { InsuranceCertificateDTO } from '@/lib/apiTypes';
import { INSURANCE_MINIMUMS_TEXT, INSURANCE_STATUS_LABELS } from '@/lib/insurance';

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = 'application/pdf,image/jpeg,image/png';

/**
 * Lot AL (décision D1) : l'hôte dépose son attestation d'assurance (RC biens confiés et
 * exploitation). Fichier privé, vérifié par un admin ; exigée pour qu'une fiche soit approuvée.
 * Rappels par email 30 jours avant l'échéance et à l'échéance.
 */
export default function InsuranceCard() {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [certs, setCerts] = useState<InsuranceCertificateDTO[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [insurer, setInsurer] = useState('');
  const [policy, setPolicy] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [attested, setAttested] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.listMyInsurance();
      setCerts(res.certificates);
      setCurrentId(res.current_id);
    } catch (error) {
      setLoadError(error instanceof ApiError ? error.message : 'Impossible de charger vos attestations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const pickFile = (f: File | null) => {
    if (f && f.size > MAX_BYTES) {
      toast({ variant: 'destructive', title: 'Fichier trop volumineux', description: '5 Mo au plus.' });
      if (fileRef.current) fileRef.current.value = '';
      setFile(null);
      return;
    }
    setFile(f);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !attested) return;
    setBusy(true);
    try {
      const created = await api.submitInsurance({ file, insurer, policy_number: policy, valid_until: validUntil });
      if (created.status === 'pending') {
        toast({ title: 'Attestation envoyée', description: 'Elle sera vérifiée par notre équipe.' });
        setInsurer('');
        setPolicy('');
        setValidUntil('');
        setFile(null);
        setAttested(false);
        if (fileRef.current) fileRef.current.value = '';
        await load();
      }
    } catch (error) {
      toast({ variant: 'destructive', title: 'Envoi impossible', description: error instanceof ApiError ? error.message : 'Réessayez.' });
    } finally {
      setBusy(false);
    }
  };

  const current = certs.find((c) => c.id === currentId) ?? null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
        <div>
          <CardTitle>Attestation d’assurance</CardTitle>
          <CardDescription className="mt-1">{INSURANCE_MINIMUMS_TEXT}</CardDescription>
        </div>
        {!loading && !loadError && (
          <Badge variant={current ? 'default' : 'secondary'}>{current ? `Valide jusqu’au ${current.valid_until}` : 'À fournir'}</Badge>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <LoadingRows />
        ) : loadError ? (
          <ErrorState message={loadError} onRetry={load} />
        ) : (
          <>
            {certs.length > 0 && (
              <ul className="space-y-2 text-sm" aria-label="Attestations déposées">
                {certs.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2">
                    <span>
                      {c.insurer} — police {c.policy_number}, échéance {c.valid_until}
                      {c.status === 'rejected' && c.rejection_reason && (
                        <span className="block text-xs text-destructive">Motif du refus : {c.rejection_reason}</span>
                      )}
                    </span>
                    <Badge variant={c.status === 'rejected' ? 'destructive' : c.status === 'accepted' ? 'default' : 'secondary'}>
                      {INSURANCE_STATUS_LABELS[c.status]}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
            <form onSubmit={submit} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="insurance-insurer">Assureur</Label>
                  <Input id="insurance-insurer" value={insurer} onChange={(e) => setInsurer(e.target.value)} />
                </div>
                <div>
                  <Label htmlFor="insurance-policy">N° de police</Label>
                  <Input id="insurance-policy" value={policy} onChange={(e) => setPolicy(e.target.value)} />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="insurance-valid-until">Valable jusqu’au</Label>
                  <Input id="insurance-valid-until" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
                </div>
                <div>
                  <Label htmlFor="insurance-file">Attestation (PDF, JPEG ou PNG, 5 Mo)</Label>
                  <Input id="insurance-file" ref={fileRef} type="file" accept={ACCEPT} onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Checkbox id="insurance-attestation" checked={attested} onCheckedChange={(v) => setAttested(v === true)} />
                <Label htmlFor="insurance-attestation" className="text-sm font-normal leading-snug">
                  J’atteste que cette police couvre au moins les montants indiqués ci-dessus.
                </Label>
              </div>
              <Button type="submit" disabled={busy || !file || !attested || !insurer.trim() || !policy.trim() || !validUntil}>
                {busy ? 'Envoi…' : 'Envoyer l’attestation'}
              </Button>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  );
}
