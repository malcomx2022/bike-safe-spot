-- AlterTable
ALTER TABLE "host_penalties" ADD COLUMN     "offset_amount" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "host_penalty_offsets" (
    "id" UUID NOT NULL,
    "penalty_id" UUID NOT NULL,
    "payout_id" UUID NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "host_penalty_offsets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "host_penalty_offsets_payout_id_idx" ON "host_penalty_offsets"("payout_id");

-- CreateIndex
CREATE UNIQUE INDEX "host_penalty_offsets_penalty_id_payout_id_key" ON "host_penalty_offsets"("penalty_id", "payout_id");

-- AddForeignKey
ALTER TABLE "host_penalty_offsets" ADD CONSTRAINT "host_penalty_offsets_penalty_id_fkey" FOREIGN KEY ("penalty_id") REFERENCES "host_penalties"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "host_penalty_offsets" ADD CONSTRAINT "host_penalty_offsets_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reprise : avant ce lot, une pénalité se compensait entière sur un seul lot.
-- Rattachée à un lot non versé : sa part est son montant.
UPDATE "host_penalties" SET "offset_amount" = "amount" WHERE "status" = 'pending' AND "payout_id" IS NOT NULL;
-- Déjà compensée : une seule part, sur le lot qui l'a soldée.
INSERT INTO "host_penalty_offsets" ("id", "penalty_id", "payout_id", "amount", "created_at")
SELECT gen_random_uuid(), "id", "payout_id", "amount", COALESCE("settled_at", "updated_at")
FROM "host_penalties" WHERE "status" = 'settled' AND "payout_id" IS NOT NULL;
