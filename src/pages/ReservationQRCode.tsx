import { useCallback, useEffect, useState } from 'react';
import { useParams, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Loader2,
  QrCode,
  Key,
  CheckCircle,
  CreditCard,
  CalendarX2,
  MapPin,
  AlertCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { api, ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import {
  paymentStatusClass,
  paymentStatusLabel,
  reservationStatusClass,
  reservationStatusLabel,
} from '@/lib/reservationStatus';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import QRCode from 'qrcode';
import type { ReservationDTO, ValidationCodeDTO } from '@/lib/apiTypes';
import { allowsDeposit } from '@/lib/reservationStatus';

const formatDateTime = (iso: string) => format(new Date(iso), "d MMMM yyyy 'à' HH:mm", { locale: fr });

/**
 * Ce que la réservation permet de faire de son code de dépôt.
 *
 * La page ne testait que `payment_status === 'paid'` : une réservation annulée
 * et déjà remboursée retombait dans la branche « pas encore payée » et se voyait
 * proposer un bouton « Payer ma réservation », pendant que ses propres badges
 * annonçaient « Annulée » et « Remboursé ».
 */
type CodeState = 'available' | 'unpaid' | 'cancelled' | 'finished';

function codeState(reservation: ReservationDTO): CodeState {
  if (reservation.status === 'cancelled') return 'cancelled';
  if (reservation.status === 'completed') return 'finished';
  // Un remboursement partiel ne retire pas le droit de déposer son vélo : le code
  // disparaissait pourtant (lot C). Même règle que le check-in serveur.
  return allowsDeposit(reservation.payment_status) ? 'available' : 'unpaid';
}

export default function ReservationQRCode() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [reservation, setReservation] = useState<ReservationDTO | null>(null);
  const [qrCodeUrl, setQrCodeUrl] = useState<string>('');
  const [validationCode, setValidationCode] = useState<ValidationCodeDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async (reservationId: string) => {
    setLoading(true);
    setLoadError(null);
    try {
      // La page passait par la liste complète des réservations du cycliste pour
      // en retrouver une seule : 55 kio téléchargés pour afficher un code.
      const found = await api.getReservation(reservationId);
      setReservation(found);
      if (codeState(found) !== 'available') {
        setValidationCode(null);
        setQrCodeUrl('');
        return;
      }
      // Le serveur répond 404 quand aucun code n'existe encore : ce n'est pas
      // une panne. Le hook avalait indistinctement les deux et renvoyait `null`,
      // laissant deux squelettes pulser indéfiniment.
      let code: ValidationCodeDTO | null = null;
      try {
        code = await api.getValidationByReservation(reservationId);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
      }
      setValidationCode(code);
      setQrCodeUrl(code ? await QRCode.toDataURL(code.qr_code, { width: 300, margin: 2 }) : '');
    } catch (error) {
      setLoadError(
        error instanceof ApiError ? error.message : 'Impossible de charger votre code de validation.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (id && user) load(id);
  }, [id, user, load]);

  if (authLoading || (loading && user)) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!user) return <Navigate to="/auth" replace />;

  const state = reservation ? codeState(reservation) : null;
  const concierge = reservation?.concierge_services;

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="user" />
      <main id="contenu" className="container mx-auto px-4 py-8 max-w-2xl">
        <Button variant="ghost" onClick={() => navigate('/reservations')} className="mb-6">
          ← Retour aux réservations
        </Button>

        <Card>
          <CardHeader className="text-center">
            <CardTitle as="h1" className="text-2xl">Votre code de validation</CardTitle>
            <CardDescription>
              {state === 'available'
                ? 'Présentez ce QR code ou communiquez le code PIN au propriétaire'
                : state === 'unpaid'
                  ? 'Réglez votre réservation pour obtenir votre code de dépôt'
                  : state === 'cancelled'
                    ? 'Cette réservation a été annulée'
                    : state === 'finished'
                      ? 'Cette réservation est terminée'
                      : 'Chargement de votre réservation'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {loadError ? (
              <div className="text-center py-8 space-y-4">
                <AlertCircle className="w-12 h-12 text-destructive mx-auto" />
                <p className="text-muted-foreground">{loadError}</p>
                <Button variant="outline" onClick={() => id && load(id)}>
                  Réessayer
                </Button>
              </div>
            ) : !reservation ? (
              <div className="flex justify-center py-8">
                <Loader2 className="w-8 h-8 animate-spin" />
              </div>
            ) : (
              <>
                {state === 'cancelled' ? (
                  <div className="text-center py-8 space-y-4">
                    <CalendarX2 className="w-16 h-16 text-muted-foreground mx-auto" />
                    <div>
                      <h2 className="text-xl font-semibold mb-2">Réservation annulée</h2>
                      <p className="text-muted-foreground">
                        Aucun code de dépôt n'est délivré pour une réservation annulée.
                      </p>
                    </div>
                    <Button variant="outline" onClick={() => navigate('/')}>
                      Réserver à nouveau
                    </Button>
                  </div>
                ) : state === 'finished' ? (
                  <div className="text-center py-8 space-y-4">
                    <CheckCircle className="w-16 h-16 text-bike-green mx-auto" />
                    <div>
                      <h2 className="text-xl font-semibold mb-2">Séjour terminé</h2>
                      <p className="text-muted-foreground">
                        Votre vélo a été récupéré ; le code de dépôt n'a plus lieu d'être.
                      </p>
                    </div>
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button variant="outline" onClick={() => navigate(`/receipt/${reservation.id}`)}>
                        Voir le reçu
                      </Button>
                      {reservation.has_review === false && (
                        <Button onClick={() => navigate(`/reservation/${reservation.id}/review`)}>
                          Laisser un avis
                        </Button>
                      )}
                    </div>
                  </div>
                ) : state === 'unpaid' ? (
                  <div className="text-center py-8 space-y-4">
                    <CreditCard className="w-16 h-16 text-muted-foreground mx-auto" />
                    <div>
                      <h2 className="text-xl font-semibold mb-2">Réservation à régler</h2>
                      <p className="text-muted-foreground">
                        Le code de dépôt est délivré une fois la réservation payée.
                      </p>
                    </div>
                    <Button onClick={() => navigate('/payments')}>Payer ma réservation</Button>
                  </div>
                ) : validationCode?.is_validated ? (
                  <div className="text-center py-8">
                    <CheckCircle className="w-16 h-16 text-bike-green mx-auto mb-4" />
                    <h2 className="text-xl font-semibold mb-2">Réservation validée</h2>
                    <p className="text-muted-foreground">
                      Votre accès à la conciergerie a été confirmé
                    </p>
                  </div>
                ) : !validationCode ? (
                  <div className="text-center py-8 space-y-4">
                    <AlertCircle className="w-12 h-12 text-muted-foreground mx-auto" />
                    <p className="text-muted-foreground">
                      Aucun code de dépôt n'est encore disponible pour cette réservation.
                    </p>
                    <Button variant="outline" onClick={() => id && load(id)}>
                      Réessayer
                    </Button>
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
                      <div className="bg-primary/10 px-8 py-6 rounded-lg">
                        <p className="text-5xl font-bold tracking-wider text-center">
                          {validationCode.pin_code}
                        </p>
                      </div>
                    </div>
                  </>
                )}

                {/* Reservation details */}
                <div className="border-t pt-6 space-y-2">
                  <h3 className="font-semibold text-center mb-4">Détails de la réservation</h3>
                  {/* La page n'affichait qu'un identifiant tronqué : impossible de
                      vérifier qu'on présentait le bon code au bon endroit. */}
                  {concierge && (
                    <div className="pb-3 text-center">
                      <p className="font-medium">{concierge.name}</p>
                      <p className="flex items-center justify-center text-sm text-muted-foreground">
                        <MapPin className="h-4 w-4 mr-1 text-bike-blue" />
                        {concierge.address}, {concierge.postal_code} {concierge.city}
                      </p>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <p className="text-muted-foreground">Début</p>
                    <p className="font-medium text-right">{formatDateTime(reservation.start_date)}</p>
                    <p className="text-muted-foreground">Fin</p>
                    <p className="font-medium text-right">{formatDateTime(reservation.end_date)}</p>
                    <p className="text-muted-foreground">Réservation #</p>
                    <p className="font-medium text-right">{reservation.id.slice(0, 8)}</p>
                    <p className="text-muted-foreground">Montant</p>
                    <p className="font-medium text-right">{formatMoney(reservation.total_amount)}</p>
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
              </>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
