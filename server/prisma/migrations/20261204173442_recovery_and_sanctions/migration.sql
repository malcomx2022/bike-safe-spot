-- AlterTable
ALTER TABLE "concierge_services" ADD COLUMN     "sanction_notice_at" TIMESTAMP(3),
ADD COLUMN     "sanction_notice_reason" TEXT,
ADD COLUMN     "suspended_until" TIMESTAMP(3),
ADD COLUMN     "suspension_reason" TEXT;

-- AlterTable
ALTER TABLE "host_penalties" ADD COLUMN     "due_at" TIMESTAMP(3),
ADD COLUMN     "formal_notice_at" TIMESTAMP(3),
ADD COLUMN     "invoiced_at" TIMESTAMP(3),
ADD COLUMN     "paid_amount" DECIMAL(10,2),
ADD COLUMN     "paid_at" TIMESTAMP(3),
ADD COLUMN     "payment_intent_id" TEXT;

-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "overstay_formal_notice_at" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "host_penalties_payment_intent_id_key" ON "host_penalties"("payment_intent_id");

-- CreateIndex
CREATE INDEX "host_penalties_status_due_at_idx" ON "host_penalties"("status", "due_at");

