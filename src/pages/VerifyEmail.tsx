import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api, ApiError } from '@/lib/api';
import { Loader2, CheckCircle2, XCircle } from 'lucide-react';

type State = 'verifying' | 'success' | 'error';

export default function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [state, setState] = useState<State>('verifying');
  const [message, setMessage] = useState('');
  // Guard against React 18 StrictMode double-invocation consuming the one-time token twice.
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    if (!token) {
      setState('error');
      setMessage('Lien de vérification invalide ou incomplet.');
      return;
    }
    api
      .verifyEmail(token)
      .then(() => {
        setState('success');
        setMessage('Votre adresse email est confirmée. Merci !');
      })
      .catch((err) => {
        setState('error');
        setMessage(err instanceof ApiError ? err.message : 'Une erreur est survenue');
      });
  }, [token]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-bike-green via-background to-bike-blue flex items-center justify-center p-4">
      <Card className="w-full max-w-md shadow-elevated">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl text-center">Vérification de l'email</CardTitle>
          <CardDescription className="text-center">Confirmation de votre adresse</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-center">
          {state === 'verifying' && (
            <div className="flex flex-col items-center gap-3 py-4">
              <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
              <p className="text-sm text-muted-foreground">Vérification en cours…</p>
            </div>
          )}
          {state === 'success' && (
            <div className="flex flex-col items-center gap-3 py-4">
              <CheckCircle2 className="w-10 h-10 text-bike-green" />
              <p className="text-sm">{message}</p>
            </div>
          )}
          {state === 'error' && (
            <div className="flex flex-col items-center gap-3 py-4">
              <XCircle className="w-10 h-10 text-destructive" />
              <p className="text-sm text-destructive">{message}</p>
            </div>
          )}
          <Button asChild className="w-full">
            <Link to="/">Retour à l'accueil</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
