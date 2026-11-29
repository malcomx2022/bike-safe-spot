-- CreateIndex
CREATE INDEX "reservations_concierge_id_start_date_idx" ON "reservations"("concierge_id", "start_date");

