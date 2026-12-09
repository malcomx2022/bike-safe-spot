import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { api, ApiError, tokenStore, type NotificationPrefs } from "@/lib/api";
import PushNotificationsCard from "@/components/PushNotificationsCard";
import { resyncPushSubscription } from "@/hooks/usePushNotifications";
import OrganizationInvitationsCard from "@/components/OrganizationInvitationsCard";
import HostInfoCard from "@/components/HostInfoCard";
import InsuranceCard from "@/components/InsuranceCard";
import { passwordSchema, PASSWORD_HINT } from "@/lib/password";
import { useAuth } from "@/hooks/useAuth";
import { roleLabel, receivesOwnerNotifications } from "@/lib/roles";
import { useToast } from "@/hooks/use-toast";
import QRCode from "qrcode";
import { FULL_NAME_MAX } from '@/lib/profileFields';

// `ownerOnly` : le serveur n'envoie cette notification qu'au propriétaire de la
// conciergerie réservée — l'interrupteur n'aurait aucun effet pour un cycliste.
const NOTIF_LABELS: { key: keyof NotificationPrefs; label: string; hint: string; ownerOnly?: boolean }[] = [
  { key: "payment_receipt", label: "Reçu de paiement", hint: "Confirmation et reçu PDF après un paiement." },
  { key: "reservation_reminder", label: "Rappel de réservation", hint: "Rappel avant le début d'une réservation." },
  {
    key: "new_reservation",
    label: "Nouvelle réservation",
    hint: "Alerte à chaque réservation de vos conciergeries.",
    ownerOnly: true,
  },
  {
    key: "concierge_decision",
    label: "Validation d'une conciergerie",
    hint: "Approbation ou refus d'une de vos fiches, avec le motif.",
    ownerOnly: true,
  },
];

