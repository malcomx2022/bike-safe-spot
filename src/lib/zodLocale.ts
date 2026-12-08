import { z } from 'zod';

/**
 * Lot U : messages de validation par défaut en français. Un schéma sans message explicite
 * (`max(100)`, `uuid()`…) affichait « Too big: expected string to have <=100 characters ».
 * Importé une fois au démarrage (`main.tsx`) et par la configuration des tests.
 */
z.config(z.locales.fr());
