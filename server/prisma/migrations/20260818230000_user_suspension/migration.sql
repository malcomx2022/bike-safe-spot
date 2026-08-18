-- Admin moderation: suspended accounts keep their data but lose all access.
ALTER TABLE "users" ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;
