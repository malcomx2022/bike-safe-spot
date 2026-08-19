import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { api, ApiError, tokenStore, type NotificationPrefs } from "@/lib/api";
import PushNotificationsCard from "@/components/PushNotificationsCard";
import { passwordSchema, PASSWORD_HINT } from "@/lib/password";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import QRCode from "qrcode";

const NOTIF_LABELS: { key: keyof NotificationPrefs; label: string; hint: string }[] = [
  { key: "payment_receipt", label: "Reçu de paiement", hint: "Confirmation et reçu PDF après un paiement." },
  { key: "reservation_reminder", label: "Rappel de réservation", hint: "Rappel avant le début d'une réservation." },
  { key: "new_reservation", label: "Nouvelle réservation (propriétaire)", hint: "Alerte à chaque réservation de vos conciergeries." },
];

export default function Profile() {
  const { user, profile, userRole, loading: authLoading, signOut } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  // Page privée : sans session il n'y a rien à afficher.
  useEffect(() => {
    if (!authLoading && !user) navigate('/auth');
  }, [user, authLoading, navigate]);

  const [gdprBusy, setGdprBusy] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");

  const downloadMyData = async () => {
    setGdprBusy(true);
    try {
      const data = await api.exportMyData();
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "mes-donnees-bikeconciergerie.json";
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Export impossible",
        description: error instanceof ApiError ? error.message : "Une erreur est survenue",
      });
    } finally {
      setGdprBusy(false);
    }
  };

  const deleteMyAccount = async () => {
    if (!window.confirm("Supprimer définitivement votre compte ? Cette action est irréversible.")) {
      return;
    }
    setGdprBusy(true);
    try {
      await api.deleteMyAccount(deletePassword);
      toast({ title: "Compte supprimé", description: "Vos données personnelles ont été effacées." });
      await signOut();
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Suppression impossible",
        description: error instanceof ApiError ? error.message : "Une erreur est survenue",
      });
    } finally {
      setGdprBusy(false);
      setDeletePassword("");
    }
  };
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [resending, setResending] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs | null>(null);
  // MFA (2FA) state
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disableCode, setDisableCode] = useState("");

  useEffect(() => {
    setMfaEnabled(Boolean(user?.mfa_enabled));
  }, [user?.mfa_enabled]);

  useEffect(() => {
    if (!user) return;
    api.getNotificationPrefs().then(setNotifPrefs).catch(() => setNotifPrefs(null));
  }, [user]);

  const startMfaSetup = async () => {
    setMfaBusy(true);
    try {
      const { secret, otpauth_url } = await api.mfaSetup();
      const qr = await QRCode.toDataURL(otpauth_url);
      setMfaSetup({ secret, qr });
      setRecoveryCodes(null);
      setMfaCode("");
    } catch (error) {
      toast({ variant: "destructive", title: "Erreur", description: error instanceof ApiError ? error.message : "Une erreur est survenue" });
    } finally {
      setMfaBusy(false);
    }
  };

  const confirmMfa = async () => {
    setMfaBusy(true);
    try {
      const { recovery_codes } = await api.mfaEnable(mfaCode.trim());
      setRecoveryCodes(recovery_codes);
      setMfaSetup(null);
      setMfaEnabled(true);
      setMfaCode("");
      toast({ title: "2FA activée", description: "Conservez vos codes de secours en lieu sûr." });
    } catch (error) {
      toast({ variant: "destructive", title: "Code invalide", description: error instanceof ApiError ? error.message : "Une erreur est survenue" });
    } finally {
      setMfaBusy(false);
    }
  };

  const disableMfa = async () => {
    setMfaBusy(true);
    try {
      await api.mfaDisable(disableCode.trim());
      setMfaEnabled(false);
      setDisableCode("");
      toast({ title: "2FA désactivée" });
    } catch (error) {
      toast({ variant: "destructive", title: "Erreur", description: error instanceof ApiError ? error.message : "Une erreur est survenue" });
    } finally {
      setMfaBusy(false);
    }
  };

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
      tokenStore.set(res.accessToken);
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

        <PushNotificationsCard />

        <Card>
          <CardHeader>
            <CardTitle>Double authentification (2FA)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {mfaEnabled ? (
              <>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="bg-bike-green/10 text-bike-green border-bike-green/20">
                    Activée
                  </Badge>
                  <span className="text-sm text-muted-foreground">
                    Un code est demandé à chaque connexion.
                  </span>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mfa-disable">Désactiver (saisissez un code)</Label>
                  <div className="flex gap-2">
                    <Input
                      id="mfa-disable"
                      inputMode="numeric"
                      placeholder="Code 2FA ou de secours"
                      value={disableCode}
                      onChange={(e) => setDisableCode(e.target.value)}
                    />
                    <Button variant="destructive" onClick={disableMfa} disabled={mfaBusy || !disableCode.trim()}>
                      Désactiver
                    </Button>
                  </div>
                </div>
              </>
            ) : recoveryCodes ? (
              <div className="space-y-3">
                <p className="text-sm font-medium text-bike-green">2FA activée. Conservez vos codes de secours :</p>
                <div className="grid grid-cols-2 gap-2 font-mono text-sm bg-secondary/50 rounded-lg p-3">
                  {recoveryCodes.map((c) => (
                    <span key={c}>{c}</span>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  Chaque code n'est utilisable qu'une fois, en remplacement du code de l'application.
                </p>
                <Button variant="outline" onClick={() => setRecoveryCodes(null)}>
                  J'ai noté mes codes
                </Button>
              </div>
            ) : mfaSetup ? (
              <div className="space-y-3">
                <p className="text-sm">
                  Scannez ce QR code avec votre application d'authentification (Google Authenticator, Authy…),
                  puis saisissez le code affiché.
                </p>
                <img src={mfaSetup.qr} alt="QR code 2FA" className="w-40 h-40 rounded-lg border bg-white p-2" />
                <p className="text-xs text-muted-foreground">
                  Ou saisie manuelle de la clé : <span className="font-mono break-all">{mfaSetup.secret}</span>
                </p>
                <div className="flex gap-2">
                  <Input
                    inputMode="numeric"
                    placeholder="Code à 6 chiffres"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                  />
                  <Button onClick={confirmMfa} disabled={mfaBusy || mfaCode.trim().length < 6}>
                    Activer
                  </Button>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setMfaSetup(null)}>
                  Annuler
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  Ajoutez une couche de sécurité : un code temporaire sera demandé à la connexion.
                </p>
                <Button onClick={startMfaSetup} disabled={mfaBusy}>
                  {mfaBusy ? "Chargement…" : "Activer la 2FA"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Mes données personnelles</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                Téléchargez l'ensemble des données que nous conservons sur vous (compte,
                réservations, avis, litiges, facturation) au format JSON.
              </p>
              <Button variant="outline" onClick={downloadMyData} disabled={gdprBusy}>
                {gdprBusy ? "Préparation…" : "Télécharger mes données"}
              </Button>
            </div>

            <div className="space-y-2 rounded-md border border-destructive/40 p-4">
              <p className="font-medium text-destructive">Supprimer mon compte</p>
              <p className="text-sm text-muted-foreground">
                Vos informations personnelles sont effacées définitivement. Les pièces
                comptables obligatoires (paiements, commissions) sont conservées sous forme
                anonymisée. La suppression est impossible tant qu'une réservation est en cours.
              </p>
              <Label htmlFor="delete-password">Confirmez avec votre mot de passe</Label>
              <Input
                id="delete-password"
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
              />
              <Button
                variant="destructive"
                disabled={gdprBusy || deletePassword.length === 0}
                onClick={deleteMyAccount}
              >
                Supprimer définitivement mon compte
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
