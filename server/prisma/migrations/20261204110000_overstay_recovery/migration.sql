-- Relance des dépassements impayés et remboursement d'un dépassement encaissé.
-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "overstay_due_at" TIMESTAMP(3),
ADD COLUMN     "overstay_reminded_at" TIMESTAMP(3),
ADD COLUMN     "overstay_reminders" INTEGER NOT NULL DEFAULT 0;

-- Dépassements déjà dus : le check-out est la dernière écriture de la réservation.
UPDATE "reservations" SET "overstay_due_at" = "updated_at" WHERE "overstay_status" = 'pending';
