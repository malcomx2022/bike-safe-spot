import { useState, useEffect } from 'react';
import { useLocation, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Checkbox } from '@/components/ui/checkbox';
import { PasswordInput } from '@/components/PasswordInput';
import { AlertCircle } from 'lucide-react';
import { z } from 'zod';
import { ApiError } from '@/lib/api';
import { passwordSchema, PASSWORD_HINT } from '@/lib/password';
import { returnPath } from '@/lib/returnPath';
import { FULL_NAME_MAX } from '@/lib/profileFields';

const loginSchema = z.object({
  email: z.string().email('Email invalide'),
  password: z.string().min(1, 'Mot de passe requis'),
});

const signupSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Le nom doit contenir au moins 2 caractères')
    .max(FULL_NAME_MAX, `Le nom doit contenir au plus ${FULL_NAME_MAX} caractères`),
  email: z.string().email('Email invalide'),
  password: passwordSchema,
  confirmPassword: z.string(),
  role: z.enum(['cyclist', 'owner'], {
    error: 'Veuillez sélectionner un type de compte',
  }),
  acceptTerms: z.literal(true, {
    error: 'Vous devez certifier avoir 18 ans ou plus et accepter les CGU et la politique de confidentialité',
  }),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Les mots de passe ne correspondent pas",
  path: ["confirmPassword"],
});

/**
 * Encart d'erreur d'authentification.
 *
 * Les échecs ne passaient que par un toast : verrouillage du compte, suspension,
 * identifiants refusés, email déjà pris — tout s'effaçait au bout de quelques
 * secondes, laissant un formulaire muet. Le serveur distingue précisément ces
 * cas ; l'encart les garde à l'écran jusqu'à la tentative suivante.
 */
function AuthError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
    >
      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

