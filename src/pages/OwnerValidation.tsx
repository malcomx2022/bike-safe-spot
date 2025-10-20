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
import { supabase } from '@/integrations/supabase/client';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';

interface ActiveReservation {
  id: string;
  cyclist_id: string;
  start_date: string;
  end_date: string;
  total_amount: number;
  profiles: {
    full_name: string;
    email: string;
  };
  concierge_services: {
    name: string;
    hourly_rate: number;
  };
}

export default function OwnerValidation() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { validateByPin, validateByQR, checkOut, loading } = useValidation();
  const [pinInput, setPinInput] = useState('');
  const [qrInput, setQrInput] = useState('');
  const [validating, setValidating] = useState(false);
  const [activeReservations, setActiveReservations] = useState<ActiveReservation[]>([]);
  const [loadingReservations, setLoadingReservations] = useState(true);

  useEffect(() => {
    if (user && userRole === 'owner') {
      fetchActiveReservations();
    }
  }, [user, userRole]);

  const fetchActiveReservations = async () => {
    if (!user) return;
    
    try {
      // Get owner's concierge services
      const { data: concierges, error: conciergeError } = await supabase
        .from('concierge_services')
        .select('id')
        .eq('owner_id', user.id);

      if (conciergeError) throw conciergeError;

      const conciergeIds = concierges?.map(c => c.id) || [];

      if (conciergeIds.length === 0) {
        setActiveReservations([]);
        return;
      }

      // Get active reservations (confirmed or pending, not completed or cancelled)
      const { data: reservations, error: reservationsError } = await supabase
        .from('reservations')
        .select(`
          id,
          cyclist_id,
          start_date,
          end_date,
          total_amount,
          profiles!reservations_cyclist_id_fkey (
            full_name,
            email
          ),
          concierge_services!inner (
            name,
            hourly_rate
          )
        `)
        .in('concierge_id', conciergeIds)
        .in('status', ['confirmed', 'pending'])
        .order('start_date', { ascending: true });

      if (reservationsError) throw reservationsError;

      setActiveReservations(reservations as unknown as ActiveReservation[] || []);
    } catch (error) {
      console.error('Error fetching active reservations:', error);
    } finally {
      setLoadingReservations(false);
    }
  };

  if (authLoading || loading) {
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
      await validateByPin(pinInput);
      setPinInput('');
    } finally {
      setValidating(false);
    }
  };

  const handleQRValidation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qrInput.trim()) return;

    setValidating(true);
    try {
      await validateByQR(qrInput);
      setQrInput('');
      await fetchActiveReservations();
    } finally {
      setValidating(false);
    }
  };

  const handleCheckOut = async (reservationId: string) => {
    setValidating(true);
    try {
      await checkOut(reservationId);
      await fetchActiveReservations();
    } finally {
      setValidating(false);
    }
  };

  const calculateOvertime = (endDate: string) => {
    const now = new Date();
    const end = new Date(endDate);
    if (now <= end) return null;
    
    const overtimeMs = now.getTime() - end.getTime();
    const overtimeMinutes = Math.floor(overtimeMs / (1000 * 60));
    return overtimeMinutes;
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <div className="container mx-auto px-4 py-8 max-w-2xl">
        <div className="mb-8 text-center">
          <h1 className="text-4xl font-bold mb-2">Valider une Réservation</h1>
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
                      Utilisez un scanner QR pour capturer le code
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
          </CardContent>
        </Card>

        {/* Active Reservations for Check-out */}
        <Card className="mt-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <LogOut className="w-5 h-5" />
              Réservations actives - Check-out
            </CardTitle>
            <CardDescription>
              Gérez les départs et calculez les surcoûts éventuels
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loadingReservations ? (
              <div className="flex justify-center py-8">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
            ) : activeReservations.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">
                Aucune réservation active
              </p>
            ) : (
              <div className="space-y-4">
                {activeReservations.map((reservation) => {
                  const overtime = calculateOvertime(reservation.end_date);
                  const isOvertime = overtime && overtime > 15;
                  
                  return (
                    <div 
                      key={reservation.id}
                      className="border rounded-lg p-4 space-y-3"
                    >
                      <div className="flex justify-between items-start">
                        <div className="space-y-1">
                          <p className="font-medium">
                            {reservation.profiles.full_name}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {reservation.concierge_services.name}
                          </p>
                        </div>
                        {isOvertime && (
                          <div className="flex items-center gap-1 text-destructive text-sm">
                            <Clock className="w-4 h-4" />
                            <span className="font-medium">
                              +{Math.floor(overtime / 60)}h{overtime % 60}min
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

                      {isOvertime && (
                        <div className="bg-destructive/10 border border-destructive/20 rounded-md p-3">
                          <p className="text-sm font-medium text-destructive">
                            Dépassement d'horaire détecté
                          </p>
                          <p className="text-xs text-muted-foreground mt-1">
                            Surcoût estimé: {(Math.ceil(overtime / 60) * Number(reservation.concierge_services.hourly_rate)).toFixed(2)}€
                          </p>
                        </div>
                      )}

                      <Button
                        onClick={() => handleCheckOut(reservation.id)}
                        disabled={validating}
                        className="w-full"
                        variant={isOvertime ? "destructive" : "default"}
                      >
                        {validating ? (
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
      </div>
    </div>
  );
}
