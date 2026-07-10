import { z } from 'zod';

// Frontend mirror of the backend password policy (server/src/auth/passwordPolicy.ts).
// Keep both in sync: min length + at least one lowercase, uppercase and digit.
export const PASSWORD_MIN_LENGTH = 8;

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Le mot de passe doit contenir au moins ${PASSWORD_MIN_LENGTH} caractères`)
  .max(128, 'Le mot de passe ne peut dépasser 128 caractères')
  .regex(/[a-z]/, 'Le mot de passe doit contenir au moins une minuscule')
  .regex(/[A-Z]/, 'Le mot de passe doit contenir au moins une majuscule')
  .regex(/[0-9]/, 'Le mot de passe doit contenir au moins un chiffre');

export const PASSWORD_HINT =
  'Au moins 8 caractères, avec une minuscule, une majuscule et un chiffre.';
