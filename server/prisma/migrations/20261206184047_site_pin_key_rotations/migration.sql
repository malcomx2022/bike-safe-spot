-- CreateTable
CREATE TABLE "site_pin_key_rotations" (
    "id" UUID NOT NULL,
    "concierge_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "rotated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_pin_key_rotations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "site_pin_key_rotations_concierge_id_rotated_at_idx" ON "site_pin_key_rotations"("concierge_id", "rotated_at");

-- CreateIndex
CREATE UNIQUE INDEX "site_pin_key_rotations_concierge_id_version_key" ON "site_pin_key_rotations"("concierge_id", "version");

-- AddForeignKey
ALTER TABLE "site_pin_key_rotations" ADD CONSTRAINT "site_pin_key_rotations_concierge_id_fkey" FOREIGN KEY ("concierge_id") REFERENCES "concierge_services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Lot K : une version commence à 1 (0 = clé d'origine, sans ligne) ; motif parmi les départs connus.
ALTER TABLE "site_pin_key_rotations" ADD CONSTRAINT "site_pin_key_rotations_version_check" CHECK ("version" > 0);
ALTER TABLE "site_pin_key_rotations" ADD CONSTRAINT "site_pin_key_rotations_reason_check"
  CHECK ("reason" IN ('member_removed', 'member_role_changed', 'account_erased', 'site_detached'));
