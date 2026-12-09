import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Checkbox } from '@/components/ui/checkbox';
import { PasswordInput } from '@/components/PasswordInput';
import { ShieldCheckIcon } from '@heroicons/react/24/outline';
import { AlertCircle, Loader2 } from 'lucide-react';
import { z } from 'zod';
import { api, ApiError } from '@/lib/api';
import { passwordSchema, PASSWORD_HINT } from '@/lib/password';
import { FULL_NAME_MAX } from '@/lib/profileFields';

const adminSignupSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Le nom doit contenir au moins 2 caractères')
    .max(FULL_NAME_MAX, `Le nom doit contenir au plus ${FULL_NAME_MAX} caractères`),
  email: z.string().email('Email invalide'),
  // Le formulaire ne vérifiait que la longueur, là où le serveur impose aussi
  // minuscule, majuscule et chiffre : « motdepasse » passait le client pour
  // revenir en 400. Le module partagé est la seule source de vérité.
  password: passwordSchema,
  confirmPassword: z.string(),
  adminCode: z.string().min(8, 'Code admin requis'),
  acceptTerms: z.literal(true, {
    error: 'Vous devez certifier avoir 18 ans ou plus et accepter les CGU et la politique de confidentialité',
  }),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Les mots de passe ne correspondent pas",
  path: ["confirmPassword"],
});

const AuthAdmin = () => {
  const navigate = useNavigate();
  const { user, signUp } = useAuth();
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  // `null` tant qu'on ne sait pas : le serveur désactive l'inscription
  // administrateur en production par défaut, et la page laissait remplir tout
  // le formulaire pour finir sur un 403 affiché en toast fugace.
  const [signupEnabled, setSignupEnabled] = useState<boolean | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [adminCode, setAdminCode] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);

  useEffect(() => {
    if (user) {
      navigate('/');
    }
  }, [user, navigate]);

  useEffect(() => {
    api
      .authConfig()
      .then((c) => setSignupEnabled(c.admin_signup_enabled))
      // Un échec de la sonde ne doit pas condamner la page : on laisse le
      // formulaire, le serveur reste seul juge à la soumission.
      .catch(() => setSignupEnabled(true));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setFormError(null);
    setLoading(true);

    try {
      const validated = adminSignupSchema.parse({
        fullName,
        email,
        password,
        confirmPassword,
        adminCode,
        acceptTerms,
      });

      // The admin code is now validated server-side (see server /api/auth/signup).
      const { error } = await signUp(
        validated.email,
        validated.password,
        validated.fullName,
        'admin',
        validated.acceptTerms,
        validated.adminCode,
      );

      if (!error) {
        navigate('/');
      } else {
        setFormError(
          error instanceof ApiError ? error.message : "Une erreur est survenue lors de l'inscription",
        );
      }
    } catch (error) {
      if (error instanceof z.ZodError) {
        const fieldErrors: Record<string, string> = {};
        error.issues.forEach((err) => {
          if (err.path[0]) {
            fieldErrors[err.path[0].toString()] = err.message;
          }
        });
        setErrors(fieldErrors);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    // Lot O : comme `Auth.tsx`, la page sans menu est elle-même le contenu principal.
    <main id="contenu" className="min-h-screen bg-nuit-atelier flex items-center justify-center p-4">
      <Card className="w-full max-w-md shadow-elevated overflow-hidden">
        {/* Bande réfléchissante : la zone admin est un moment de sécurité, et c'est
            le seul de cet écran — la DA en autorise une, jamais deux. */}
        <div className="bande-reflechissante" aria-hidden="true" />
        <CardHeader className="space-y-1">
          <div className="flex items-center justify-center mb-4">
            <div className="w-12 h-12 bg-nuit-atelier rounded-lg flex items-center justify-center">
              <ShieldCheckIcon className="w-8 h-8 text-white" />
            </div>
          </div>
          <CardTitle as="h1" className="text-2xl text-center">Inscription Administrateur</CardTitle>
          <CardDescription className="text-center">
            Accès réservé aux administrateurs autorisés
          </CardDescription>
        </CardHeader>
        <CardContent>
          {signupEnabled === null ? (
            <div className="flex justify-center py-10">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : !signupEnabled ? (
            <div className="space-y-4">
              <Alert className="border-border bg-muted">
                <ShieldCheckIcon className="h-4 w-4 text-foreground" />
                <AlertDescription className="text-sm">
                  L'inscription administrateur est désactivée sur ce serveur. Les comptes
                  administrateurs sont créés hors ligne par l'équipe technique.
                </AlertDescription>
              </Alert>
              <Button variant="outline" className="w-full" onClick={() => navigate('/auth')}>
                Retour à la connexion
              </Button>
            </div>
          ) : (
            <>
              <Alert className="mb-4 border-border bg-muted">
                <ShieldCheckIcon className="h-4 w-4 text-foreground" />
                <AlertDescription className="text-sm">
                  Cette page est réservée aux administrateurs. Un code d'accès valide est requis.
                </AlertDescription>
              </Alert>

              <form onSubmit={handleSubmit} className="space-y-4">
                {formError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                  >
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="admin-code">Code administrateur *</Label>
                  <PasswordInput
                    id="admin-code"
                    autoComplete="off"
                    placeholder="Entrez votre code admin"
                    value={adminCode}
                    onChange={(e) => setAdminCode(e.target.value)}
                    required
                  />
                  {errors.adminCode && (
                    <p className="text-sm text-destructive">{errors.adminCode}</p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="admin-name">Nom complet</Label>
                  <Input
                    id="admin-name"
                    type="text"
                    autoComplete="name"
                    placeholder="Jean Dupont"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                  />
                  {errors.fullName && (
                    <p className="text-sm text-destructive">{errors.fullName}</p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="admin-email">Email</Label>
                  <Input
                    id="admin-email"
                    type="email"
                    autoComplete="username"
                    placeholder="admin@bikeconciergerie.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                  {errors.email && (
                    <p className="text-sm text-destructive">{errors.email}</p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="admin-password">Mot de passe</Label>
                  <PasswordInput
                    id="admin-password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  {errors.password ? (
                    <p className="text-sm text-destructive">{errors.password}</p>
                  ) : (
                    <p className="text-xs text-muted-foreground">{PASSWORD_HINT}</p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="admin-confirm-password">Confirmer le mot de passe</Label>
                  <PasswordInput
                    id="admin-confirm-password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                  />
                  {errors.confirmPassword && (
                    <p className="text-sm text-destructive">{errors.confirmPassword}</p>
                  )}
                </div>

                {/* Le schéma exigeait `acceptTerms: true` sans que la case existe
                    dans le formulaire : la validation échouait systématiquement,
                    et son message n'était rendu nulle part. Aucune inscription
                    administrateur n'était possible depuis cette page. */}
                <div className="space-y-2">
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id="admin-terms"
                      checked={acceptTerms}
                      onCheckedChange={(checked) => setAcceptTerms(checked === true)}
                    />
                    <Label htmlFor="admin-terms" className="text-sm font-normal leading-snug">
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
                  {loading ? 'Création du compte...' : "Créer le compte administrateur"}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => navigate('/auth')}
                >
                  Retour à la connexion
                </Button>
              </form>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
};

export default AuthAdmin;
