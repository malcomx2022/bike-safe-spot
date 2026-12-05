-- AlterTable
ALTER TABLE "concierge_services" ADD COLUMN     "deleted_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "erased_account_archives" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "phone" TEXT,
    "stripe_account_id" TEXT,
    "email" TEXT NOT NULL,
    "full_name" TEXT,
    "erased_at" TIMESTAMP(3) NOT NULL,
    "kyc_retain_until" TIMESTAMP(3) NOT NULL,
    "accounting_retain_until" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erased_account_archives_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "erased_account_archives_user_id_key" ON "erased_account_archives"("user_id");

-- CreateIndex
CREATE INDEX "erased_account_archives_kyc_retain_until_idx" ON "erased_account_archives"("kyc_retain_until");

-- CreateIndex
CREATE INDEX "erased_account_archives_accounting_retain_until_idx" ON "erased_account_archives"("accounting_retain_until");

-- AddForeignKey
ALTER TABLE "erased_account_archives" ADD CONSTRAINT "erased_account_archives_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
