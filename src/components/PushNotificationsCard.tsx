import { BellRing } from 'lucide-react';
import { usePushNotifications } from '@/hooks/usePushNotifications';
import { useToast } from '@/hooks/use-toast';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';

/**
 * Lets the signed-in user enable/disable Web Push reservation reminders on the current
 * device. Adapts its copy to the environment (unsupported browser, push disabled
 * server-side, permission blocked).
 */
export default function PushNotificationsCard() {
  const { status, busy, enable, disable } = usePushNotifications();
  const { toast } = useToast();

  const onToggle = async (value: boolean) => {
    try {
      if (value) await enable();
      else await disable();
    } catch {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: "Impossible de modifier les notifications push sur cet appareil.",
      });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BellRing className="h-5 w-5" />
          Notifications push
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-medium">Rappels de réservation sur cet appareil</p>
            <p className="text-xs text-muted-foreground">
              Recevez une notification avant le début de vos réservations, même l'application fermée.
            </p>
          </div>
          {(status === 'on' || status === 'off') && (
            <Switch
              aria-label="Notifications push"
              checked={status === 'on'}
              disabled={busy}
              onCheckedChange={onToggle}
            />
          )}
        </div>

        {status === 'loading' && <p className="text-sm text-muted-foreground">Chargement…</p>}
        {status === 'on' && (
          <p className="text-xs text-muted-foreground">
            Activées sur cet appareil.{' '}
            <Button variant="link" className="h-auto p-0 text-xs" disabled={busy} onClick={() => onToggle(false)}>
              Désactiver
            </Button>
          </p>
        )}
        {status === 'off' && (
          <Button size="sm" disabled={busy} onClick={() => onToggle(true)}>
            {busy ? 'Activation…' : 'Activer les notifications'}
          </Button>
        )}
        {status === 'blocked' && (
          <p className="text-sm text-muted-foreground">
            Les notifications sont bloquées pour ce site. Autorisez-les dans les réglages de votre
            navigateur pour les recevoir.
          </p>
        )}
        {status === 'unavailable' && (
          <p className="text-sm text-muted-foreground">
            Les notifications push ne sont pas disponibles ici (installez l'application ou utilisez la
            version en ligne).
          </p>
        )}
        {status === 'unsupported' && (
          <p className="text-sm text-muted-foreground">
            Votre navigateur ne prend pas en charge les notifications push.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
