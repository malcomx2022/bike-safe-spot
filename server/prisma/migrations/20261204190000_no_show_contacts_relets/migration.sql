-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "relet_claimed_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "no_show_contacts" (
    "id" UUID NOT NULL,
    "reservation_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "no_show_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "no_show_relets" (
    "id" UUID NOT NULL,
    "no_show_reservation_id" UUID NOT NULL,
    "relet_reservation_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "amount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "processed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "no_show_relets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "no_show_contacts_reservation_id_idx" ON "no_show_contacts"("reservation_id");

-- CreateIndex
CREATE UNIQUE INDEX "no_show_relets_relet_reservation_id_key" ON "no_show_relets"("relet_reservation_id");

-- CreateIndex
CREATE INDEX "no_show_relets_no_show_reservation_id_idx" ON "no_show_relets"("no_show_reservation_id");

-- CreateIndex
CREATE INDEX "no_show_relets_status_idx" ON "no_show_relets"("status");

-- AddForeignKey
ALTER TABLE "no_show_contacts" ADD CONSTRAINT "no_show_contacts_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "no_show_relets" ADD CONSTRAINT "no_show_relets_no_show_reservation_id_fkey" FOREIGN KEY ("no_show_reservation_id") REFERENCES "reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "no_show_relets" ADD CONSTRAINT "no_show_relets_relet_reservation_id_fkey" FOREIGN KEY ("relet_reservation_id") REFERENCES "reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

