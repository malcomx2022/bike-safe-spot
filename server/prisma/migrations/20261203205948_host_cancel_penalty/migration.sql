-- AlterTable
ALTER TABLE "payouts" ADD COLUMN     "penalty_amount" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "host_penalties" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "reservation_id" UUID NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "payout_id" UUID,
    "settled_at" TIMESTAMP(3),
    "waived_at" TIMESTAMP(3),
    "waived_by" UUID,
    "waive_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "host_penalties_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "host_penalties_reservation_id_key" ON "host_penalties"("reservation_id");

-- CreateIndex
CREATE INDEX "host_penalties_owner_id_status_idx" ON "host_penalties"("owner_id", "status");

-- CreateIndex
CREATE INDEX "host_penalties_payout_id_idx" ON "host_penalties"("payout_id");

-- AddForeignKey
ALTER TABLE "host_penalties" ADD CONSTRAINT "host_penalties_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "host_penalties" ADD CONSTRAINT "host_penalties_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "host_penalties" ADD CONSTRAINT "host_penalties_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "payouts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
