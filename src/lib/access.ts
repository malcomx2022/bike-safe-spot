import type { OfflineBundleDTO, PassCredentialDTO, PassDTO } from './apiTypes';

/**
 * Lot C2 — accès aux sites par pass, côté appareil (WebCrypto, sans dépendance).
 *
 * - Le **cycliste** affiche son jeton signé suivi du code TOTP du moment
 *   (`BC1.<charge>.<signature>.<123456>`), ou ce code seul comme PIN.
 * - L'**appareil de contrôle** sans réseau vérifie la signature Ed25519 avec la clé publique
 *   du paquet hors ligne, et le code avec le secret du pass dérivé de la clé PIN du site
 *   (mêmes calculs que `server/src/access.ts`).
 *
 * Une entrée acceptée ici n'est qu'une décision provisoire : elle est mise en file et le
 * serveur la revalide à la synchronisation (`POST /api/access/verify` avec `occurred_at`).
 */

const enc = new TextEncoder();

/** Le pass ouvre-t-il le site maintenant ? Règle du serveur (`entitled`) : payé, période en cours. */
export const opensNow = (p: PassDTO, now = Date.now()) =>
  (p.status === 'active' || p.status === 'past_due') &&
  // Lot Z : un accès coupé sur incident n'ouvre plus le site (`entitled`, serveur).
  !p.access_revoked &&
  !!p.starts_at &&
  !!p.ends_at &&
  Date.parse(p.starts_at) <= now &&
  now < Date.parse(p.ends_at) &&
  !!p.concierge_services;

export const fromB64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

const hmac = async (hash: 'SHA-1' | 'SHA-256', key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(
    await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash }, false, ['sign']), data),
  );

/** HOTP (RFC 4226), 6 chiffres — identique à `server/src/auth/totp.ts`. */
async function hotp(secret: Uint8Array<ArrayBuffer>, counter: number): Promise<string> {
  const msg = new Uint8Array(8);
  new DataView(msg.buffer).setBigUint64(0, BigInt(counter));
  const h = await hmac('SHA-1', secret, msg);
  const o = h[h.length - 1] & 0x0f;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

export const STEP_MS = 30_000;
export const totpCounter = (atMs: number) => Math.floor(atMs / STEP_MS);
export const totpCode = (secret: Uint8Array<ArrayBuffer>, atMs = Date.now()) => hotp(secret, totpCounter(atMs));

/** Pas TOTP reconnu (fenêtre ±1, comme le serveur), ou null. */
export async function matchTotp(secret: Uint8Array<ArrayBuffer>, code: string, atMs: number): Promise<number | null> {
  if (!/^\d{6}$/.test(code)) return null;
  const c = totpCounter(atMs);
  for (const n of [c - 1, c, c + 1]) if ((await hotp(secret, n)) === code) return n;
  return null;
}

/** Secret TOTP d'un pass : HMAC-SHA256(clé PIN du site, id du pass), 20 premiers octets. */
export const passSecret = async (sitePinKey: Uint8Array<ArrayBuffer>, passId: string) =>
  (await hmac('SHA-256', sitePinKey, enc.encode(passId))).slice(0, 20);

// ---- QR lisible par l'appareil photo (Décision 3 : iPhone sans BarcodeDetector) ----
//
// Le QR du cycliste porte un **lien** vers `/controle` dont le fragment contient le jeton :
// l'appareil photo d'un iPhone (ou de tout téléphone) le reconnaît et ouvre la page de
// contrôle, qui lit le fragment et vérifie aussitôt. Le fragment (`#…`) ne quitte jamais le
// navigateur : le jeton n'apparaît dans aucun journal de serveur.

/** Jeton du moment, tel que vérifié : `BC1.<charge>.<signature>.<code à 6 chiffres>`. */
const QR_TOKEN = /^BC1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.\d{6}$/;

/** Lien du QR : `<origine>/controle#qr=<jeton>`. */
export const buildQrUrl = (token: string, origin = window.location.origin) =>
  `${origin}/controle#qr=${encodeURIComponent(token)}`;

/**
 * Jeton extrait de ce qui a été scanné ou collé : le jeton brut `BC1…`, un lien
 * `/controle#qr=…` (QR actuels) ou `/controle?qr=…`. Null si rien d'exploitable.
 */
export function parseQrInput(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (!/^https?:\/\//i.test(v) && !v.startsWith('/')) return QR_TOKEN.test(v) ? v : null;
  let url: URL;
  try {
    url = new URL(v, window.location.origin);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.pathname.replace(/\/+$/, '') !== '/controle') return null;
  const token = (new URLSearchParams(url.hash.slice(1)).get('qr') ?? url.searchParams.get('qr') ?? '').trim();
  return QR_TOKEN.test(token) ? token : null;
}

/**
 * Site annoncé par un jeton, **non vérifié** : sert seulement à présélectionner le site à
 * contrôler. La décision reste celle du serveur (ou de `checkOffline`), signature comprise.
 */
export function qrSiteId(token: string): string | null {
  try {
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(token.split('.')[1] ?? '')));
    return typeof claims?.site === 'string' ? claims.site : null;
  } catch {
    return null;
  }
}

