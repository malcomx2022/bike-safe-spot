-- Lot AB : reprises de la part hôte gardées après un remboursement au résultat inconnu,
-- virements inconnus de la base reconnus par un admin (restauration).

-- CreateTable
CREATE TABLE "pending_clawbacks" (
    "id" UUID NOT NULL,
    "reservation_id" UUID NOT NULL,
    "commission_id" UUID NOT NULL,
    "sale" TEXT NOT NULL DEFAULT 'booking',
    "transfer_id" TEXT NOT NULL,
    "reversal_id" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "alerted_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pending_clawbacks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "acknowledged_transfers" (
    "transfer_id" TEXT NOT NULL,
    "payout_ref" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "note" TEXT NOT NULL,
    "acknowledged_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "acknowledged_transfers_pkey" PRIMARY KEY ("transfer_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pending_clawbacks_reversal_id_key" ON "pending_clawbacks"("reversal_id");

-- CreateIndex
CREATE INDEX "pending_clawbacks_status_created_at_idx" ON "pending_clawbacks"("status", "created_at");

-- Statuts fermés (comme les autres tables d'argent, migration db_invariants).
ALTER TABLE "pending_clawbacks" ADD CONSTRAINT "pending_clawbacks_status_check" CHECK ("status" IN ('pending', 'used', 'returned'));
ALTER TABLE "pending_clawbacks" ADD CONSTRAINT "pending_clawbacks_sale_check" CHECK ("sale" IN ('booking', 'overstay'));
