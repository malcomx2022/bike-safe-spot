-- Lot AK (décision D5) : effacement des comptes inactifs depuis 3 ans, après un avertissement.
ALTER TABLE "users" ADD COLUMN "last_active_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "users" ADD COLUMN "inactivity_notice_at" TIMESTAMP(3);

-- Comptes existants : dernière session ouverte, sinon la création du compte (jamais « maintenant »,
-- qui repousserait de trois ans l'effacement de comptes déjà inactifs).
UPDATE "users" u
SET "last_active_at" = GREATEST(
  u."created_at",
  COALESCE((SELECT max(r."created_at") FROM "refresh_tokens" r WHERE r."user_id" = u."id"), u."created_at")
);

CREATE INDEX "users_last_active_at_idx" ON "users"("last_active_at");
