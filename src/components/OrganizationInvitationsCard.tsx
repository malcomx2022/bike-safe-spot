import { useCallback, useEffect, useState } from 'react';
import { Building2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import type { MyInvitationsDTO, ReceivedInvitationDTO } from '@/lib/apiTypes';
import { useToast } from '@/hooks/use-toast';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

const ROLE_LABELS: Record<string, string> = {
  owner: 'Responsable',
  manager: 'Gestionnaire',
  staff: 'Personnel',
  billing: 'Facturation',
};

const ORG_TYPE_LABELS: Record<ReceivedInvitationDTO['org_type'], string> = {
  operator: 'Opérateur',
  employer: 'Employeur',
};

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * Lot B — invitations à rejoindre une organisation, adressées à l'email du compte. Rien
 * n'est partagé avec l'organisation tant que la personne n'a pas accepté ; l'acceptation
 * exige une adresse vérifiée (le serveur reste juge). Carte masquée sans invitation.
 */
export default function OrganizationInvitationsCard() {
  const { toast } = useToast();
  const [data, setData] = useState<MyInvitationsDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.listMyInvitations());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Impossible de charger vos invitations.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (invitation: ReceivedInvitationDTO, action: 'accept' | 'decline') => {
    setBusyId(invitation.id);
    try {
      if (action === 'accept') await api.acceptInvitation(invitation.id);
      else await api.declineInvitation(invitation.id);
      toast({
        title: action === 'accept' ? 'Invitation acceptée' : 'Invitation refusée',
        description:
          action === 'accept'
            ? `Vous avez rejoint ${invitation.org_name ?? 'l’organisation'}.`
            : `Vous ne rejoindrez pas ${invitation.org_name ?? 'l’organisation'}.`,
      });
      await load();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: err instanceof ApiError ? err.message : 'Action impossible, réessayez.',
      });
      await load();
    } finally {
      setBusyId(null);
    }
  };

  if (error) {
    return (
      <Card id="invitations">
        <CardHeader>
          <CardTitle>Invitations reçues</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p role="alert" className="text-sm text-destructive">{error}</p>
          <Button variant="outline" onClick={() => void load()}>
            Réessayer
          </Button>
        </CardContent>
      </Card>
    );
  }

  // Chargement ou aucune invitation : rien à afficher (la carte est secondaire).
  if (!data || data.invitations.length === 0) return null;

  return (
    <Card id="invitations">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Building2 className="h-5 w-5" aria-hidden="true" />
          Invitations reçues
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Une organisation vous invite à la rejoindre. Elle ne voit votre nom et votre adresse
          qu’une fois l’invitation acceptée.
        </p>
        {!data.email_verified && (
          <p role="status" className="text-sm text-yellow-700">
            Vérifiez d’abord votre adresse email (section « Informations ») pour voir quelle
            organisation vous invite et pour répondre.
          </p>
        )}
        <ul className="space-y-3">
          {data.invitations.map((inv) => (
            <li key={inv.id} className="rounded-md border p-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{inv.org_name ?? 'Organisation masquée'}</span>
                <Badge variant="outline">{ORG_TYPE_LABELS[inv.org_type] ?? inv.org_type}</Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Rôle proposé : {ROLE_LABELS[inv.role] ?? inv.role} · valable jusqu’au {formatDate(inv.expires_at)}
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  onClick={() => void act(inv, 'accept')}
                  disabled={busyId !== null || !data.email_verified}
                  aria-label={`Accepter l’invitation de ${inv.org_name ?? 'cette organisation'}`}
                >
                  Accepter
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void act(inv, 'decline')}
                  disabled={busyId !== null || !data.email_verified}
                  aria-label={`Refuser l’invitation de ${inv.org_name ?? 'cette organisation'}`}
                >
                  Refuser
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
