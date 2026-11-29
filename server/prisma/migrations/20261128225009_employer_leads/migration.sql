-- CreateTable
CREATE TABLE "employer_leads" (
    "id" UUID NOT NULL,
    "company" TEXT NOT NULL,
    "siret" TEXT,
    "contact_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "employees" INTEGER NOT NULL,
    "sites" TEXT,
    "message" TEXT,
    "status" TEXT NOT NULL DEFAULT 'new',
    "source" TEXT NOT NULL DEFAULT 'landing',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employer_leads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employer_leads_email_idx" ON "employer_leads"("email");

-- CreateIndex
CREATE INDEX "employer_leads_status_idx" ON "employer_leads"("status");

-- CreateIndex
CREATE INDEX "employer_leads_updated_at_idx" ON "employer_leads"("updated_at");
