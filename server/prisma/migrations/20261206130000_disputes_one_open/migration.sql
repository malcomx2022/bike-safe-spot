-- Lot F (F5) : au plus un litige ouvert par réservation. Deux envois simultanés passaient
-- tous deux le contrôle applicatif ; l'index unique partiel n'en garde qu'un (P2002 ⇒ 409).
-- Non exprimable dans schema.prisma (index partiel) : la migration fait foi.
CREATE UNIQUE INDEX "disputes_one_open_per_reservation"
  ON "disputes" ("reservation_id")
  WHERE "status" = 'open';
