-- Secret du flux iCal propre à chaque conciergerie : permet de révoquer un lien
-- d'agenda partagé sans faire tourner le secret JWT, ce qui déconnecterait tout
-- le monde. Les fiches existantes reçoivent un secret aléatoire.
ALTER TABLE "concierge_services"
  ADD COLUMN "calendar_secret" UUID NOT NULL DEFAULT gen_random_uuid();
