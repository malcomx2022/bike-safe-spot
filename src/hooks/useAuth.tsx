import { useState, useEffect, useCallback, createContext, useContext, ReactNode } from 'react';
import { api, tokenStore, ApiError, type AuthUser, type Profile } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { clearAccessSecrets } from '@/lib/access';
import { currentPushSubscription } from '@/hooks/usePushNotifications';

export type Role = 'cyclist' | 'owner' | 'admin';

interface AuthContextType {
  user: AuthUser | null;
  profile: Profile | null;
  loading: boolean;
  signIn: (email: string, password: string, code?: string) => Promise<{ error: unknown; mfaRequired: boolean }>;
  signUp: (
    email: string,
    password: string,
    fullName: string,
    role: Role,
    acceptTerms: boolean,
    adminCode?: string,
  ) => Promise<{ error: unknown }>;
  signOut: () => Promise<void>;
  /** Accepte la version en vigueur des CGU et met à jour `user`. */
  acceptTerms: (version: string) => Promise<void>;
  /**
   * Lot U : reporte dans la session une modification faite ailleurs (2FA, nom, téléphone).
   * Sans elle, une page quittée puis rouverte relisait l'ancien état (« Activer » la 2FA
   * réapparaissait, un ancien nom pouvait être réenregistré).
   */
  updateSession: (patch: { user?: Partial<AuthUser>; profile?: Profile }) => void;
  userRole: Role | null;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** Lot Z : délais des nouveaux essais de reprise de session après une erreur passagère. */
export const SESSION_RETRY_DELAYS_MS = [3_000, 10_000, 30_000, 60_000];

/** Le serveur refuse la session (jeton invalide, compte suspendu) — pas une panne passagère. */
export const sessionRefused = (error: unknown) =>
  error instanceof ApiError && (error.status === 401 || error.status === 403);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  useEffect(() => {
    // Restore the session from a stored token, if any.
    if (!tokenStore.access) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const restore = () => {
      clearTimeout(timer);
      if (cancelled || !tokenStore.access) return;
      api
        .me()
        .then(({ user, profile }) => {
          if (cancelled) return;
          setUser(user);
          setProfile(profile);
        })
        .catch((error) => {
          if (cancelled) return;
          // Lot Z : seul un refus de la session (401/403 après tentative de refresh) efface le
          // jeton. Une panne réseau, un 5xx (redémarrage du serveur) ou un 429 le gardent et la
          // reprise est retentée : les effacer déconnectait tous ceux qui ouvraient l'app.
          if (sessionRefused(error)) {
            tokenStore.clear();
            setUser(null);
            setProfile(null);
            return;
          }
          const delay = SESSION_RETRY_DELAYS_MS[attempt++];
          if (delay !== undefined) timer = setTimeout(restore, delay);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };
    restore();
    // Retour du réseau : nouvel essai immédiat.
    const onOnline = () => restore();
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  const signIn = async (email: string, password: string, code?: string) => {
    try {
      const res = await api.login(email, password, code);
      tokenStore.set(res.accessToken);
      setUser(res.user);
      setProfile(res.profile);
      toast({ title: 'Connexion réussie', description: 'Bienvenue !' });
      return { error: null, mfaRequired: false };
    } catch (error) {
      // MFA challenge: the caller should prompt for a code and retry (no error toast).
      if (error instanceof ApiError && error.data?.mfa_required) {
        return { error, mfaRequired: true };
      }
      const message = error instanceof ApiError ? error.message : 'Une erreur est survenue lors de la connexion';
      toast({ variant: 'destructive', title: 'Erreur de connexion', description: message });
      return { error, mfaRequired: false };
    }
  };

  const signUp = async (
    email: string,
    password: string,
    fullName: string,
    role: Role,
    acceptTerms: boolean,
    adminCode?: string,
  ) => {
    try {
      const res = await api.signup({ email, password, fullName, role, adminCode, acceptTerms });
      tokenStore.set(res.accessToken);
      setUser(res.user);
      setProfile(res.profile);
      toast({ title: 'Inscription réussie', description: 'Votre compte a été créé avec succès' });
      return { error: null };
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "Une erreur est survenue lors de l'inscription";
      toast({
        variant: 'destructive',
        title: error instanceof ApiError && error.status === 409 ? 'Compte existant' : "Erreur d'inscription",
        description: message,
      });
      return { error };
    }
  };

  const signOut = async () => {
    // Best-effort server-side revocation of the refresh token before clearing local state.
    // Lot W : l'abonnement push de l'appareil est retiré au serveur puis au navigateur —
    // sinon un appareil déconnecté (partagé, perdu) recevait encore les notifications.
    const push = await currentPushSubscription();
    await api.logout(push?.endpoint);
    await push?.unsubscribe().catch(() => undefined);
    tokenStore.clear();
    // Secrets d'accès hors ligne (lot C2) : ils ne survivent pas au compte qui les a reçus.
    clearAccessSecrets();
    setUser(null);
    setProfile(null);
    toast({ title: 'Déconnexion', description: 'À bientôt !' });
  };

  const acceptTerms = async (version: string) => {
    const state = await api.acceptTerms(version);
    setUser((u) => (u ? { ...u, ...state } : u));
  };

  const updateSession = useCallback((patch: { user?: Partial<AuthUser>; profile?: Profile }) => {
    if (patch.user) setUser((u) => (u ? { ...u, ...patch.user } : u));
    if (patch.profile) setProfile(patch.profile);
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, profile, loading, signIn, signUp, signOut, acceptTerms, updateSession, userRole: user?.role ?? null }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
