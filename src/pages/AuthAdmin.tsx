import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Checkbox } from '@/components/ui/checkbox';
import { ShieldCheckIcon } from '@heroicons/react/24/outline';
import { z } from 'zod';

const adminSignupSchema = z.object({
  fullName: z.string().min(2, 'Le nom doit contenir au moins 2 caractères'),
  email: z.string().email('Email invalide'),
  password: z.string().min(8, 'Le mot de passe doit contenir au moins 8 caractères'),
  confirmPassword: z.string(),
  adminCode: z.string().min(8, 'Code admin requis'),
  acceptTerms: z.literal(true, {
    errorMap: () => ({ message: 'Vous devez accepter les CGU et la politique de confidentialité' }),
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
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
      }
    } catch (error) {
      if (error instanceof z.ZodError) {
        const fieldErrors: Record<string, string> = {};
        error.errors.forEach((err) => {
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
    <div className="min-h-screen bg-gradient-to-br from-bike-green via-background to-bike-blue flex items-center justify-center p-4">
      <Card className="w-full max-w-md shadow-elevated border-2 border-bike-orange">
        <CardHeader className="space-y-1">
          <div className="flex items-center justify-center mb-4">
            <div className="w-12 h-12 bg-gradient-to-br from-bike-orange to-destructive rounded-lg flex items-center justify-center">
              <ShieldCheckIcon className="w-8 h-8 text-white" />
            </div>
          </div>
          <CardTitle className="text-2xl text-center">Inscription Administrateur</CardTitle>
          <CardDescription className="text-center">
            Accès réservé aux administrateurs autorisés
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Alert className="mb-4 border-bike-orange bg-bike-orange/10">
            <ShieldCheckIcon className="h-4 w-4 text-bike-orange" />
            <AlertDescription className="text-sm">
              Cette page est réservée aux administrateurs. Un code d'accès valide est requis.
            </AlertDescription>
          </Alert>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="admin-code">Code administrateur *</Label>
              <Input
                id="admin-code"
                type="password"
                placeholder="Entrez votre code admin"
                value={adminCode}
                onChange={(e) => setAdminCode(e.target.value)}
                required
                className="border-bike-orange/30 focus:border-bike-orange"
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
              <Input
                id="admin-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              {errors.password && (
                <p className="text-sm text-destructive">{errors.password}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="admin-confirm-password">Confirmer le mot de passe</Label>
              <Input
                id="admin-confirm-password"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
              {errors.confirmPassword && (
                <p className="text-sm text-destructive">{errors.confirmPassword}</p>
              )}
            </div>

            <Button type="submit" className="w-full bg-bike-orange hover:bg-bike-orange/90" disabled={loading}>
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
        </CardContent>
      </Card>
    </div>
  );
};

export default AuthAdmin;
