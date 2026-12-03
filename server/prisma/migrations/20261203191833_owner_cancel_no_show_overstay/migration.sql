-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "cancellation_reason" TEXT,
ADD COLUMN     "cancelled_by" TEXT,
ADD COLUMN     "no_show_at" TIMESTAMP(3),
ADD COLUMN     "overstay_amount" DECIMAL(10,2),
ADD COLUMN     "overstay_hours" INTEGER;
