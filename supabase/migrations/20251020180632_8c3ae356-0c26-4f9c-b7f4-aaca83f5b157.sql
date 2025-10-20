-- Create validation codes table
CREATE TABLE public.validation_codes (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  reservation_id UUID NOT NULL REFERENCES public.reservations(id) ON DELETE CASCADE UNIQUE,
  qr_code TEXT NOT NULL UNIQUE,
  pin_code TEXT NOT NULL,
  is_validated BOOLEAN NOT NULL DEFAULT false,
  validated_at TIMESTAMP WITH TIME ZONE,
  validated_by UUID,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.validation_codes ENABLE ROW LEVEL SECURITY;

-- Cyclists can view their own validation codes
CREATE POLICY "Cyclists can view their validation codes"
ON public.validation_codes
FOR SELECT
USING (
  reservation_id IN (
    SELECT id FROM public.reservations WHERE cyclist_id = auth.uid()
  )
  OR validated_by = auth.uid()
  OR has_role(auth.uid(), 'admin'::app_role)
);

-- Owners can view codes for their concierge reservations
CREATE POLICY "Owners can view codes for their concierges"
ON public.validation_codes
FOR SELECT
USING (
  reservation_id IN (
    SELECT r.id FROM public.reservations r
    JOIN public.concierge_services cs ON r.concierge_id = cs.id
    WHERE cs.owner_id = auth.uid()
  )
  OR has_role(auth.uid(), 'admin'::app_role)
);

-- System can insert validation codes
CREATE POLICY "System can insert validation codes"
ON public.validation_codes
FOR INSERT
WITH CHECK (true);

-- Owners can update validation status
CREATE POLICY "Owners can validate codes"
ON public.validation_codes
FOR UPDATE
USING (
  reservation_id IN (
    SELECT r.id FROM public.reservations r
    JOIN public.concierge_services cs ON r.concierge_id = cs.id
    WHERE cs.owner_id = auth.uid()
  )
  OR has_role(auth.uid(), 'admin'::app_role)
);

-- Trigger for updated_at
CREATE TRIGGER update_validation_codes_updated_at
BEFORE UPDATE ON public.validation_codes
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();

-- Function to generate random PIN
CREATE OR REPLACE FUNCTION public.generate_pin_code()
RETURNS TEXT
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN LPAD(FLOOR(RANDOM() * 10000)::TEXT, 4, '0');
END;
$$;