export type OfflineCheck =
  | { ok: true; passId: string; counter: number; method: 'qr' | 'pin' }
  | { ok: false; reason: string };

const refuse = (reason: string): OfflineCheck => ({ ok: false, reason });
const covers = (p: { starts_at: string | null; ends_at: string | null }, at: number) =>
  !!p.starts_at && !!p.ends_at && Date.parse(p.starts_at) <= at && at < Date.parse(p.ends_at);

/**
 * Décision hors ligne, avec les motifs du serveur. Un QR au jeton valide dont le pass est
 * absent du paquet (souscrit après son téléchargement) est accepté sur signature ; une
 * révocation postérieure au paquet n'est connue qu'à la synchronisation (paquet ≤ 24 h).
 */
export async function checkOffline(
  bundle: OfflineBundleDTO,
  input: { qr?: string; pin?: string },
  at = Date.now(),
): Promise<OfflineCheck> {
  if (at >= Date.parse(bundle.refresh_before)) {
    return refuse('Paquet hors ligne périmé : reconnectez l’appareil pour le rafraîchir');
  }
  const siteKey = fromB64url(bundle.site_pin_key);

  if (input.qr) {
    const parts = input.qr.trim().split('.');
    if (parts.length !== 4 || parts[0] !== 'BC1') return refuse('QR code invalide');
    let claims: { pass?: unknown; site?: unknown; exp?: unknown; kid?: unknown };
    try {
      const key = await crypto.subtle.importKey('raw', fromB64url(bundle.public_key), { name: 'Ed25519' }, false, ['verify']);
      const valid = await crypto.subtle.verify('Ed25519', key, fromB64url(parts[2]), enc.encode(`BC1.${parts[1]}`));
      if (!valid) return refuse('QR code invalide');
      claims = JSON.parse(new TextDecoder().decode(fromB64url(parts[1])));
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotSupportedError') {
        return refuse('Ce navigateur ne vérifie pas les QR hors ligne : saisissez le PIN');
      }
      return refuse('QR code invalide');
    }
    if (typeof claims.pass !== 'string' || typeof claims.exp !== 'number' || claims.kid !== bundle.kid) {
      return refuse('QR code invalide');
    }
    if (claims.site !== bundle.site_id) return refuse("Ce pass n'est pas valable sur ce site");
    if (claims.exp * 1000 <= at) return refuse('QR code expiré');
    const known = bundle.passes.find((p) => p.id === claims.pass);
    if (bundle.revoked.includes(claims.pass) || (known && !covers(known, at))) return refuse('Pass révoqué ou inactif');
    const counter = await matchTotp(await passSecret(siteKey, claims.pass), parts[3], at);
    if (counter === null) return refuse('Code périmé : le cycliste doit rafraîchir son QR code');
    return { ok: true, passId: claims.pass, counter, method: 'qr' };
  }

  const pin = input.pin ?? '';
  const matches: { passId: string; counter: number }[] = [];
  for (const p of bundle.passes) {
    if (!covers(p, at)) continue;
    const counter = await matchTotp(await passSecret(siteKey, p.id), pin, at);
    if (counter !== null) matches.push({ passId: p.id, counter });
  }
  if (matches.length === 0) return refuse('Code PIN inconnu ou expiré');
  if (matches.length > 1) return refuse('Ce PIN correspond à plusieurs pass : scannez le QR code');
  return { ok: true, ...matches[0], method: 'pin' };
}

