import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { z } from 'zod';

export interface ValidationCode {
  id: string;
  reservation_id: string;
  qr_code: string;
  pin_code: string;
  is_validated: boolean;
  validated_at: string | null;
  validated_by: string | null;
  created_at: string;
}

const pinSchema = z.string().length(4).regex(/^\d{4}$/, { message: 'Le code PIN doit contenir 4 chiffres' });

export function useValidation() {
  const [loading] = useState(false);
  const { toast } = useToast();

  const validateByPin = async (pinCode: string) => {
    try {
      const validatedPin = pinSchema.parse(pinCode.trim());
      const code = await api.checkInByPin(validatedPin);
      toast({
        title: 'Validation réussie',
        description: 'Le cycliste peut maintenant accéder à la conciergerie',
      });
      return code;
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        toast({ variant: 'destructive', title: 'Code invalide', description: error.errors[0].message });
      } else {
        toast({
          variant: 'destructive',
          title: 'Code invalide',
          description: error instanceof ApiError ? error.message : 'Impossible de valider le code',
        });
      }
      return null;
    }
  };

  const validateByQR = async (qrCode: string) => {
    try {
      const trimmedQr = qrCode.trim();
      if (!trimmedQr || trimmedQr.length > 200) {
        toast({ variant: 'destructive', title: 'Code invalide', description: 'Format de QR code invalide' });
        return null;
      }
      const code = await api.checkInByQr(trimmedQr);
      toast({
        title: 'Validation réussie',
        description: 'Le cycliste peut maintenant accéder à la conciergerie',
      });
      return code;
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'Code invalide',
        description: error instanceof ApiError ? error.message : 'Impossible de valider le code',
      });
      return null;
    }
  };

  const getValidationByReservation = async (reservationId: string) => {
    try {
      return await api.getValidationByReservation(reservationId);
    } catch {
      return null;
    }
  };

  const checkOut = async (reservationId: string) => {
    try {
      const result = await api.checkOut(reservationId);
      toast({
        title: 'Check-out réussi',
        description:
          result.surcharge > 0
            ? `Surcoût de ${result.surcharge.toFixed(2)}€ appliqué pour dépassement d'horaire`
            : 'La réservation est maintenant terminée',
      });
      return result;
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : "Impossible d'effectuer le check-out",
      });
      return null;
    }
  };

  return {
    validationCodes: [] as ValidationCode[],
    loading,
    validateByPin,
    validateByQR,
    getValidationByReservation,
    checkOut,
    refetch: async () => {},
  };
}
