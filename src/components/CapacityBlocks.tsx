import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CalendarOff, Trash2, Plus } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { ErrorState } from '@/components/shared/States';

interface Block {
  id: string;
  start_date: string;
  end_date: string;
  spots: number;
  reason: string | null;
}

interface Props {
  conciergeId: string;
  capacity: number;
}

/** Owner UI to declare/remove dated capacity blocks (maintenance/closures). */
export default function CapacityBlocks({ conciergeId, capacity }: Props) {
  const { toast } = useToast();
  const [blocks, setBlocks] = useState<Block[]>([]);
  // Lot H : un échec n'affiche pas « Aucun blocage » — l'hôte redéclarerait les mêmes.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [spots, setSpots] = useState(1);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = async () => {
    setLoadError(null);
    try {
      setBlocks((await api.listBlocks(conciergeId)) as Block[]);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Impossible de charger les blocages.');
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conciergeId]);

  const addBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!start || !end) return;
    setSubmitting(true);
    try {
      await api.createBlock(conciergeId, {
        start_date: new Date(start).toISOString(),
        end_date: new Date(end).toISOString(),
        spots,
        reason: reason || undefined,
      });
      toast({ title: 'Blocage ajouté', description: 'Les places sont indisponibles sur ce créneau.' });
      setStart('');
      setEnd('');
      setSpots(1);
      setReason('');
      load();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: err instanceof ApiError ? err.message : 'Impossible de créer le blocage',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const removeBlock = async (id: string) => {
    try {
      await api.deleteBlock(conciergeId, id);
      load();
    } catch (err) {
      toast({ variant: 'destructive', title: 'Erreur', description: 'Suppression impossible' });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarOff className="w-5 h-5" /> Blocages de créneaux
        </CardTitle>
        <CardDescription>Rendez des places indisponibles (maintenance, fermeture).</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loadError ? (
          <ErrorState className="py-6" message={loadError} onRetry={load} />
        ) : blocks.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun blocage.</p>
        ) : (
          <ul className="space-y-2">
            {blocks.map((b) => (
              <li key={b.id} className="flex items-center justify-between rounded-lg border p-3 text-sm">
                <div>
                  <p className="font-medium">
                    {format(new Date(b.start_date), 'dd MMM HH:mm', { locale: fr })} →{' '}
                    {format(new Date(b.end_date), 'dd MMM HH:mm', { locale: fr })}
                  </p>
                  <p className="text-muted-foreground">
                    {b.spots} place{b.spots > 1 ? 's' : ''}{b.reason ? ` — ${b.reason}` : ''}
                  </p>
                </div>
                <Button variant="ghost" size="icon" onClick={() => removeBlock(b.id)} aria-label="Supprimer">
                  <Trash2 className="w-4 h-4 text-destructive" />
                </Button>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={addBlock} className="space-y-3 border-t pt-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="block-start">Début</Label>
              <Input id="block-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="block-end">Fin</Label>
              <Input id="block-end" type="datetime-local" value={end} min={start} onChange={(e) => setEnd(e.target.value)} required />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="block-spots">Places</Label>
              <Input
                id="block-spots"
                type="number"
                min={1}
                max={capacity}
                value={spots}
                onChange={(e) => setSpots(Math.max(1, Math.min(capacity, Number(e.target.value) || 1)))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="block-reason">Motif (optionnel)</Label>
              <Input id="block-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Maintenance…" />
            </div>
          </div>
          <Button type="submit" className="w-full" disabled={submitting || !start || !end}>
            <Plus className="w-4 h-4 mr-2" /> {submitting ? 'Ajout…' : 'Ajouter un blocage'}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
