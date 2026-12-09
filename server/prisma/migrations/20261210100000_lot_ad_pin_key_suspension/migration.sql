-- Lot AD (S2) : la suspension d'un compte ou d'une organisation change aussi la clé PIN des sites.
ALTER TABLE "site_pin_key_rotations" DROP CONSTRAINT "site_pin_key_rotations_reason_check";
ALTER TABLE "site_pin_key_rotations" ADD CONSTRAINT "site_pin_key_rotations_reason_check"
  CHECK ("reason" IN ('member_removed', 'member_role_changed', 'account_erased', 'site_detached',
                      'account_suspended', 'organization_suspended'));
