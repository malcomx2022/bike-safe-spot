import { useEffect, useState } from "react";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { api, ApiError, tokenStore, type NotificationPrefs } from "@/lib/api";
import { passwordSchema, PASSWORD_HINT } from "@/lib/password";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";

const NOTIF_LABELS: { key: keyof NotificationPrefs; label: string; hint: string }[] = [
  { key: "payment_receipt", label: "Reçu de paiement", hint: "Confirmation et reçu PDF après un paiement." },
  { key: "reservation_reminder", label: "Rappel de réservation", hint: "Rappel avant le début d'une réservation." },
  { key: "new_reservation", label: "Nouvelle réservation (propriétaire)", hint: "Alerte à chaque réservation de vos conciergeries." },
];

export default function Profile() {
  const { user, profile, userRole, signOut } = useAuth();
  const { toast } = useToast();
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [resending, setResending] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs | null>(null);

  useEffect(() => {
    if (!user) return;
    api.getNotificationPrefs().then(setNotifPrefs).catch(() => setNotifPrefs(null));
  }, [user]);

  const toggleNotif = async (key: keyof NotificationPrefs, value: boolean) => {
    const previous = notifPrefs;
    setNotifPrefs((p) => (p ? { ...p, [key]: value } : p)); // optimistic
    try {
      const updated = await api.updateNotificationPrefs({ [key]: value });
      setNotifPrefs(updated);
    } catch (error) {
      setNotifPrefs(previous); // revert
      toast({
        variant: "destructive",
        title: "Erreur",
        description: error instanceof ApiError ? error.message : "Impossible de mettre à jour la préférence",
      });
    }
  };

  useEffect(() => {
    (async () => {
      if (!user) return;
      if (profile) {
        setFullName(profile.full_name || "");
        setPhone(profile.phone || "");
        return;
      }
      try {
        const data = await api.getProfile(user.id);
        if (data) {
          setFullName(data.full_name || "");
          setPhone(data.phone || "");
        }
      } catch {
        // ignore load failure
      }
    })();
  }, [user, profile]);

  const save = async () => {
    if (!user) return;
    setSaving(true);
    try {
      await api.updateMyProfile({ full_name: fullName, phone });
      toast({ title: "Profil mis à jour" });
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "Une erreur est survenue";
      toast({ variant: "destructive", title: "Erreur", description: message });
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async () => {
    const parsed = passwordSchema.safeParse(newPassword);
    if (!parsed.success) {
      toast({ variant: "destructive", title: "Mot de passe trop faible", description: parsed.error.errors[0].message });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({ variant: "destructive", title: "Erreur", description: "Les mots de passe ne correspondent pas" });
      return;
    }
    setChangingPassword(true);
    try {
      const res = await api.changePassword(currentPassword, newPassword);
      // The server revoked all sessions and returned a fresh one — persist it.
      tokenStore.set(res.accessToken, res.refreshToken);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast({ title: "Mot de passe modifié", description: "Vos autres sessions ont été déconnectées." });
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "Une erreur est survenue";
      toast({ variant: "destructive", title: "Erreur", description: message });
    } finally {
      setChangingPassword(false);
    }
  };

  const resendVerification = async () => {
    setResending(true);
    try {
      await api.resendVerification();
      toast({ title: "Email envoyé", description: "Un lien de confirmation vient de vous être envoyé." });
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "Une erreur est survenue";
      toast({ variant: "destructive", title: "Erreur", description: message });
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={userRole || "user"} />
      <div className="max-w-2xl mx-auto p-6 space-y-6">
        <h1 className="text-3xl font-bold">Mon profil</h1>

        <Card>
          <CardHeader>
            <CardTitle>Informations</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label>Email</Label>
              <Input value={user?.email || ""} disabled />
              <div className="mt-2">
                {user?.email_verified ? (
                  <Badge variant="outline" className="bg-bike-green/10 text-bike-green border-bike-green/20">
                    Email vérifié
                  </Badge>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="bg-yellow-500/10 text-yellow-700 border-yellow-500/20">
                      Email non vérifié
                    </Badge>
                    <Button variant="link" size="sm" className="h-auto p-0" onClick={resendVerification} disabled={resending}>
                      {resending ? "Envoi…" : "Renvoyer le lien"}
                    </Button>
                  </div>
                )}
              </div>
            </div>
            <div>
              <Label>Rôle</Label>
              <div className="mt-1"><Badge>{userRole}</Badge></div>
            </div>
            <div>
              <Label>Nom complet</Label>
              <Input value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </div>
            <div>
              <Label>Téléphone</Label>
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+33 6 12 34 56 78" />
            </div>
            <div className="flex gap-2">
              <Button onClick={save} disabled={saving}>{saving ? "Sauvegarde…" : "Enregistrer"}</Button>
              <Button variant="outline" onClick={signOut}>Se déconnecter</Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Sécurité — mot de passe</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label htmlFor="current-password">Mot de passe actuel</Label>
              <Input
                id="current-password"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
              />
            </div>
            <div>
              <Label htmlFor="new-password">Nouveau mot de passe</Label>
              <Input
                id="new-password"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
              />
              <p className="text-xs text-muted-foreground mt-1">{PASSWORD_HINT}</p>
            </div>
            <div>
              <Label htmlFor="confirm-password">Confirmer le nouveau mot de passe</Label>
              <Input
                id="confirm-password"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Modifier votre mot de passe déconnectera vos autres appareils.
            </p>
            <Button
              onClick={changePassword}
              disabled={changingPassword || !currentPassword || !newPassword || !confirmPassword}
            >
              {changingPassword ? "Modification…" : "Modifier le mot de passe"}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Préférences de notification</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {!notifPrefs ? (
              <p className="text-sm text-muted-foreground">Chargement…</p>
            ) : (
              NOTIF_LABELS.map(({ key, label, hint }) => (
                <div key={key} className="flex items-start justify-between gap-4">
                  <div>
                    <Label htmlFor={`notif-${key}`} className="font-medium">
                      {label}
                    </Label>
                    <p className="text-xs text-muted-foreground">{hint}</p>
                  </div>
                  <Switch
                    id={`notif-${key}`}
                    checked={notifPrefs[key]}
                    onCheckedChange={(v) => toggleNotif(key, v)}
                  />
                </div>
              ))
            )}
            <p className="text-xs text-muted-foreground">
              Les emails de sécurité (vérification, réinitialisation de mot de passe) sont toujours envoyés.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