// ---- Caches locaux (localStorage) : lecture tolérante, jamais bloquante ----

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* stockage plein ou indisponible : l'appareil reste utilisable en ligne */
  }
}

/** Identifiants d'accès du cycliste, gardés pour présenter son pass sans réseau. */
export type AccessCard = Pick<PassCredentialDTO, 'pass_id' | 'site_id' | 'token' | 'pin_secret' | 'expires_at'> & {
  site_name: string;
};
interface CardsCache {
  user_id: string;
  saved_at: string;
  cards: AccessCard[];
}
const CARDS_KEY = 'bc_access_cards';
export const readCards = () => load<CardsCache | null>(CARDS_KEY, null);
export const saveCards = (user_id: string, cards: AccessCard[]) =>
  save(CARDS_KEY, { user_id, saved_at: new Date().toISOString(), cards } satisfies CardsCache);

export type CachedBundle = OfflineBundleDTO & { site_name: string };
const BUNDLE_PREFIX = 'bc_access_bundle:';
export const readBundle = (siteId: string) => load<CachedBundle | null>(BUNDLE_PREFIX + siteId, null);
export const saveBundle = (bundle: CachedBundle) => save(BUNDLE_PREFIX + bundle.site_id, bundle);
/**
 * Lot AD (S2) : le serveur refuse le paquet (403 : plus habilité, compte ou organisation
 * suspendus ; 404 : site inconnu) — la clé PIN gardée sur l'appareil est retirée.
 */
export function dropBundle(siteId: string) {
  try {
    localStorage.removeItem(BUNDLE_PREFIX + siteId);
  } catch {
    /* idem */
  }
}
export function cachedBundles(): CachedBundle[] {
  const out: CachedBundle[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const b = key?.startsWith(BUNDLE_PREFIX) ? load<CachedBundle | null>(key, null) : null;
      if (b) out.push(b);
    }
  } catch {
    /* idem */
  }
  return out;
}

/** Entrée acceptée hors ligne, en attente de revalidation par le serveur. */
export interface QueuedEntry {
  site_id: string;
  qr?: string;
  pin?: string;
  occurred_at: string;
  pass_id: string;
  counter: number;
}
export interface RejectedEntry {
  site_id: string;
  pass_id: string;
  method: 'qr' | 'pin';
  occurred_at: string;
  reason: string;
}
const QUEUE_KEY = 'bc_access_queue';
const REJECTS_KEY = 'bc_access_rejects';
export const readQueue = () => load<QueuedEntry[]>(QUEUE_KEY, []);
export const saveQueue = (q: QueuedEntry[]) => save(QUEUE_KEY, q);
/** Même entrée de la file : même pass, même pas TOTP, même heure. */
const sameEntry = (a: QueuedEntry, b: QueuedEntry) =>
  a.pass_id === b.pass_id && a.counter === b.counter && a.occurred_at === b.occurred_at && a.site_id === b.site_id;
/**
 * Lot AF (F1) : retire une entrée traitée de la file **telle qu'elle est stockée maintenant**.
 * La synchronisation réécrivait sa propre copie, lue avant de commencer : une entrée accordée hors
 * ligne pendant qu'elle tournait était effacée sans jamais être confirmée.
 */
export function removeQueued(entry: QueuedEntry): QueuedEntry[] {
  const next = readQueue().filter((e) => !sameEntry(e, entry));
  saveQueue(next);
  return next;
}
export const readRejects = () => load<RejectedEntry[]>(REJECTS_KEY, []);
export const saveRejects = (r: RejectedEntry[]) => save(REJECTS_KEY, r.slice(-50));

/**
 * À la déconnexion : retire les secrets (secret PIN des pass, clé PIN des sites). La file
 * d'entrées hors ligne est gardée — elle ne contient que des codes à usage unique déjà
 * présentés, et le prochain compte habilité la synchronisera.
 */
export function clearAccessSecrets() {
  try {
    localStorage.removeItem(CARDS_KEY);
    for (const b of cachedBundles()) localStorage.removeItem(BUNDLE_PREFIX + b.site_id);
  } catch {
    /* idem */
  }
}
