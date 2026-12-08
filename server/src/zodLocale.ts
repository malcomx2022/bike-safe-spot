import { z } from 'zod';

/**
 * Lot U : messages de validation par défaut en français. L'API renvoie le premier message
 * zod tel quel (`{ error }`, `middleware/error.ts`) : sans locale, un champ trop long ou mal
 * formé répondait en anglais. Importé en tête de `app.ts`.
 */
z.config(z.locales.fr());
