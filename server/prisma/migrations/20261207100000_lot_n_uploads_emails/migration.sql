-- CreateTable
CREATE TABLE "uploaded_images" (
    "id" UUID NOT NULL,
    "ref" TEXT NOT NULL,
    "uploader_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "uploaded_images_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uploaded_images_ref_key" ON "uploaded_images"("ref");

-- CreateIndex
CREATE INDEX "uploaded_images_uploader_id_created_at_idx" ON "uploaded_images"("uploader_id", "created_at");

-- CreateIndex
CREATE INDEX "uploaded_images_created_at_idx" ON "uploaded_images"("created_at");

-- AddForeignKey
ALTER TABLE "uploaded_images" ADD CONSTRAINT "uploaded_images_uploader_id_fkey" FOREIGN KEY ("uploader_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Lot N : les emails sont comparés en minuscules. Les comptes existants sont normalisés, sauf
-- en cas de doublon à la casse près (laissé tel quel : la connexion le retrouve sans la casse).
UPDATE "users" u SET "email" = lower(u."email")
WHERE u."email" <> lower(u."email")
  AND NOT EXISTS (SELECT 1 FROM "users" o WHERE o."id" <> u."id" AND lower(o."email") = lower(u."email"));
UPDATE "profiles" p SET "email" = lower(p."email")
WHERE p."email" IS NOT NULL AND p."email" <> lower(p."email")
  AND EXISTS (SELECT 1 FROM "users" u WHERE u."id" = p."id" AND u."email" = lower(p."email"));
