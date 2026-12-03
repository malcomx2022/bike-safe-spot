-- Encaissement du dépassement : vente séparée de la réservation.
-- AlterTable
ALTER TABLE "commissions" ADD COLUMN     "overstay_reservation_id" UUID,
ALTER COLUMN "reservation_id" DROP NOT NULL;

-- Une commission porte soit la vente d'une réservation, soit celle de son dépassement.
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_one_sale_check"
  CHECK (("reservation_id" IS NULL) <> ("overstay_reservation_id" IS NULL));

-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "overstay_paid_at" TIMESTAMP(3),
ADD COLUMN     "overstay_payment_intent_id" TEXT,
ADD COLUMN     "overstay_status" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "commissions_overstay_reservation_id_key" ON "commissions"("overstay_reservation_id");

-- AddForeignKey
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_overstay_reservation_id_fkey" FOREIGN KEY ("overstay_reservation_id") REFERENCES "reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