const Auth = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const destination = returnPath(location.state);
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, signIn, signUp } = useAuth();
  // Le bouton « Inscription » de la barre de navigation menait ici sans pouvoir
  // désigner son onglet : il ouvrait le formulaire de connexion.
  const [activeTab, setActiveTab] = useState<'login' | 'signup'>(
    searchParams.get('tab') === 'signup' ? 'signup' : 'login',
  );
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loginError, setLoginError] = useState<string | null>(null);
  const [signupError, setSignupError] = useState<string | null>(null);

  // Login form
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginCode, setLoginCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);

  // Signup form
  const [signupFullName, setSignupFullName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupConfirmPassword, setSignupConfirmPassword] = useState('');
  // Funnel hôtes : la page « Devenir hôte » ouvre l'inscription sur le compte hôte (?role=owner).
  const [signupRole, setSignupRole] = useState<'cyclist' | 'owner'>(
    searchParams.get('role') === 'owner' ? 'owner' : 'cyclist',
  );
  const [signupAcceptTerms, setSignupAcceptTerms] = useState(false);

  // Redirect if already logged in
  useEffect(() => {
    if (user) {
      navigate(destination, { replace: true });
    }
  }, [user, navigate, destination]);

  const selectTab = (tab: 'login' | 'signup') => {
    setActiveTab(tab);
    // `state` gardé : changer d'onglet ne fait pas perdre la page de retour.
    setSearchParams(tab === 'signup' ? { tab: 'signup' } : {}, { replace: true, state: location.state });
  };

  const zodFieldErrors = (error: unknown) => {
    if (!(error instanceof z.ZodError)) return null;
    const fieldErrors: Record<string, string> = {};
    error.issues.forEach((err) => {
      if (err.path[0]) fieldErrors[err.path[0].toString()] = err.message;
    });
    return fieldErrors;
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setLoginError(null);
    setLoading(true);

    try {
      const validated = loginSchema.parse({
        email: loginEmail,
        password: loginPassword,
      });

      const { error, mfaRequired: needsCode } = await signIn(
        validated.email,
        validated.password,
        loginCode.trim() || undefined,
      );

      if (needsCode) {
        // Reveal the code field and let the user submit again (no error shown yet).
        setMfaRequired(true);
        if (loginCode.trim()) setErrors({ code: 'Code de vérification invalide' });
      } else if (!error) {
        navigate(destination, { replace: true });
      } else {
        setLoginError(
          error instanceof ApiError ? error.message : 'Une erreur est survenue lors de la connexion',
        );
        // Le mot de passe restait en clair dans le champ après un refus : le
        // vider évite qu'une seconde tentative renvoie la même saisie fausse.
        setLoginPassword('');
      }
    } catch (error) {
      const fieldErrors = zodFieldErrors(error);
      if (fieldErrors) setErrors(fieldErrors);
    } finally {
      setLoading(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setSignupError(null);
    setLoading(true);

    try {
      const validated = signupSchema.parse({
        fullName: signupFullName,
        email: signupEmail,
        password: signupPassword,
        confirmPassword: signupConfirmPassword,
        role: signupRole,
        acceptTerms: signupAcceptTerms,
      });

      const { error } = await signUp(
        validated.email,
        validated.password,
        validated.fullName,
        validated.role,
        validated.acceptTerms,
      );

      if (!error) {
        navigate(destination, { replace: true });
      } else {
        setSignupError(
          error instanceof ApiError
            ? error.message
            : "Une erreur est survenue lors de l'inscription",
        );
      }
    } catch (error) {
      const fieldErrors = zodFieldErrors(error);
      if (fieldErrors) setErrors(fieldErrors);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main id="contenu" className="min-h-screen bg-background flex items-center justify-center p-4">
      <Card className="w-full max-w-md shadow-elevated">
        <CardHeader className="space-y-1">
          <div className="flex items-center justify-center mb-4">
            <div className="w-12 h-12 bg-nuit-atelier rounded-lg flex items-center justify-center">
              <span className="text-white font-bold text-xl">BC</span>
            </div>
          </div>
          <CardTitle as="h1" className="text-2xl text-center">BikeConciergerie</CardTitle>
          <CardDescription className="text-center">
            Gérez vos réservations de conciergerie vélo
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs value={activeTab} onValueChange={(v) => selectTab(v as 'login' | 'signup')}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="login">Connexion</TabsTrigger>
              <TabsTrigger value="signup">Inscription</TabsTrigger>
            </TabsList>

            <TabsContent value="login">
              <form onSubmit={handleLogin} className="space-y-4">
                <AuthError message={loginError} />
                <div className="space-y-2">
                  <Label htmlFor="login-email">Email</Label>
                  <Input
                    id="login-email"
                    type="email"
                    autoComplete="username"
                    placeholder="votre@email.com"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    required
                  />
                  {errors.email && (
                    <p className="text-sm text-destructive">{errors.email}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="login-password">Mot de passe</Label>
                  {/* Aucun `autocomplete` n'était renseigné ici, alors que la page
                      de réinitialisation le fait : les gestionnaires de mots de
                      passe ne savaient ni remplir, ni proposer d'enregistrer. */}
                  <PasswordInput
                    id="login-password"
                    autoComplete="current-password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    required
                  />
                  {errors.password && (
                    <p className="text-sm text-destructive">{errors.password}</p>
                  )}
                </div>
                {mfaRequired && (
                  <div className="space-y-2">
                    <Label htmlFor="login-code">Code de vérification (2FA)</Label>
                    <Input
                      id="login-code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder="123456 ou code de secours"
                      value={loginCode}
                      onChange={(e) => setLoginCode(e.target.value)}
                      autoFocus
                    />
                    {errors.code && <p className="text-sm text-destructive">{errors.code}</p>}
                    <p className="text-xs text-muted-foreground">
                      Saisissez le code de votre application d'authentification ou un code de secours.
                    </p>
                  </div>
                )}
                <Button type="submit" className="w-full" disabled={loading}>
                  {loading ? 'Connexion...' : mfaRequired ? 'Vérifier' : 'Se connecter'}
                </Button>
                <div className="text-center">
                  <Link to="/forgot-password" className="text-sm text-muted-foreground hover:text-primary underline">
                    Mot de passe oublié ?
                  </Link>
                </div>
              </form>
            </TabsContent>

            <TabsContent value="signup">
              <form onSubmit={handleSignup} className="space-y-4">
                <AuthError message={signupError} />
                <div className="space-y-2">
                  <Label htmlFor="signup-role">Type de compte</Label>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant={signupRole === 'cyclist' ? 'default' : 'outline'}
                      className="w-full"
                      onClick={() => setSignupRole('cyclist')}
                    >
                      Cycliste
                    </Button>
                    <Button
                      type="button"
                      variant={signupRole === 'owner' ? 'default' : 'outline'}
                      className="w-full"
                      onClick={() => setSignupRole('owner')}
                    >
                      Propriétaire
                    </Button>
                  </div>
                  {errors.role && (
                    <p className="text-sm text-destructive">{errors.role}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="signup-name">Nom complet</Label>
                  <Input
                    id="signup-name"
                    type="text"
                    autoComplete="name"
                    placeholder="Jean Dupont"
                    value={signupFullName}
                    onChange={(e) => setSignupFullName(e.target.value)}
                    required
                  />
                  {errors.fullName && (
                    <p className="text-sm text-destructive">{errors.fullName}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="signup-email">Email</Label>
                  <Input
                    id="signup-email"
                    type="email"
                    autoComplete="username"
                    placeholder="votre@email.com"
                    value={signupEmail}
                    onChange={(e) => setSignupEmail(e.target.value)}
                    required
                  />
                  {errors.email && (
                    <p className="text-sm text-destructive">{errors.email}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="signup-password">Mot de passe</Label>
                  <PasswordInput
                    id="signup-password"
                    autoComplete="new-password"
                    value={signupPassword}
                    onChange={(e) => setSignupPassword(e.target.value)}
                    required
                  />
                  {errors.password ? (
                    <p className="text-sm text-destructive">{errors.password}</p>
                  ) : (
                    <p className="text-xs text-muted-foreground">{PASSWORD_HINT}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="signup-confirm-password">Confirmer le mot de passe</Label>
                  <PasswordInput
                    id="signup-confirm-password"
                    autoComplete="new-password"
                    value={signupConfirmPassword}
                    onChange={(e) => setSignupConfirmPassword(e.target.value)}
                    required
                  />
                  {errors.confirmPassword && (
                    <p className="text-sm text-destructive">{errors.confirmPassword}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id="signup-terms"
                      checked={signupAcceptTerms}
                      onCheckedChange={(checked) => setSignupAcceptTerms(checked === true)}
                    />
                    <Label htmlFor="signup-terms" className="text-sm font-normal leading-snug">
                      {/* Lot AK (D6) : majorité déclarée, horodatée avec le consentement (pas de pièce
                          d'identité : la CNIL la jugerait disproportionnée pour ce service). */}
                      Je certifie avoir 18 ans ou plus et j&apos;accepte les{' '}
                      <Link to="/cgu" target="_blank" className="underline">
                        conditions générales d&apos;utilisation
                      </Link>{' '}
                      et la{' '}
                      <Link to="/confidentialite" target="_blank" className="underline">
                        politique de confidentialité
                      </Link>
                      .
                    </Label>
                  </div>
                  {errors.acceptTerms && (
                    <p className="text-sm text-destructive">{errors.acceptTerms}</p>
                  )}
                </div>
                <Button type="submit" className="w-full" disabled={loading}>
                  {loading ? 'Inscription...' : "S'inscrire"}
                </Button>
              </form>
            </TabsContent>
          </Tabs>

          <div className="mt-6 text-center">
            <Button
              variant="link"
              className="text-xs text-muted-foreground hover:text-foreground"
              onClick={() => navigate('/auth/admin')}
            >
              Accès administrateur
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
};

export default Auth;
