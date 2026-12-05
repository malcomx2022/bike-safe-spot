-- Invariants imposés par la base, plus seulement déclarés dans le code (POINT_FONCTIONNEL §4.4).

-- 1. Grand-livre : ajout seul. Une correction s'écrit par une nouvelle écriture (contre-passation),
--    jamais en modifiant ou en supprimant une ligne.
CREATE FUNCTION ledger_entries_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries est en ajout seul (% refusé)', TG_OP USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_entries_no_update_delete
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_append_only();

CREATE TRIGGER ledger_entries_no_truncate
  BEFORE TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_entries_append_only();

-- 2. Journal d'audit : ajout seul, avec la seule exception de l'effacement RGPD (gdpr.ts) :
--    l'adresse IP peut être vidée, des clés de metadata retirées (jamais ajoutées ni modifiées),
--    et l'auteur passer à NULL (clé étrangère ON DELETE SET NULL). Qui, quoi, sur quoi et quand
--    ne changent jamais ; aucune ligne ne se supprime.
CREATE FUNCTION audit_logs_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.id = OLD.id
     AND NEW.action = OLD.action
     AND NEW.target_type = OLD.target_type
     AND NEW.target_id IS NOT DISTINCT FROM OLD.target_id
     AND NEW.created_at = OLD.created_at
     AND (NEW.actor_id IS NOT DISTINCT FROM OLD.actor_id OR NEW.actor_id IS NULL)
     AND (NEW.ip IS NOT DISTINCT FROM OLD.ip OR NEW.ip IS NULL)
     AND (NEW.metadata IS NOT DISTINCT FROM OLD.metadata
          OR (OLD.metadata IS NOT NULL AND NEW.metadata IS NOT NULL
              AND jsonb_typeof(OLD.metadata) = 'object' AND jsonb_typeof(NEW.metadata) = 'object'
              AND OLD.metadata @> NEW.metadata
              AND NOT EXISTS (
                SELECT 1 FROM jsonb_each(NEW.metadata) n
                WHERE n.value IS DISTINCT FROM OLD.metadata -> n.key)))
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_logs est en ajout seul (% refusé)', TG_OP USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();

CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_append_only();

-- 3. Statuts : texte (String Prisma) borné aux valeurs que le code écrit.
ALTER TABLE reservations
  ADD CONSTRAINT reservations_status_check
    CHECK (status IN ('pending', 'confirmed', 'in_progress', 'completed', 'cancelled')),
  ADD CONSTRAINT reservations_payment_status_check
    CHECK (payment_status IN ('pending', 'paid', 'refunded', 'partially_refunded')),
  ADD CONSTRAINT reservations_overstay_status_check
    CHECK (overstay_status IS NULL OR overstay_status IN ('pending', 'paid', 'waived', 'partially_refunded', 'refunded'));

ALTER TABLE concierge_services
  ADD CONSTRAINT concierge_services_approval_status_check
    CHECK (approval_status IN ('pending', 'approved', 'rejected'));

ALTER TABLE commissions
  ADD CONSTRAINT commissions_status_check
    CHECK (status IN ('pending', 'paid', 'on_hold', 'refunded'));

ALTER TABLE payouts
  ADD CONSTRAINT payouts_status_check
    CHECK (status IN ('pending', 'processing', 'paid', 'failed', 'cancelled'));

ALTER TABLE host_penalties
  ADD CONSTRAINT host_penalties_status_check
    CHECK (status IN ('pending', 'settled', 'waived'));

ALTER TABLE disputes
  ADD CONSTRAINT disputes_status_check
    CHECK (status IN ('open', 'resolved', 'rejected'));

ALTER TABLE passes
  ADD CONSTRAINT passes_status_check
    CHECK (status IN ('pending', 'active', 'past_due', 'cancelled', 'expired'));

ALTER TABLE ledger_entries
  ADD CONSTRAINT ledger_entries_entry_type_check
    CHECK (entry_type IN ('payment', 'payout', 'refund', 'cancellation')),
  ADD CONSTRAINT ledger_entries_account_check
    CHECK (account IN ('gmv', 'platform_commission', 'owner_payable', 'owner_paid', 'refund',
                       'cancellation_fee', 'host_penalty', 'host_payment'));
