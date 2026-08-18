-- GDPR erasure marker: the user row is kept (accounting records reference it)
-- but anonymised; this column records when that happened.
ALTER TABLE "users" ADD COLUMN "deleted_at" TIMESTAMP(3);
