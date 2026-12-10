-- Funnel d'acquisition des hôtes : prospects de la page « Devenir hôte » (/devenir-hote).

-- CreateTable
CREATE TABLE "host_leads" (
    "id" UUID NOT NULL,
    "business_name" TEXT NOT NULL,
    "business_type" TEXT NOT NULL,
    "contact_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "address" TEXT,
    "spots" INTEGER NOT NULL,
    "message" TEXT,
    "status" TEXT NOT NULL DEFAULT 'new',
    "source" TEXT NOT NULL DEFAULT 'landing',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "host_leads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "host_leads_email_idx" ON "host_leads"("email");

-- CreateIndex
CREATE INDEX "host_leads_status_idx" ON "host_leads"("status");

-- CreateIndex
CREATE INDEX "host_leads_updated_at_idx" ON "host_leads"("updated_at");

-- Invariants (comme 20261205030000_db_invariants) : statut et type connus, places positives.
ALTER TABLE "host_leads"
  ADD CONSTRAINT host_leads_status_check
    CHECK (status IN ('new', 'contacted', 'meeting', 'signed_up', 'lost')),
  ADD CONSTRAINT host_leads_business_type_check
    CHECK (business_type IN ('hotel', 'shop', 'cafe', 'bike_shop', 'parking', 'building', 'other')),
  ADD CONSTRAINT host_leads_spots_check CHECK (spots > 0);
