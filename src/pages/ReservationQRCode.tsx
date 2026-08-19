import { useEffect, useState } from 'react';
import { useParams, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useReservations } from '@/hooks/useReservations';
import { useValidation } from '@/hooks/useValidation';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2, QrCode, Key, CheckCircle, CreditCard } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  paymentStatusClass,
  paymentStatusLabel,
  reservationStatusClass,
  reservationStatusLabel,
} from '@/lib/reservationStatus';
import QRCode from 'qrcode';
import type { ValidationCodeDTO } from '@/lib/apiTypes';

export default function ReservationQRCode() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, userRole, loading: authLoading } = useAuth();
  const { reservations, loading: reservationsLoading } = useReservations();
  const { getValidationByReservation } = useValidation();
  const [qrCodeUrl, setQrCodeUrl] = useState<string>('');
  const [validationCode, setValidationCode] = useState<ValidationCodeDTO | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (id && !reservationsLoading) {
      loadValidationCode();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, reservationsLoading]);

  const loadValidationCode = async () => {
    if (!id) return;
    
    try {
      const code = await getValidationByReservation(id);
      if (code) {
        setValidationCode(code);
        const url = await QRCode.toDataURL(code.qr_code, {
          width: 300,
          margin: 2,
        });
        setQrCodeUrl(url);
      }
    } catch (error) {
      console.error('Error loading validation code:', error);
    } finally {
      setLoading(false);
    }
  };

  if (authLoading || reservationsLoading || loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/auth" replace />;
  }

  const reservation = reservations.find(r => r.id === id);

  if (!reservation || reservation.cyclist_id !== user.id) {
    return <Navigate to="/reservations" replace />;
  }

  // Le serveur refuse le check-in d'une réservation impayée : n'affichons pas
  // un code de dépôt qui ne pourrait pas être validé.
  const isPaid = reservation.payment_status === 'paid';

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="user" />
      <div className="container mx-auto px-4 py-8 max-w-2xl">
        <Button 
          variant="ghost" 
          onClick={() => navigate('/reservations')}
          className="mb-6"
        >
          ← Retour aux réservations
        </Button>

        <Card>
          <CardHeader className="text-center">
            <CardTitle className="text-2xl">Votre code de validation</CardTitle>
            <CardDescription>
              {isPaid
                ? 'Présentez ce QR code ou communiquez le code PIN au propriétaire'
                : 'Réglez votre réservation pour obtenir votre code de dépôt'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {!isPaid ? (
              <div className="text-center py-8 space-y-4">
                <CreditCard className="w-16 h-16 text-muted-foreground mx-auto" />
                <div>
                  <h3 className="text-xl font-semibold mb-2">Réservation à régler</h3>
                  <p className="text-muted-foreground">
                    Le code de dépôt est délivré une fois la réservation payée.
                  </p>
                </div>
                <Button onClick={() => navigate('/payments')}>Payer ma réservation</Button>
              </div>
            ) : validationCode?.is_validated ? (
              <div className="text-center py-8">
                <CheckCircle className="w-16 h-16 text-green-500 mx-auto mb-4" />
                <h3 className="text-xl font-semibold mb-2">Réservation validée</h3>
                <p className="text-muted-foreground">
                  Votre accès à la conciergerie a été confirmé
                </p>
              </div>
            ) : (
              <>
                {/* QR Code */}
                <div className="flex flex-col items-center space-y-4">
                  <div className="flex items-center space-x-2 text-muted-foreground">
                    <QrCode className="w-5 h-5" />
                    <span className="font-medium">Scanner le QR Code</span>
                  </div>
                  {qrCodeUrl ? (
                    <div className="bg-white p-4 rounded-lg shadow-sm">
                      <img src={qrCodeUrl} alt="QR Code" className="w-full max-w-xs" />
                    </div>
                  ) : (
                    <div className="w-64 h-64 bg-muted animate-pulse rounded-lg" />
                  )}
                </div>

                {/* Separator */}
                <div className="relative">
                  <div className="absolute inset-0 flex items-center">
                    <span className="w-full border-t" />
                  </div>
                  <div className="relative flex justify-center text-xs uppercase">
                    <span className="bg-background px-2 text-muted-foreground">ou</span>
                  </div>
                </div>

                {/* PIN Code */}
                <div className="flex flex-col items-center space-y-4">
                  <div className="flex items-center space-x-2 text-muted-foreground">
                    <Key className="w-5 h-5" />
                    <span className="font-medium">Code PIN</span>
                  </div>
                  {validationCode ? (
                    <div className="bg-primary/10 px-8 py-6 rounded-lg">
                      <p className="text-5xl font-bold tracking-wider text-center">
                        {validationCode.pin_code}
                      </p>
                    </div>
                  ) : (
                    <div className="w-48 h-20 bg-muted animate-pulse rounded-lg" />
                  )}
                </div>
              </>
            )}

            {/* Reservation details */}
            <div className="border-t pt-6 space-y-2">
              <h3 className="font-semibold text-center mb-4">Détails de la réservation</h3>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <p className="text-muted-foreground">Réservation #</p>
                <p className="font-medium text-right">{reservation.id.slice(0, 8)}</p>
                <p className="text-muted-foreground">Montant</p>
                <p className="font-medium text-right">{Number(reservation.total_amount).toFixed(2)} €</p>
                <p className="text-muted-foreground">Statut</p>
                <div className="flex justify-end">
                  <Badge variant="outline" className={reservationStatusClass(reservation.status)}>
                    {reservationStatusLabel(reservation.status)}
                  </Badge>
                </div>
                <p className="text-muted-foreground">Paiement</p>
                <div className="flex justify-end">
                  <Badge variant="outline" className={paymentStatusClass(reservation.payment_status)}>
                    {paymentStatusLabel(reservation.payment_status)}
                  </Badge>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
