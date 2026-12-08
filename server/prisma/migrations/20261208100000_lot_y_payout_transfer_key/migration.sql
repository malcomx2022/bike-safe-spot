-- Lot Y : essai dont la clé d'idempotence du virement est en usage (nouvelle clé après un refus
-- certain, même clé pour la reprise d'un essai au résultat inconnu).
ALTER TABLE "payouts" ADD COLUMN "transfer_key_attempt" INTEGER;
