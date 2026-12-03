import { useMemo, useState } from 'react';
// `/pure` avoids auto-injecting the Stripe.js script on every page load; it is
// only fetched when loadStripe() is actually called (i.e. when this dialog opens).
import { loadStripe } from '@stripe/stripe-js/pure';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Loader2, CreditCard } from 'lucide-react';

interface StripePaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clientSecret: string;
  publishableKey: string;
  amountLabel: string;
  /** Ce qui est payé ; par défaut, une réservation. */
  description?: string;
  /** Called once Stripe confirms the card payment succeeded. */
  onPaid: () => Promise<void> | void;
}

function CheckoutForm({ amountLabel, onPaid }: { amountLabel: string; onPaid: StripePaymentDialogProps['onPaid'] }) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements) return;
    setSubmitting(true);
    setError(null);

    const { error, paymentIntent } = await stripe.confirmPayment({
      elements,
      redirect: 'if_required',
    });

    if (error) {
      setError(error.message ?? 'Le paiement a échoué');
      setSubmitting(false);
      return;
    }
    if (paymentIntent && paymentIntent.status === 'succeeded') {
      await onPaid();
      return;
    }
    setError("Le paiement n'a pas pu être confirmé");
    setSubmitting(false);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <PaymentElement />
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full" disabled={!stripe || submitting}>
        {submitting ? (
          <>
            <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Traitement…
          </>
        ) : (
          <>
            <CreditCard className="w-4 h-4 mr-2" /> Payer {amountLabel}
          </>
        )}
      </Button>
    </form>
  );
}

export function StripePaymentDialog({
  open,
  onOpenChange,
  clientSecret,
  publishableKey,
  amountLabel,
  description = 'Réglez votre réservation par carte bancaire via Stripe.',
  onPaid,
}: StripePaymentDialogProps) {
  const stripePromise = useMemo(() => loadStripe(publishableKey), [publishableKey]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Paiement sécurisé</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {clientSecret && (
          <Elements stripe={stripePromise} options={{ clientSecret, appearance: { theme: 'stripe' } }}>
            <CheckoutForm amountLabel={amountLabel} onPaid={onPaid} />
          </Elements>
        )}
      </DialogContent>
    </Dialog>
  );
}
