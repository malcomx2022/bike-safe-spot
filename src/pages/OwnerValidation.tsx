import { useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useValidation } from '@/hooks/useValidation';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Loader2, Key, QrCode, CheckCircle } from 'lucide-react';

export default function OwnerValidation() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { validateByPin, validateByQR, loading } = useValidation();
  const [pinInput, setPinInput] = useState('');
  const [qrInput, setQrInput] = useState('');
  const [validating, setValidating] = useState(false);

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
    } finally {
      setValidating(false);
    }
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
      </div>
    </div>
  );
}
