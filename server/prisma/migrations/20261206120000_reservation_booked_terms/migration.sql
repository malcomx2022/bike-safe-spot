-- Lot F : conditions figées à la réservation (tarifs et politique d'annulation).
-- Les réservations existantes prennent les conditions actuelles de leur site.
ALTER TABLE "reservations"
  ADD COLUMN "booked_hourly_rate" DECIMAL(10,2),
  ADD COLUMN "booked_daily_rate" DECIMAL(10,2),
  ADD COLUMN "booked_cancellation_cutoff_hours" INTEGER,
  ADD COLUMN "booked_cancellation_fee_rate" DECIMAL;

UPDATE "reservations" r
SET "booked_hourly_rate" = c."hourly_rate",
    "booked_daily_rate" = c."daily_rate",
    "booked_cancellation_cutoff_hours" = c."cancellation_cutoff_hours",
    "booked_cancellation_fee_rate" = c."cancellation_fee_rate"
FROM "concierge_services" c
WHERE c."id" = r."concierge_id";

ALTER TABLE "reservations"
  ALTER COLUMN "booked_hourly_rate" SET NOT NULL,
  ALTER COLUMN "booked_daily_rate" SET NOT NULL,
  ALTER COLUMN "booked_cancellation_cutoff_hours" SET NOT NULL,
  ALTER COLUMN "booked_cancellation_fee_rate" SET NOT NULL;
