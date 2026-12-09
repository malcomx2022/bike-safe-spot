import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { ErrorState, LoadingRows } from '@/components/shared/States';
import { useToast } from '@/hooks/use-toast';
import { api, ApiError } from '@/lib/api';
import type { HostInfoDTO, HostInfoInput, HostStatus } from '@/lib/apiTypes';
import { HOST_STATUS_LABELS } from '@/lib/hostStatus';

/**
 * Lot AL (décision D3) : l'hôte déclare s'il agit en professionnel ou en particulier et fournit
 * les données que la plateforme doit déclarer (DAC7). Seule la qualité est montrée au public ;
 * le reste n'est servi qu'à lui et aux admins. Exigé pour qu'une fiche soit approuvée.
 */
export default function HostInfoCard() {
  const { toast } = useToast();
  const [info, setInfo] = useState<HostInfoDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<HostStatus>('professional');
  const [legalName, setLegalName] = useState('');
  const [siret, setSiret] = useState('');
  const [vat, setVat] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [taxId, setTaxId] = useState('');
  const [address, setAddress] = useState('');

  const fill = (d: HostInfoDTO) => {
    setInfo(d);
    if (d.host_status) setStatus(d.host_status);
    setLegalName(d.legal_name ?? '');
    setSiret(d.siret ?? '');
    setVat(d.vat_number ?? '');
    setBirthDate(d.birth_date ?? '');
    setTaxId(d.tax_id ?? '');
    setAddress(d.tax_address ?? '');
  };

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      fill(await api.getHostInfo());
    } catch (error) {
      setLoadError(error instanceof ApiError ? error.message : 'Impossible de charger votre statut d’hôte.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const input: HostInfoInput =
      status === 'professional'
        ? { host_status: 'professional', legal_name: legalName, siret, vat_number: vat || undefined, tax_address: address }
        : { host_status: 'individual', birth_date: birthDate, tax_id: taxId, tax_address: address };
    setSaving(true);
    try {
      const saved = await api.updateHostInfo(input);
      fill(saved);
      toast({ title: 'Statut d’hôte enregistré', description: HOST_STATUS_LABELS[saved.host_status ?? status] });
    } catch (error) {
      // La saisie reste : le message du serveur dit quel champ corriger.
      toast({ variant: 'destructive', title: 'Enregistrement impossible', description: error instanceof ApiError ? error.message : 'Réessayez.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
        <div>
          <CardTitle>Statut d’hôte et informations fiscales</CardTitle>
          <CardDescription className="mt-1">
            Les cyclistes voient seulement si vous êtes professionnel ou particulier. Le reste sert à la déclaration
            annuelle des revenus perçus via la plateforme (DAC7) et n’est jamais publié.
          </CardDescription>
        </div>
        {info && (
          <Badge variant={info.complete ? 'default' : 'secondary'}>{info.complete ? 'Complet' : 'À compléter'}</Badge>
        )}
      </CardHeader>
      <CardContent>
        {loading ? (
          <LoadingRows />
        ) : loadError ? (
          <ErrorState message={loadError} onRetry={load} />
        ) : (
          <form onSubmit={save} className="space-y-4">
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Vous louez vos places</legend>
              <RadioGroup value={status} onValueChange={(v) => setStatus(v as HostStatus)} className="flex flex-col gap-2 sm:flex-row sm:gap-6">
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="professional" id="host-status-pro" />
                  <Label htmlFor="host-status-pro">à titre professionnel</Label>
                </div>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="individual" id="host-status-individual" />
                  <Label htmlFor="host-status-individual">à titre de particulier</Label>
                </div>
              </RadioGroup>
            </fieldset>
            {status === 'professional' ? (
              <>
                <div>
                  <Label htmlFor="host-legal-name">Raison sociale</Label>
                  <Input id="host-legal-name" value={legalName} onChange={(e) => setLegalName(e.target.value)} />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="host-siret">SIRET</Label>
                    <Input id="host-siret" inputMode="numeric" value={siret} onChange={(e) => setSiret(e.target.value)} />
                  </div>
                  <div>
                    <Label htmlFor="host-vat">N° de TVA (facultatif)</Label>
                    <Input id="host-vat" value={vat} onChange={(e) => setVat(e.target.value)} />
                  </div>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  Vos nom et prénom sont ceux de votre profil. Vous devez être majeur·e.
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="host-birth-date">Date de naissance</Label>
                    <Input id="host-birth-date" type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
                  </div>
                  <div>
                    <Label htmlFor="host-tax-id">Numéro fiscal (NIF)</Label>
                    <Input id="host-tax-id" value={taxId} onChange={(e) => setTaxId(e.target.value)} />
                  </div>
                </div>
              </>
            )}
            <div>
              <Label htmlFor="host-tax-address">{status === 'professional' ? 'Adresse du siège' : 'Adresse de résidence'}</Label>
              <Input id="host-tax-address" value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
            <Button type="submit" disabled={saving}>
              {saving ? 'Enregistrement…' : 'Enregistrer'}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
