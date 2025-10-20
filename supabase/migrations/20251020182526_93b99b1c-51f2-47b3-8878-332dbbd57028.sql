-- Create reviews table
CREATE TABLE public.reviews (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  reservation_id UUID NOT NULL REFERENCES public.reservations(id) ON DELETE CASCADE UNIQUE,
  concierge_id UUID NOT NULL REFERENCES public.concierge_services(id) ON DELETE CASCADE,
  cyclist_id UUID NOT NULL,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Create index for faster queries
CREATE INDEX idx_reviews_concierge_id ON public.reviews(concierge_id);
CREATE INDEX idx_reviews_cyclist_id ON public.reviews(cyclist_id);

-- Enable RLS
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;

-- Cyclists can create reviews for their completed reservations
CREATE POLICY "Cyclists can create reviews for completed reservations"
ON public.reviews
FOR INSERT
WITH CHECK (
  auth.uid() = cyclist_id 
  AND EXISTS (
    SELECT 1 FROM public.reservations 
    WHERE id = reservation_id 
    AND cyclist_id = auth.uid()
    AND status = 'completed'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.reviews 
    WHERE reservation_id = reviews.reservation_id
  )
);

-- Cyclists can update their own reviews
CREATE POLICY "Cyclists can update their own reviews"
ON public.reviews
FOR UPDATE
USING (auth.uid() = cyclist_id);

-- Everyone can view reviews
CREATE POLICY "Anyone can view reviews"
ON public.reviews
FOR SELECT
USING (true);

-- Cyclists can delete their own reviews
CREATE POLICY "Cyclists can delete their own reviews"
ON public.reviews
FOR DELETE
USING (auth.uid() = cyclist_id OR has_role(auth.uid(), 'admin'::app_role));

-- Trigger for updated_at
CREATE TRIGGER update_reviews_updated_at
BEFORE UPDATE ON public.reviews
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();

-- Function to calculate average rating for a concierge
CREATE OR REPLACE FUNCTION public.get_concierge_average_rating(concierge_uuid UUID)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(ROUND(AVG(rating)::numeric, 1), 0)
  FROM public.reviews
  WHERE concierge_id = concierge_uuid;
$$;

-- Function to get total review count for a concierge
CREATE OR REPLACE FUNCTION public.get_concierge_review_count(concierge_uuid UUID)
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COUNT(*)::INTEGER
  FROM public.reviews
  WHERE concierge_id = concierge_uuid;
$$;