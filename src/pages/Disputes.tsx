import { useEffect, useState, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { api, ApiError } from '@/lib/api';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';

interface Dispute {
  id: string;
  reservation_id: string;
  reason: string;
  status: 'open' | 'resolved' | 'rejected';
  resolution: string | null;
  refund_amount: number | null;
  created_at: string;
  resolved_at: string | null;
}

const STATUS: Record<Dispute['status'], { label: string; variant: 'destructive' | 'default' | 'secondary' }> = {
  open: { label: 'Ouvert', variant: 'destructive' },
  resolved: { label: 'Résolu', variant: 'default' },
  rejected: { label: 'Rejeté', variant: 'secondary' },
};

export default function Disputes() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [loading, setLoading] = useState(true);
  const [resId, setResId] = useState(searchParams.get('reservation') ?? '');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!authLoading && !user) navigate('/auth');
  }, [authLoading, user, navigate]);

  // Un propriétaire n'est jamais `cyclistId` : le scope « mine » lui renverrait
  // toujours une liste vide. Il consulte les litiges visant ses conciergeries.
  const isOwnerView = userRole === 'owner';

  const load = useCallback(async () => {
    try {
      const data = await api.listDisputes(isOwnerView ? 'owner' : 'mine');
      setDisputes(data as Dispute[]);
    } catch {
      toast({ variant: 'destructive', title: 'Erreur', description: 'Impossible de charger les litiges' });
    } finally {
      setLoading(false);
    }
  }, [toast, isOwnerView]);

  useEffect(() => {
    if (user) load();
  }, [user, load]);

  const submit = async () => {
    if (!resId || reason.trim().length < 5) {
      toast({ variant: 'destructive', title: 'Champs requis', description: 'Indiquez la réservation et une description (5 caractères min).' });
      return;
    }
    setSubmitting(true);
    try {
      await api.createDispute({ reservation_id: resId.trim(), reason: reason.trim() });
      toast({ title: 'Litige déclaré', description: 'Un administrateur examinera votre demande.' });
      setResId('');
      setReason('');
      await load();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Impossible de déclarer le litige',
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={(userRole as string) || 'user'} />
      <div className="max-w-4xl mx-auto p-6 space-y-6">
        <div className="flex items-center gap-3">
          <AlertTriangle className="w-7 h-7 text-bike-orange" />
          <h1 className="text-3xl font-bold">Litiges</h1>
        </div>

        {isOwnerView ? (
          <p className="text-muted-foreground">
            Les litiges ouverts par vos clients sur vos conciergeries. Leur résolution,
            et l'éventuel remboursement, relèvent de l'équipe BikeConciergerie.
          </p>
        ) : (
        <Card>
          <CardHeader>
            <CardTitle>Déclarer un litige</CardTitle>
            <CardDescription>
              Contestez une réservation payée. Retrouvez l'identifiant sur la page « Mes réservations ».
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="res-id">Identifiant de la réservation</Label>
              <Input id="res-id" placeholder="Ex: 1c1726cf-…" value={resId} onChange={(e) => setResId(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="reason">Motif</Label>
              <Textarea id="reason" placeholder="Décrivez le problème…" value={reason} onChange={(e) => setReason(e.target.value)} rows={4} />
            </div>
            <Button onClick={submit} disabled={submitting}>
              {submitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Envoyer
            </Button>
          </CardContent>
        </Card>
        )}

        <div>
          <h2 className="text-xl font-semibold mb-3">
            {isOwnerView ? 'Litiges sur mes conciergeries' : 'Historique'} ({disputes.length})
          </h2>
          <div className="grid gap-3">
            {disputes.length === 0 && <p className="text-muted-foreground">Aucun litige.</p>}
            {disputes.map((d) => {
              const s = STATUS[d.status];
              return (
                <Card key={d.id}>
                  <CardContent className="p-4 flex justify-between items-start gap-4">
                    <div className="flex-1">
                      <p className="text-sm text-muted-foreground">Réservation #{d.reservation_id.slice(0, 8)}</p>
                      <p className="mt-1">{d.reason}</p>
                      <p className="text-xs text-muted-foreground mt-2">
                        {format(new Date(d.created_at), 'dd MMM yyyy à HH:mm', { locale: fr })}
                      </p>
                      {d.status !== 'open' && d.resolution && (
                        <p className="text-sm mt-2">
                          <span className="text-muted-foreground">Réponse : </span>
                          {d.resolution}
                        </p>
                      )}
                      {d.status === 'resolved' && d.refund_amount != null && d.refund_amount > 0 && (
                        <p className="text-sm text-bike-green mt-1">Remboursement : {Number(d.refund_amount).toFixed(2)} €</p>
                      )}
                    </div>
                    <Badge variant={s.variant}>{s.label}</Badge>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
