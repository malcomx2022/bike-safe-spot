-- Lot AL (D1, D3) : statut d'hôte et données DAC7, attestations d'assurance, signalements (DSA),
-- préavis de 15 jours sur la commission (P2B).

-- AlterTable
ALTER TABLE "commission_settings" ADD COLUMN     "cancelled_at" TIMESTAMP(3),
ADD COLUMN     "effective_from" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "profiles" ADD COLUMN     "birth_date" DATE,
ADD COLUMN     "host_info_updated_at" TIMESTAMP(3),
ADD COLUMN     "host_status" TEXT,
ADD COLUMN     "legal_name" TEXT,
ADD COLUMN     "siret" TEXT,
ADD COLUMN     "tax_address" TEXT,
ADD COLUMN     "tax_id" TEXT,
ADD COLUMN     "vat_number" TEXT;

-- AlterTable
ALTER TABLE "erased_account_archives" ADD COLUMN     "tax_data" JSONB;

-- CreateTable
CREATE TABLE "insurance_certificates" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "insurer" TEXT NOT NULL,
    "policy_number" TEXT NOT NULL,
    "valid_until" DATE NOT NULL,
    "file_key" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMP(3),
    "rejection_reason" TEXT,
    "expiry_soon_notice_at" TIMESTAMP(3),
    "expired_notice_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "insurance_certificates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_reports" (
    "id" UUID NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "reporter_id" UUID,
    "reporter_email" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "decision" TEXT,
    "decided_by" UUID,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "insurance_certificates_owner_id_status_idx" ON "insurance_certificates"("owner_id", "status");

-- CreateIndex
CREATE INDEX "insurance_certificates_status_created_at_idx" ON "insurance_certificates"("status", "created_at");

-- CreateIndex
CREATE INDEX "insurance_certificates_valid_until_idx" ON "insurance_certificates"("valid_until");

-- CreateIndex
CREATE INDEX "content_reports_status_created_at_idx" ON "content_reports"("status", "created_at");

-- CreateIndex
CREATE INDEX "content_reports_reporter_id_idx" ON "content_reports"("reporter_id");

-- CreateIndex
CREATE INDEX "content_reports_target_type_target_id_idx" ON "content_reports"("target_type", "target_id");

-- CreateIndex
CREATE INDEX "commission_settings_effective_from_idx" ON "commission_settings"("effective_from");

-- AddForeignKey
ALTER TABLE "insurance_certificates" ADD CONSTRAINT "insurance_certificates_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Les versions existantes ont pris effet à leur création.
UPDATE "commission_settings" SET "effective_from" = "created_at";

-- Statuts bornés en base (comme db_invariants).
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_host_status_check"
  CHECK ("host_status" IS NULL OR "host_status" IN ('professional', 'individual'));
ALTER TABLE "insurance_certificates" ADD CONSTRAINT "insurance_certificates_status_check"
  CHECK ("status" IN ('pending', 'accepted', 'rejected'));
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_status_check"
  CHECK ("status" IN ('open', 'actioned', 'dismissed'));
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_target_type_check"
  CHECK ("target_type" IN ('concierge', 'review'));
