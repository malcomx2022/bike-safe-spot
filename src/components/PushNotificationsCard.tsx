import { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import { usePushNotifications } from '@/hooks/usePushNotifications';
import { useAuth } from '@/hooks/useAuth';
import { receivesOwnerNotifications } from '@/lib/roles';
import { useToast } from '@/hooks/use-toast';
import { api, type NotificationPrefs } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { ErrorState } from '@/components/shared/States';

// Per-type push toggles, shown once push is enabled on the device.
// `ownerOnly` : notification envoyée au seul propriétaire de la conciergerie,
// donc sans effet — et sans raison d'être affichée — pour un cycliste.
const PUSH_TYPES: { key: keyof NotificationPrefs; label: string; hint: string; ownerOnly?: boolean }[] = [
  { key: 'reservation_reminder', label: 'Rappels de réservation', hint: 'Avant le début de vos réservations.' },
  {
    key: 'new_reservation',
    label: 'Nouvelles réservations',
    hint: 'Quand un client réserve votre conciergerie.',
    ownerOnly: true,
  },
  { key: 'payment_receipt', label: 'Confirmations de paiement', hint: 'Après un paiement validé.' },
];

/**
 * Lets the signed-in user enable/disable Web Push on the current device and, once
 * enabled, fine-tune which reminder types push per type (independent of email). Adapts
 * its copy to the environment (unsupported browser, push disabled server-side, blocked).
 */
export default function PushNotificationsCard() {
  const { status, busy, enable, disable } = usePushNotifications();
  const { userRole } = useAuth();
  const { toast } = useToast();
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  // Lot AF (F5) : une lecture échouée laissait « Chargement… » pour toujours.
  const [prefsError, setPrefsError] = useState(false);
  const [prefsAttempt, setPrefsAttempt] = useState(0);

  // Load per-type push preferences once push is active on this device.
  useEffect(() => {
    setPrefsError(false);
    if (status !== 'on') {
      setPrefs(null);
      return;
    }
    let live = true;
    api
      .getPushNotificationPrefs()
      .then((p) => live && setPrefs(p))
      .catch(() => {
        if (!live) return;
        setPrefs(null);
        setPrefsError(true);
      });
    return () => {
      live = false;
    };
  }, [status, prefsAttempt]);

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

  const onTogglePref = async (key: keyof NotificationPrefs, value: boolean) => {
    const previous = prefs;
    setPrefs((p) => (p ? { ...p, [key]: value } : p)); // optimistic
    try {
      const updated = await api.updatePushNotificationPrefs({ [key]: value });
      setPrefs(updated);
    } catch {
      setPrefs(previous);
      toast({ variant: 'destructive', title: 'Erreur', description: 'Préférence non enregistrée.' });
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
            <p className="font-medium">Notifications sur cet appareil</p>
            <p className="text-xs text-muted-foreground">
              Recevez des notifications (rappels, paiements…), même l'application fermée.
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
          <div className="space-y-3 border-t pt-3">
            <p className="text-xs text-muted-foreground">
              Activées sur cet appareil. Choisissez les notifications à recevoir :
            </p>
            {prefsError ? (
              <ErrorState
                className="py-4"
                message="Impossible de charger vos préférences de notifications."
                onRetry={() => setPrefsAttempt((n) => n + 1)}
              />
            ) : !prefs ? (
              <p className="text-sm text-muted-foreground">Chargement…</p>
            ) : (
              PUSH_TYPES.filter(
                ({ ownerOnly }) => !ownerOnly || receivesOwnerNotifications(userRole),
              ).map(({ key, label, hint }) => (
                <div key={key} className="flex items-start justify-between gap-4">
                  <div>
                    <Label htmlFor={`push-${key}`} className="font-medium">
                      {label}
                    </Label>
                    <p className="text-xs text-muted-foreground">{hint}</p>
                  </div>
                  <Switch
                    id={`push-${key}`}
                    checked={prefs[key]}
                    onCheckedChange={(v) => onTogglePref(key, v)}
                  />
                </div>
              ))
            )}
            <Button variant="link" className="h-auto p-0 text-xs" disabled={busy} onClick={() => onToggle(false)}>
              Désactiver sur cet appareil
            </Button>
          </div>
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
