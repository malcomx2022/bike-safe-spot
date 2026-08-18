-- GDPR consent proof captured at signup: when the terms were accepted and which version.
ALTER TABLE "users" ADD COLUMN "terms_accepted_at" TIMESTAMP(3),
                    ADD COLUMN "terms_version" TEXT;
