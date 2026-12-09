-- Lot AM (D4) : rétractation des pass en abonnement (L221-18, L221-25), bouton de rétractation
-- (directive 2023/2673), rappel avant reconduction d'un pass annuel (L215-1).

-- AlterTable
ALTER TABLE "passes" ADD COLUMN     "free_termination_since" TIMESTAMP(3),
ADD COLUMN     "immediate_start_requested_at" TIMESTAMP(3),
ADD COLUMN     "renewal_notice_for" TIMESTAMP(3),
ADD COLUMN     "withdrawal_kind" TEXT,
ADD COLUMN     "withdrawn_at" TIMESTAMP(3);

-- Invariants (comme 20261205030000_db_invariants) : un type connu, posé avec sa date.
ALTER TABLE "passes"
  ADD CONSTRAINT passes_withdrawal_kind_check
    CHECK (withdrawal_kind IS NULL OR withdrawal_kind IN ('withdrawal', 'termination')),
  ADD CONSTRAINT passes_withdrawal_pair_check
    CHECK ((withdrawal_kind IS NULL) = (withdrawn_at IS NULL));
