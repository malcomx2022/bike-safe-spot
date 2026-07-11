-- Add a delivery-channel discriminator (email|push) so notification preferences can be
-- controlled per channel. Existing rows default to 'email' (their prior meaning).
ALTER TABLE "notification_preferences" ADD COLUMN "channel" TEXT NOT NULL DEFAULT 'email';

-- Replace the (user_id, type) uniqueness with (user_id, type, channel).
DROP INDEX "notification_preferences_user_id_type_key";
CREATE UNIQUE INDEX "notification_preferences_user_id_type_channel_key" ON "notification_preferences"("user_id", "type", "channel");
