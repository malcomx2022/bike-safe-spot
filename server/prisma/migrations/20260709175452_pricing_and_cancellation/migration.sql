-- AlterTable
ALTER TABLE "concierge_services" ADD COLUMN     "cancellation_cutoff_hours" INTEGER NOT NULL DEFAULT 24,
ADD COLUMN     "cancellation_fee_rate" DECIMAL NOT NULL DEFAULT 0,
ADD COLUMN     "monthly_rate" DECIMAL(10,2),
ADD COLUMN     "weekly_rate" DECIMAL(10,2);
