import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import type { UnknownTransferDTO } from '@/lib/apiTypes';

const errorMessage = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

/**
 * Lot AB : virements Stripe de lots que la base ne connaît pas (base restaurée depuis une
 * sauvegarde plus ancienne qu'un versement). Tant qu'il en reste, le serveur ne crée aucun lot :
 * leurs commissions seraient versées une seconde fois. L'admin rapproche (page Rapprochement
 * Stripe), puis reconnaît chaque virement avec une note. Rien n'est affiché sans virement inconnu.
 */
export default function UnknownTransfersCard() {
  const [transfers, setTransfers] = useState<UnknownTransferDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setTransfers((await api.listUnknownTransfers()).transfers);
    } catch (err) {
      setError(errorMessage(err, 'Les virements Stripe n’ont pas pu être vérifiés.'));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const acknowledge = async (id: string) => {
    setBusy(id);
    setActionError(null);
    try {
      await api.acknowledgeUnknownTransfer(id, (notes[id] ?? '').trim());
      setTransfers((list) => list.filter((t) => t.id !== id));
    } catch (err) {
      // La note saisie est gardée : rien n'est perdu sur un échec.
      setActionError(errorMessage(err, 'La reconnaissance a échoué.'));
    } finally {
      setBusy(null);
    }
  };

  if (error) {
    return (
      <Card className="mb-6 border-destructive/40">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
          <p className="text-sm text-muted-foreground">{error}</p>
          <Button variant="outline" size="sm" onClick={load}>
            Réessayer
          </Button>
        </CardContent>
      </Card>
    );
  }
  if (transfers.length === 0) return null;

  return (
    <Card className="mb-6 border-destructive">
      <CardHeader>
        <CardTitle>Versements suspendus : virements Stripe inconnus</CardTitle>
        <CardDescription>
          Stripe connaît {transfers.length} virement{transfers.length > 1 ? 's' : ''} de lots absents de la base (base
          restaurée ?). Aucun nouveau lot n’est créé tant qu’ils ne sont pas reconnus : leurs commissions seraient versées
          une seconde fois. Faites d’abord le rapprochement Stripe, vérifiez les commissions concernées, puis reconnaissez
          chaque virement.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {actionError && (
          <p role="alert" className="text-sm text-destructive">
            {actionError}
          </p>
        )}
        <ul className="space-y-4">
          {transfers.map((t) => {
            const noteId = `unknown-transfer-note-${t.id}`;
            const note = notes[t.id] ?? '';
            return (
              <li key={t.id} className="rounded-md border p-3 space-y-2">
                <p className="text-sm">
                  <span className="font-medium">{formatMoney(t.amount)}</span> — lot {t.payout_ref} — virement {t.id} du{' '}
                  {new Date(t.created_at).toLocaleDateString('fr-FR')}
                </p>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex-1 min-w-[12rem] space-y-1">
                    <Label htmlFor={noteId}>Note de rapprochement</Label>
                    <Input
                      id={noteId}
                      value={note}
                      maxLength={500}
                      onChange={(e) => setNotes((n) => ({ ...n, [t.id]: e.target.value }))}
                    />
                  </div>
                  <Button
                    size="sm"
                    disabled={busy !== null || note.trim().length < 3}
                    onClick={() => acknowledge(t.id)}
                    aria-label={`Reconnaître le virement ${t.id}`}
                  >
                    {busy === t.id ? 'Enregistrement…' : 'Reconnaître'}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
