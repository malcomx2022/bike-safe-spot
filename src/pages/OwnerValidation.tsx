import QrScanner from "@/components/QrScanner";
import { useState, useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useValidation } from '@/hooks/useValidation';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Loader2, Key, QrCode, CheckCircle, LogOut, Clock } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import type { ReservationDTO } from '@/lib/apiTypes';
import { overstayEstimate } from '@/lib/overstay';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { reservationRates } from '@/lib/bookingTerms';

export default function OwnerValidation() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { validateByPin, validateByQR, checkOut } = useValidation();
  const [pinInput, setPinInput] = useState('');
  const [qrInput, setQrInput] = useState('');
  const [validating, setValidating] = useState(false);
  const [activeReservations, setActiveReservations] = useState<ReservationDTO[]>([]);
  const [loadingReservations, setLoadingReservations] = useState(true);
  const [reservationsError, setReservationsError] = useState<string | null>(null);
  // Un identifiant par ligne : sans cela, un check-out mettait toutes les
  // lignes de la liste en état « en cours ».
  const [checkingOutId, setCheckingOutId] = useState<string | null>(null);

  useEffect(() => {
    if (user && userRole === 'owner') {
      fetchActiveReservations();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, userRole]);

  const fetchActiveReservations = async () => {
    if (!user) return;
    
    setReservationsError(null);
    try {
      // Seules les réservations `in_progress` ont un vélo effectivement déposé :
      // ce sont les seules que le serveur accepte de clôturer. `pending` n'est
      // même pas payée, et `confirmed` n'a pas encore fait l'objet d'un check-in.
      const reservations = await api.listReservations({ scope: 'owner', status: 'in_progress' });
      setActiveReservations(reservations ?? []);
    } catch (error) {
      setReservationsError(
        error instanceof ApiError ? error.message : 'Impossible de charger les réservations en cours.',
      );
    } finally {
      setLoadingReservations(false);
    }
  };

  if (authLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!user || userRole !== 'owner') {
    return <Navigate to="/" replace />;
  }

  const handlePinValidation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinInput.trim()) return;

    setValidating(true);
    try {
      // Lot U : un code refusé (faute de frappe, réseau) reste dans le champ pour être corrigé.
      if (!(await validateByPin(pinInput))) return;
      setPinInput('');
      await fetchActiveReservations();
    } finally {
      setValidating(false);
    }
  };

  const handleQRValidation = async (e: React.FormEvent) => {
    e.preventDefault();
    await validateQr(qrInput);
  };

  /** Saisi ou lu à la caméra : même validation. */
  const validateQr = async (value: string) => {
    if (!value.trim()) return;

    setValidating(true);
    try {
      if (!(await validateByQR(value))) return;
      setQrInput('');
      await fetchActiveReservations();
    } finally {
      setValidating(false);
    }
  };

  const handleCheckOut = async (reservationId: string) => {
    setCheckingOutId(reservationId);
    try {
      await checkOut(reservationId);
      await fetchActiveReservations();
    } finally {
      setCheckingOutId(null);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <main id="contenu" className="container mx-auto px-4 py-8 max-w-2xl">
        <div className="mb-8 text-center">
          <h1 className="text-4xl font-bold mb-2">Valider une réservation</h1>
          <p className="text-muted-foreground">
            Scannez le QR code ou entrez le code PIN du cycliste
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Validation d'accès</CardTitle>
            <CardDescription>
              Choisissez une méthode de validation
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="pin" className="w-full">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="pin" className="flex items-center gap-2">
                  <Key className="w-4 h-4" />
                  Code PIN
                </TabsTrigger>
                <TabsTrigger value="qr" className="flex items-center gap-2">
                  <QrCode className="w-4 h-4" />
                  QR Code
                </TabsTrigger>
              </TabsList>

              <TabsContent value="pin" className="space-y-4 mt-6">
                <form onSubmit={handlePinValidation} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="pin">Code PIN (4 chiffres)</Label>
                    <Input
                      id="pin"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{4}"
                      maxLength={4}
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="0000"
                      className="text-2xl text-center tracking-widest"
                      disabled={validating}
                    />
                  </div>
                  <Button 
                    type="submit" 
                    className="w-full"
                    disabled={pinInput.length !== 4 || validating}
                  >
                    {validating ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Validation...
                      </>
                    ) : (
                      <>
                        <CheckCircle className="w-4 h-4 mr-2" />
                        Valider le code PIN
                      </>
                    )}
                  </Button>
                </form>
              </TabsContent>

              <TabsContent value="qr" className="space-y-4 mt-6">
                <form onSubmit={handleQRValidation} className="space-y-4">
                  <QrScanner disabled={validating} onDetected={validateQr} />
                  <div className="space-y-2">
                    <Label htmlFor="qr">Code QR scanné</Label>
                    <Input
                      id="qr"
                      type="text"
                      value={qrInput}
                      onChange={(e) => setQrInput(e.target.value)}
                      placeholder="BIKE-xxxxx-xxxx-xxxxx"
                      disabled={validating}
                    />
                    <p className="text-xs text-muted-foreground">
                      Ou collez le code lu par un autre scanner
                    </p>
                  </div>
                  <Button 
                    type="submit" 
                    className="w-full"
                    disabled={!qrInput.trim() || validating}
                  >
                    {validating ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Validation...
                      </>
                    ) : (
                      <>
                        <CheckCircle className="w-4 h-4 mr-2" />
                        Valider le QR code
                      </>
                    )}
                  </Button>
                </form>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>

        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Instructions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>• Demandez au cycliste de présenter son QR code ou son code PIN</p>
            <p>• Scannez le QR code avec votre appareil ou entrez le code PIN manuellement</p>
            <p>• Une fois validé, le cycliste pourra accéder à votre conciergerie</p>
            <p>• Chaque code ne peut être utilisé qu'une seule fois</p>
            <p>• Une réservation non payée ne peut pas être validée</p>
          </CardContent>
        </Card>

        {/* Active Reservations for Check-out */}
        <Card className="mt-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <LogOut className="w-5 h-5" />
              Vélos déposés — check-out
            </CardTitle>
            <CardDescription>
              Les réservations en cours, prêtes à être clôturées
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loadingReservations ? (
              <div className="flex justify-center py-8">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
            ) : reservationsError ? (
              <div className="text-center py-8 space-y-4">
                <p className="text-muted-foreground">{reservationsError}</p>
                <Button variant="outline" onClick={fetchActiveReservations}>
                  Réessayer
                </Button>
              </div>
            ) : activeReservations.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">
                Aucun vélo actuellement déposé
              </p>
            ) : (
              <div className="space-y-4">
                {activeReservations.map((reservation) => {
                  // Tarifs figés à la réservation (lot F) : ceux que le serveur appliquera.
                  const rates = reservationRates(reservation);
                  const hourlyRate = rates.hourly;
                  const late = overstayEstimate(reservation, rates);
                  const busy = checkingOutId === reservation.id;

                  return (
                    <div 
                      key={reservation.id}
                      className="border rounded-lg p-4 space-y-3"
                    >
                      <div className="flex justify-between items-start gap-3">
                        <div className="space-y-1">
                          <p className="font-medium">
                            {reservation.profiles?.full_name ?? 'Cycliste'}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {reservation.concierge_services?.name ?? 'Conciergerie'}
                          </p>
                        </div>
                        {late && (
                          <div className="flex items-center gap-1 text-destructive text-sm">
                            <Clock className="w-4 h-4" />
                            <span className="font-medium">
                              +{Math.floor(late.minutes / 60)}h{String(late.minutes % 60).padStart(2, '0')}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-sm">
                        <div>
                          <p className="text-muted-foreground">Début</p>
                          <p className="font-medium">
                            {format(new Date(reservation.start_date), 'Pp', { locale: fr })}
                          </p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Fin prévue</p>
                          <p className="font-medium">
                            {format(new Date(reservation.end_date), 'Pp', { locale: fr })}
                          </p>
                        </div>
                      </div>

                      {late && late.amount > 0 && (
                        <div className="bg-destructive/10 border border-destructive/20 rounded-md p-3">
                          <p className="text-sm font-medium text-destructive">
                            Dépassement : {formatMoney(late.amount)} à régler par le cycliste,
                            en plus du montant déjà payé
                          </p>
                          <p className="text-xs text-muted-foreground mt-1">
                            {late.hours} h entamée{late.hours > 1 ? 's' : ''} × {formatMoney(hourlyRate)}
                            {late.capped ? ' (plafonné)' : ''}. Rendez le vélo dans tous les cas : le
                            cycliste règle ce montant en ligne après le check-out, et votre part
                            rejoint vos reversements une fois payée.
                          </p>
                        </div>
                      )}
                      {late && late.amount === 0 && (
                        <p className="text-xs text-muted-foreground">
                          {reservation.pass_id
                            ? "Période de pass : aucun dépassement facturé."
                            : "Retard dans les 15 minutes de tolérance : aucun dépassement dû."}
                        </p>
                      )}

                      <Button
                        onClick={() => handleCheckOut(reservation.id)}
                        disabled={busy}
                        className="w-full"
                        variant={late && late.amount > 0 ? "destructive" : "default"}
                      >
                        {busy ? (
                          <>
                            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                            Check-out...
                          </>
                        ) : (
                          <>
                            <LogOut className="w-4 h-4 mr-2" />
                            Effectuer le check-out
                          </>
                        )}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
