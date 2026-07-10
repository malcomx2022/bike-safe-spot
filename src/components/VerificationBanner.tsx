import { useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { api, ApiError } from '@/lib/api';
import { MailWarning, X } from 'lucide-react';

const DISMISS_KEY = 'bsc_verif_banner_dismissed';

/**
 * Non-blocking top banner shown while the signed-in user's email is not verified.
 * Offers to resend the confirmation link; dismissible for the session.
 */
export default function VerificationBanner() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem(DISMISS_KEY) === '1');
  const [resending, setResending] = useState(false);

  // Only when logged in and explicitly unverified (undefined = unknown → hide).
  if (!user || user.email_verified !== false || dismissed) return null;

  const dismiss = () => {
    sessionStorage.setItem(DISMISS_KEY, '1');
    setDismissed(true);
  };

  const resend = async () => {
    setResending(true);
    try {
      await api.resendVerification();
      toast({ title: 'Email envoyé', description: 'Un lien de confirmation vient de vous être envoyé.' });
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Une erreur est survenue',
      });
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="bg-yellow-500/10 border-b border-yellow-500/20 text-yellow-800 dark:text-yellow-200">
      <div className="container mx-auto px-4 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <MailWarning className="h-4 w-4 shrink-0" />
        <span>Votre adresse email n'est pas encore confirmée.</span>
        <button
          type="button"
          onClick={resend}
          disabled={resending}
          className="font-medium underline underline-offset-2 disabled:opacity-60"
        >
          {resending ? 'Envoi…' : 'Renvoyer le lien'}
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Masquer"
          className="ml-auto opacity-70 hover:opacity-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
