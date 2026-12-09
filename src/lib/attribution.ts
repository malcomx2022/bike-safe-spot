/**
 * Lot H2 : attribution d'une visite à son canal (paramètres UTM, convention de l'annexe 1 du plan
 * d'acquisition). Lue à l'arrivée, gardée pour la session (premier contact), envoyée comme
 * `source` du formulaire employeur.
 */

const KEY = 'bsc_attribution';
/** Limite de `employer_leads.source` (zod de `server/src/routes/employerLeads.ts`). */
export const SOURCE_MAX = 50;
/**
 * Seules les valeurs de la convention passent (minuscules, chiffres, `.`, `_`, `-`) : un `@`, une
 * espace ou un `/` écarte la valeur — un outil qui glisserait un email dans un UTM n'en laisse rien.
 */
const SAFE = /^[a-z0-9][a-z0-9._-]*$/;

const utm = (params: URLSearchParams, name: string) => {
  const value = params.get(`utm_${name}`)?.trim().toLowerCase() ?? '';
  return SAFE.test(value) ? value : '';
};

/** `source/medium/campaign` (+ `/content` s'il tient en entier), tronqué à 50 ; vide sans UTM. */
export function compactSource(search: string): string {
  const params = new URLSearchParams(search);
  const [source, medium, campaign, content] = ['source', 'medium', 'campaign', 'content'].map((n) => utm(params, n));
  if (!source && !medium && !campaign) return '';
  const base = `${source}/${medium}/${campaign}`;
  const full = content ? `${base}/${content}` : base;
  return (full.length <= SOURCE_MAX ? full : base).slice(0, SOURCE_MAX);
}

/** À l'arrivée sur le site : retient le premier contact porteur d'UTM de la session. */
export function captureAttribution(search = window.location.search) {
  try {
    const source = compactSource(search);
    if (source && !sessionStorage.getItem(KEY)) sessionStorage.setItem(KEY, source);
  } catch {
    // Stockage indisponible (navigation privée stricte) : la demande partira en `landing`.
  }
}

/** Source à envoyer ; `undefined` laisse le serveur poser `landing`. */
export function attributionSource(): string | undefined {
  try {
    return sessionStorage.getItem(KEY) || undefined;
  } catch {
    return undefined;
  }
}
