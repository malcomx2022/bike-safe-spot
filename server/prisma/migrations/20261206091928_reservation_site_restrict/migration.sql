-- Lot A : un site qui a des réservations ne se supprime plus physiquement (la suppression
-- emportait réservations payées, commissions, pénalités, litiges et avis). Il se ferme
-- (`closeSite`, deleted_at, 410) ; la base refuse désormais la suppression en cascade.

-- DropForeignKey
ALTER TABLE "reservations" DROP CONSTRAINT "reservations_concierge_id_fkey";

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_concierge_id_fkey" FOREIGN KEY ("concierge_id") REFERENCES "concierge_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
