-- Add approval status and available capacity fields to concierge_services
ALTER TABLE public.concierge_services 
ADD COLUMN IF NOT EXISTS approval_status TEXT DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
ADD COLUMN IF NOT EXISTS available_capacity INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS approved_at TIMESTAMP WITH TIME ZONE,
ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES auth.users(id),
ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

-- Update RLS policies to handle approval workflow
DROP POLICY IF EXISTS "Anyone can view active concierge services" ON public.concierge_services;

CREATE POLICY "Anyone can view approved concierge services"
ON public.concierge_services
FOR SELECT
USING (
  (approval_status = 'approved' AND is_active = true) 
  OR (owner_id = auth.uid()) 
  OR has_role(auth.uid(), 'admin'::app_role)
);

-- Initialize available_capacity to match capacity for existing records
UPDATE public.concierge_services
SET available_capacity = capacity
WHERE available_capacity = 0;

-- Create audit log table for capacity changes
CREATE TABLE IF NOT EXISTS public.capacity_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  concierge_id UUID NOT NULL REFERENCES public.concierge_services(id) ON DELETE CASCADE,
  changed_by UUID NOT NULL REFERENCES auth.users(id),
  old_capacity INTEGER NOT NULL,
  new_capacity INTEGER NOT NULL,
  reason TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS on audit log
ALTER TABLE public.capacity_audit_log ENABLE ROW LEVEL SECURITY;

-- RLS policies for audit log
CREATE POLICY "Owners and admins can view audit logs"
ON public.capacity_audit_log
FOR SELECT
USING (
  (concierge_id IN (
    SELECT id FROM concierge_services WHERE owner_id = auth.uid()
  ))
  OR has_role(auth.uid(), 'admin'::app_role)
);

CREATE POLICY "System can insert audit logs"
ON public.capacity_audit_log
FOR INSERT
WITH CHECK (true);

-- Create function to log capacity changes
CREATE OR REPLACE FUNCTION public.log_capacity_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.available_capacity IS DISTINCT FROM NEW.available_capacity THEN
    INSERT INTO public.capacity_audit_log (
      concierge_id,
      changed_by,
      old_capacity,
      new_capacity
    ) VALUES (
      NEW.id,
      auth.uid(),
      OLD.available_capacity,
      NEW.available_capacity
    );
  END IF;
  RETURN NEW;
END;
$$;

-- Create trigger for capacity changes
DROP TRIGGER IF EXISTS log_capacity_change_trigger ON public.concierge_services;
CREATE TRIGGER log_capacity_change_trigger
AFTER UPDATE ON public.concierge_services
FOR EACH ROW
EXECUTE FUNCTION public.log_capacity_change();

-- Enable realtime for capacity updates
ALTER PUBLICATION supabase_realtime ADD TABLE public.concierge_services;