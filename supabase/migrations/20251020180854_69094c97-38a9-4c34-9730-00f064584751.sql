-- Fix security warning: set search_path for generate_pin_code function
DROP FUNCTION IF EXISTS public.generate_pin_code();

CREATE OR REPLACE FUNCTION public.generate_pin_code()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN LPAD(FLOOR(RANDOM() * 10000)::TEXT, 4, '0');
END;
$$;