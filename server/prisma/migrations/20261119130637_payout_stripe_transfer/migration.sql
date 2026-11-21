-- AlterTable
ALTER TABLE "concierge_services" ALTER COLUMN "calendar_secret" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payouts" ADD COLUMN     "stripe_transfer_id" TEXT;
