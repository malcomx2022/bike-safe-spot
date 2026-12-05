/**
 * Photo facultative d'un constat de non-présentation (Décision 2) : mêmes limites que le
 * serveur (`server/src/evidence.ts`) — JPEG ou PNG, 5 Mo au plus. Le serveur reste juge.
 */
export const NO_SHOW_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const NO_SHOW_PHOTO_TYPES = ["image/jpeg", "image/png"];

/** Raison de refuser une photo avant l'envoi, ou null si elle convient. */
export function noShowPhotoProblem(file: Pick<File, "type" | "size">): string | null {
  if (!NO_SHOW_PHOTO_TYPES.includes(file.type)) return "Photo au format JPEG ou PNG attendue.";
  if (file.size > NO_SHOW_PHOTO_MAX_BYTES) return "Photo trop volumineuse (5 Mo au plus).";
  return null;
}
