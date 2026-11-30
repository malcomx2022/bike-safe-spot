-- AlterTable
ALTER TABLE "passes" ADD COLUMN     "access_revoked_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "access_entries" (
    "id" UUID NOT NULL,
    "pass_id" UUID NOT NULL,
    "concierge_id" UUID NOT NULL,
    "verified_by" UUID,
    "method" TEXT NOT NULL,
    "offline" BOOLEAN NOT NULL DEFAULT false,
    "totp_counter" INTEGER NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "access_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "access_entries_concierge_id_occurred_at_idx" ON "access_entries"("concierge_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "access_entries_pass_id_totp_counter_key" ON "access_entries"("pass_id", "totp_counter");

-- AddForeignKey
ALTER TABLE "access_entries" ADD CONSTRAINT "access_entries_pass_id_fkey" FOREIGN KEY ("pass_id") REFERENCES "passes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_entries" ADD CONSTRAINT "access_entries_concierge_id_fkey" FOREIGN KEY ("concierge_id") REFERENCES "concierge_services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_entries" ADD CONSTRAINT "access_entries_verified_by_fkey" FOREIGN KEY ("verified_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