export default function Profile() {
  const { user, profile, userRole, loading: authLoading, signOut, updateSession } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  // Page privée : sans session il n'y a rien à afficher.
  useEffect(() => {
    if (!authLoading && !user) navigate('/auth');
  }, [user, authLoading, navigate]);

  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");

  const downloadMyData = async () => {
    setExporting(true);
    try {
      const data = await api.exportMyData();
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "mes-donnees-bikeconciergerie.json";
      // Le lien doit être dans le document et l'URL révoquée après le clic :
      // certains navigateurs ignorent un lien détaché ou une URL déjà libérée.
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Export impossible",
        description: error instanceof ApiError ? error.message : "Une erreur est survenue",
      });
    } finally {
      setExporting(false);
    }
  };

  const deleteMyAccount = async () => {
    setDeleting(true);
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
      setDeleting(false);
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
  const [notifPrefsFailed, setNotifPrefsFailed] = useState(false);
  // MFA (2FA) state
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disableCode, setDisableCode] = useState("");
  // Mot de passe du compte, exigé pour activer comme pour désactiver la 2FA.
  const [mfaPassword, setMfaPassword] = useState("");

  useEffect(() => {
    setMfaEnabled(Boolean(user?.mfa_enabled));
  }, [user?.mfa_enabled]);

  // Un échec laissait « Chargement… » à l'écran indéfiniment.
  const loadNotifPrefs = () => {
    setNotifPrefsFailed(false);
    api
      .getNotificationPrefs()
      .then(setNotifPrefs)
      .catch(() => {
        setNotifPrefs(null);
        setNotifPrefsFailed(true);
      });
  };
  useEffect(() => {
    if (!user) return;
    loadNotifPrefs();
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
      const { recovery_codes } = await api.mfaEnable(mfaCode.trim(), mfaPassword);
      // Le rendu teste `recoveryCodes` avant `mfaEnabled` : les codes de secours, que l'API
      // ne redonne jamais, restent affichés jusqu'à « J'ai noté mes codes ». La session est mise
      // à jour tout de suite (lot U) : une page quittée puis rouverte ne repropose plus « Activer ».
      setRecoveryCodes(recovery_codes);
      setMfaEnabled(true);
      updateSession({ user: { mfa_enabled: true } });
      setMfaSetup(null);
      setMfaCode("");
      setMfaPassword("");
      toast({
        title: "2FA activée",
        description: "Conservez vos codes de secours en lieu sûr. Vos autres appareils ont été déconnectés.",
      });
    } catch (error) {
      toast({ variant: "destructive", title: "Activation refusée", description: error instanceof ApiError ? error.message : "Une erreur est survenue" });
    } finally {
      setMfaBusy(false);
    }
  };

  const copyRecoveryCodes = async () => {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      toast({ title: "Codes copiés" });
    } catch {
      toast({
        variant: "destructive",
        title: "Copie impossible",
        description: "Copiez les codes manuellement ou téléchargez-les.",
      });
    }
  };

  const downloadRecoveryCodes = () => {
    if (!recoveryCodes) return;
    const content = [
      "Codes de secours BikeConciergerie",
      `Compte : ${user?.email ?? ""}`,
      "",
      "Chaque code n'est utilisable qu'une fois, en remplacement du code de l'application.",
      "",
      ...recoveryCodes,
      "",
    ].join("\n");
    const url = URL.createObjectURL(new Blob([content], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "codes-secours-bikeconciergerie.txt";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const acknowledgeRecoveryCodes = () => {
    setRecoveryCodes(null);
  };

  const disableMfa = async () => {
    setMfaBusy(true);
    try {
      await api.mfaDisable(disableCode.trim(), mfaPassword);
      setMfaEnabled(false);
      updateSession({ user: { mfa_enabled: false } });
      setDisableCode("");
      setMfaPassword("");
      toast({ title: "2FA désactivée", description: "Vos autres appareils ont été déconnectés." });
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
    // Le serveur exige 2 caractères minimum et renvoie le message zod brut,
    // en anglais : on valide ici pour afficher une erreur compréhensible.
    if (fullName.trim().length < 2 || fullName.trim().length > FULL_NAME_MAX) {
      toast({
        variant: "destructive",
        title: "Nom invalide",
        description: `Votre nom complet doit contenir entre 2 et ${FULL_NAME_MAX} caractères.`,
      });
      return;
    }
    setSaving(true);
    try {
      const updated = await api.updateMyProfile({ full_name: fullName.trim(), phone });
      updateSession({ profile: updated });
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
      toast({ variant: "destructive", title: "Mot de passe trop faible", description: parsed.error.issues[0].message });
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
      // Lot W : les notifications push du compte sont parties avec les sessions ; cet
      // appareil réinscrit la sienne.
      await resyncPushSubscription();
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
      <main id="contenu" className="max-w-2xl mx-auto p-6 space-y-6">
        <h1 className="text-3xl font-bold">Mon profil</h1>

        <Card>
          <CardHeader>
            <CardTitle>Informations</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label htmlFor="profile-email">Email</Label>
              <Input id="profile-email" value={user?.email || ""} disabled />
              <p className="text-xs text-muted-foreground mt-1">
                L'adresse email ne peut pas être modifiée ici : contactez le support.
              </p>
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
              <Label id="profile-role-label">Rôle</Label>
              <div className="mt-1" aria-labelledby="profile-role-label">
                <Badge>{roleLabel(userRole)}</Badge>
              </div>
            </div>
            <div>
              <Label htmlFor="profile-name">Nom complet</Label>
              <Input id="profile-name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="profile-phone">Téléphone</Label>
              <Input
                id="profile-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+33 6 12 34 56 78"
              />
            </div>
            <div>
              <Button onClick={save} disabled={saving}>{saving ? "Sauvegarde…" : "Enregistrer"}</Button>
            </div>
          </CardContent>
        </Card>

        <OrganizationInvitationsCard />

        {/* Lot AL (D1, D3) : exigés pour que les fiches de l'hôte soient approuvées. */}
        {userRole === "owner" && (
          <>
            <HostInfoCard />
            <InsuranceCard />
          </>
        )}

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
            {notifPrefsFailed ? (
              <div className="flex flex-wrap items-center gap-3" role="alert">
                <p className="text-sm text-destructive">Impossible de charger vos préférences.</p>
                <Button variant="outline" size="sm" onClick={loadNotifPrefs}>
                  Réessayer
                </Button>
              </div>
            ) : !notifPrefs ? (
              <p className="text-sm text-muted-foreground">Chargement…</p>
            ) : (
              NOTIF_LABELS.filter(
                ({ ownerOnly }) => !ownerOnly || receivesOwnerNotifications(userRole),
              ).map(({ key, label, hint }) => (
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
            {/* Ordre significatif : les codes de secours priment sur l'état
                « activée ». L'API ne les renvoie qu'une fois, à l'activation. */}
            {recoveryCodes ? (
              <div className="space-y-3">
                <p className="text-sm font-medium text-bike-green">
                  2FA activée. Conservez vos codes de secours :
                </p>
                <div className="grid grid-cols-2 gap-2 font-mono text-sm bg-secondary/50 rounded-lg p-3">
                  {recoveryCodes.map((c) => (
                    <span key={c}>{c}</span>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  Chaque code n'est utilisable qu'une fois, en remplacement du code de
                  l'application. Ils ne seront plus affichés ensuite.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={copyRecoveryCodes}>
                    Copier
                  </Button>
                  <Button variant="outline" onClick={downloadRecoveryCodes}>
                    Télécharger
                  </Button>
                  <Button onClick={acknowledgeRecoveryCodes}>J'ai noté mes codes</Button>
                </div>
              </div>
            ) : mfaEnabled ? (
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
                  <Label htmlFor="mfa-disable-password">Désactiver : votre mot de passe, puis un code</Label>
                  <Input
                    id="mfa-disable-password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Mot de passe"
                    value={mfaPassword}
                    onChange={(e) => setMfaPassword(e.target.value)}
                  />
                  <div className="flex gap-2">
                    <Input
                      id="mfa-disable"
                      aria-label="Code 2FA ou de secours"
                      placeholder="Code 2FA ou de secours"
                      value={disableCode}
                      onChange={(e) => setDisableCode(e.target.value)}
                    />
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="destructive" disabled={mfaBusy || !disableCode.trim() || !mfaPassword}>
                          Désactiver
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Désactiver la double authentification ?</AlertDialogTitle>
                          <AlertDialogDescription>
                            Votre compte ne sera plus protégé que par votre mot de passe, et vos
                            codes de secours actuels seront invalidés.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Conserver la 2FA</AlertDialogCancel>
                          <AlertDialogAction onClick={disableMfa}>Désactiver</AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </div>
              </>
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
                <div className="space-y-2">
                  <Label htmlFor="mfa-enable-password">Votre mot de passe</Label>
                  <Input
                    id="mfa-enable-password"
                    type="password"
                    autoComplete="current-password"
                    value={mfaPassword}
                    onChange={(e) => setMfaPassword(e.target.value)}
                  />
                </div>
                <div className="flex gap-2">
                  <Input
                    inputMode="numeric"
                    aria-label="Code à 6 chiffres"
                    placeholder="Code à 6 chiffres"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                  />
                  <Button onClick={confirmMfa} disabled={mfaBusy || mfaCode.trim().length < 6 || !mfaPassword}>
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
                {!user?.email_verified && (
                  <p role="status" className="text-sm text-yellow-700">
                    Confirmez d’abord votre adresse email (section « Informations ») pour activer la 2FA.
                  </p>
                )}
                <Button onClick={startMfaSetup} disabled={mfaBusy || !user?.email_verified}>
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
              <Button variant="outline" onClick={downloadMyData} disabled={exporting}>
                {exporting ? "Préparation…" : "Télécharger mes données"}
              </Button>
            </div>

            <div className="space-y-2 rounded-md border border-destructive/40 p-4">
              <p className="font-medium text-destructive">Supprimer mon compte</p>
              <p className="text-sm text-muted-foreground">
                Vos informations personnelles sont effacées définitivement. Les pièces
                comptables obligatoires (paiements, commissions) sont conservées sous forme
                anonymisée. La suppression est impossible tant qu'une réservation est en cours.
              </p>
              {userRole === "owner" && (
                <p className="text-sm text-muted-foreground">
                  Vos conciergeries sont fermées : leur nom, leur adresse et leurs photos sont
                  retirés du site, sauf celles qu'un autre propriétaire de votre organisation
                  reprend. Votre identité reste conservée à part, sans être publiée, le temps
                  exigé par la loi (6 mois pour la vérification des professionnels, 10 ans pour
                  la comptabilité).
                </p>
              )}
              <Label htmlFor="delete-password">Confirmez avec votre mot de passe</Label>
              <Input
                id="delete-password"
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
              />
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="destructive" disabled={deleting || deletePassword.length === 0}>
                    {deleting ? "Suppression…" : "Supprimer définitivement mon compte"}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Supprimer définitivement votre compte ?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Cette action est irréversible. Vos informations personnelles sont
                      effacées ; les pièces comptables obligatoires sont conservées sous
                      forme anonymisée.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Conserver mon compte</AlertDialogCancel>
                    <AlertDialogAction onClick={deleteMyAccount}>
                      Supprimer mon compte
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
