-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "stripe_invoice_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "reservations_stripe_invoice_id_key" ON "reservations"("stripe_invoice_id");

