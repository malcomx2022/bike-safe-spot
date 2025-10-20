import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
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

const pinSchema = z.string().length(4).regex(/^\d{4}$/, { message: "Le code PIN doit contenir 4 chiffres" });

export function useValidation() {
  const [validationCodes, setValidationCodes] = useState<ValidationCode[]>([]);
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  useEffect(() => {
    fetchValidationCodes();
  }, []);

  const fetchValidationCodes = async () => {
    try {
      const { data, error } = await supabase
        .from('validation_codes')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      setValidationCodes(data || []);
    } catch (error: any) {
      console.error('Error fetching validation codes:', error);
    } finally {
      setLoading(false);
    }
  };

  const createValidationCode = async (reservationId: string) => {
    try {
      const pinCode = Math.floor(1000 + Math.random() * 9000).toString();
      const qrCode = `BIKE-${reservationId}-${pinCode}-${Date.now()}`;

      const { data, error } = await supabase
        .from('validation_codes')
        .insert({
          reservation_id: reservationId,
          qr_code: qrCode,
          pin_code: pinCode,
        })
        .select()
        .single();

      if (error) throw error;
      
      await fetchValidationCodes();
      return data;
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de créer le code de validation",
      });
      throw error;
    }
  };

  const validateByPin = async (pinCode: string) => {
    try {
      // Validate input
      const validatedPin = pinSchema.parse(pinCode.trim());

      const { data: validationCode, error: fetchError } = await supabase
        .from('validation_codes')
        .select('*')
        .eq('pin_code', validatedPin)
        .eq('is_validated', false)
        .single();

      if (fetchError || !validationCode) {
        toast({
          variant: "destructive",
          title: "Code invalide",
          description: "Code PIN introuvable ou déjà utilisé",
        });
        return null;
      }

      const { data: user } = await supabase.auth.getUser();
      
      const { error: updateError } = await supabase
        .from('validation_codes')
        .update({
          is_validated: true,
          validated_at: new Date().toISOString(),
          validated_by: user.user?.id,
        })
        .eq('id', validationCode.id);

      if (updateError) throw updateError;

      toast({
        title: "Validation réussie",
        description: "Le cycliste peut maintenant accéder à la conciergerie",
      });

      await fetchValidationCodes();
      return validationCode;
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        toast({
          variant: "destructive",
          title: "Code invalide",
          description: error.errors[0].message,
        });
      } else {
        toast({
          variant: "destructive",
          title: "Erreur",
          description: "Impossible de valider le code",
        });
      }
      return null;
    }
  };

  const validateByQR = async (qrCode: string) => {
    try {
      // Validate that QR code is not empty and has reasonable length
      const trimmedQr = qrCode.trim();
      if (!trimmedQr || trimmedQr.length > 200) {
        toast({
          variant: "destructive",
          title: "Code invalide",
          description: "Format de QR code invalide",
        });
        return null;
      }

      const { data: validationCode, error: fetchError } = await supabase
        .from('validation_codes')
        .select('*')
        .eq('qr_code', trimmedQr)
        .eq('is_validated', false)
        .single();

      if (fetchError || !validationCode) {
        toast({
          variant: "destructive",
          title: "Code invalide",
          description: "QR code introuvable ou déjà utilisé",
        });
        return null;
      }

      const { data: user } = await supabase.auth.getUser();
      
      const { error: updateError } = await supabase
        .from('validation_codes')
        .update({
          is_validated: true,
          validated_at: new Date().toISOString(),
          validated_by: user.user?.id,
        })
        .eq('id', validationCode.id);

      if (updateError) throw updateError;

      toast({
        title: "Validation réussie",
        description: "Le cycliste peut maintenant accéder à la conciergerie",
      });

      await fetchValidationCodes();
      return validationCode;
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de valider le code",
      });
      return null;
    }
  };

  const getValidationByReservation = async (reservationId: string) => {
    try {
      const { data, error } = await supabase
        .from('validation_codes')
        .select('*')
        .eq('reservation_id', reservationId)
        .single();

      if (error) throw error;
      return data;
    } catch (error: any) {
      return null;
    }
  };

  const checkOut = async (reservationId: string) => {
    try {
      // Get reservation details to calculate surcharge
      const { data: reservation, error: reservationError } = await supabase
        .from('reservations')
        .select('*, concierge_services!inner(*)')
        .eq('id', reservationId)
        .single();

      if (reservationError || !reservation) {
        toast({
          variant: "destructive",
          title: "Erreur",
          description: "Réservation introuvable",
        });
        return null;
      }

      const now = new Date();
      const endDate = new Date(reservation.end_date);
      let surcharge = 0;

      // Calculate surcharge if overtime (more than 15 minutes late)
      if (now > endDate) {
        const overtimeMs = now.getTime() - endDate.getTime();
        const overtimeHours = Math.ceil(overtimeMs / (1000 * 60 * 60));
        
        if (overtimeHours > 0) {
          // @ts-ignore - concierge_services is joined
          const hourlyRate = Number(reservation.concierge_services.hourly_rate);
          surcharge = overtimeHours * hourlyRate;
        }
      }

      // Update reservation to completed
      const { error: updateError } = await supabase
        .from('reservations')
        .update({ 
          status: 'completed',
          total_amount: Number(reservation.total_amount) + surcharge
        })
        .eq('id', reservationId);

      if (updateError) throw updateError;

      toast({
        title: "Check-out réussi",
        description: surcharge > 0 
          ? `Surcoût de ${surcharge.toFixed(2)}€ appliqué pour dépassement d'horaire`
          : "La réservation est maintenant terminée",
      });

      return { success: true, surcharge };
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible d'effectuer le check-out",
      });
      return null;
    }
  };

  return {
    validationCodes,
    loading,
    createValidationCode,
    validateByPin,
    validateByQR,
    getValidationByReservation,
    checkOut,
    refetch: fetchValidationCodes,
  };
}
