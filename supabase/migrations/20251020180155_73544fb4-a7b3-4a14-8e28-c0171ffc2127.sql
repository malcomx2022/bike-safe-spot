-- Create commission settings table
CREATE TABLE public.commission_settings (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  commission_rate NUMERIC NOT NULL DEFAULT 0.15 CHECK (commission_rate >= 0 AND commission_rate <= 1),
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Create commissions tracking table
CREATE TABLE public.commissions (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  reservation_id UUID NOT NULL REFERENCES public.reservations(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL,
  commission_amount NUMERIC NOT NULL,
  platform_amount NUMERIC NOT NULL,
  owner_payout_amount NUMERIC NOT NULL,
  commission_rate NUMERIC NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  paid_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.commission_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commissions ENABLE ROW LEVEL SECURITY;

-- Commission settings policies (admin only)
CREATE POLICY "Admins can manage commission settings"
ON public.commission_settings
FOR ALL
USING (has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "Anyone can view active commission settings"
ON public.commission_settings
FOR SELECT
USING (is_active = true);

-- Commissions policies
CREATE POLICY "Owners can view their commissions"
ON public.commissions
FOR SELECT
USING (
  auth.uid() = owner_id 
  OR has_role(auth.uid(), 'admin'::app_role)
);

CREATE POLICY "System can insert commissions"
ON public.commissions
FOR INSERT
WITH CHECK (true);

CREATE POLICY "Admins can update commissions"
ON public.commissions
FOR UPDATE
USING (has_role(auth.uid(), 'admin'::app_role));

-- Trigger for updated_at
CREATE TRIGGER update_commission_settings_updated_at
BEFORE UPDATE ON public.commission_settings
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_commissions_updated_at
BEFORE UPDATE ON public.commissions
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();

-- Insert default commission rate (15%)
INSERT INTO public.commission_settings (commission_rate, description, is_active)
VALUES (0.15, 'Taux de commission par défaut de la plateforme', true);