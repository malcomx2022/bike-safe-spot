import { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { api } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { Users, Loader2, TrendingDown, TrendingUp } from 'lucide-react';

interface CapacityManagerProps {
  conciergeId: string;
  currentCapacity: number;
  availableCapacity: number;
  onUpdate?: () => void;
}

export default function CapacityManager({ 
  conciergeId, 
  currentCapacity, 
  availableCapacity,
  onUpdate 
}: CapacityManagerProps) {
  const { toast } = useToast();
  const [newCapacity, setNewCapacity] = useState(availableCapacity);
  const [updating, setUpdating] = useState(false);
  const [realtimeCapacity, setRealtimeCapacity] = useState(availableCapacity);

  useEffect(() => {
    setRealtimeCapacity(availableCapacity);
    setNewCapacity(availableCapacity);
  }, [availableCapacity]);

  useEffect(() => {
    // Fetch the latest concierge capacity (realtime subscription no longer available)
    let active = true;
    (async () => {
      try {
        const concierge = await api.getConcierge(conciergeId);
        if (active && concierge?.available_capacity !== undefined) {
          setRealtimeCapacity(concierge.available_capacity);
          setNewCapacity(concierge.available_capacity);
        }
      } catch {
        // ignore fetch errors; fall back to props
      }
    })();

    return () => {
      active = false;
    };
  }, [conciergeId]);

  const handleUpdateCapacity = async () => {
    if (newCapacity < 0 || newCapacity > currentCapacity) {
      toast({
        variant: "destructive",
        title: "Capacité invalide",
        description: `La capacité doit être entre 0 et ${currentCapacity}`,
      });
      return;
    }

    setUpdating(true);
    try {
      await api.updateCapacity(conciergeId, newCapacity);

      toast({
        title: "Capacité mise à jour",
        description: `${newCapacity} places disponibles`,
      });

      onUpdate?.();
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de mettre à jour la capacité",
      });
    } finally {
      setUpdating(false);
    }
  };

  const occupiedSpaces = currentCapacity - realtimeCapacity;
  const occupancyRate = Math.round((occupiedSpaces / currentCapacity) * 100);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users className="w-5 h-5" />
          Gestion de la capacité
        </CardTitle>
        <CardDescription>
          Gérez les places disponibles en temps réel
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid grid-cols-3 gap-4">
          <div className="text-center">
            <p className="text-sm text-muted-foreground">Capacité totale</p>
            <p className="text-2xl font-bold">{currentCapacity}</p>
          </div>
          <div className="text-center">
            <p className="text-sm text-muted-foreground">Disponibles</p>
            <p className="text-2xl font-bold text-primary">{realtimeCapacity}</p>
          </div>
          <div className="text-center">
            <p className="text-sm text-muted-foreground">Occupées</p>
            <p className="text-2xl font-bold text-destructive">{occupiedSpaces}</p>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex justify-between text-sm">
            <span>Taux d'occupation</span>
            <span className="font-medium">{occupancyRate}%</span>
          </div>
          <div className="h-2 bg-secondary rounded-full overflow-hidden">
            <div 
              className="h-full bg-primary transition-all duration-300"
              style={{ width: `${occupancyRate}%` }}
            />
          </div>
        </div>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="capacity">Ajuster la capacité disponible</Label>
            <div className="flex gap-2">
              <Input
                id="capacity"
                type="number"
                min="0"
                max={currentCapacity}
                value={newCapacity}
                onChange={(e) => setNewCapacity(parseInt(e.target.value) || 0)}
                className="flex-1"
              />
              <Button
                onClick={handleUpdateCapacity}
                disabled={updating || newCapacity === realtimeCapacity}
              >
                {updating ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  'Mettre à jour'
                )}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Ajustez selon les places réellement disponibles
            </p>
          </div>

          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setNewCapacity(0)}
              disabled={updating}
              className="flex-1"
            >
              <TrendingDown className="w-4 h-4 mr-2" />
              Complet
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setNewCapacity(currentCapacity)}
              disabled={updating}
              className="flex-1"
            >
              <TrendingUp className="w-4 h-4 mr-2" />
              Tout disponible
            </Button>
          </div>
        </div>

        {realtimeCapacity === 0 && (
          <Badge variant="destructive" className="w-full justify-center py-2">
            Conciergerie complète - Aucune réservation possible
          </Badge>
        )}
      </CardContent>
    </Card>
  );
}
