-- Lot T : date d'ouverture du paiement direct d'une pénalité (libération d'un paiement abandonné).
ALTER TABLE "host_penalties" ADD COLUMN "payment_started_at" TIMESTAMP(3);
