// Typed client for the self-hosted Express + PostgreSQL API that replaced Supabase.
// Handles JWT storage, auto-attaches the access token, and transparently refreshes
// it once on a 401 before retrying the request.

import type {
  ProfileDTO,
  ConciergeDTO,
  AdminConciergesDTO,
  OwnerCommissionsDTO,
  AdminCommissionsDTO,
  PayoutsPageDTO,
  UnknownTransferDTO,
  ReservationDTO,
  OverstayListStatus,
  CommissionDTO,
  PayoutDTO,
  HostPenaltyDTO,
  HostPenaltiesPageDTO,
  ReservationCountsDTO,
  SanctionSiteDTO,
  ContactAttemptDTO,
  ContactChannel,
  CommissionSettingsDTO,
  PlatformSettingsDTO,
  HostInfoDTO,
  HostInfoInput,
  InsuranceCertificateDTO,
  InsuranceQueueDTO,
  ContentReportDTO,
  ContentReportsPageDTO,
  ReportTargetType,
  ReportCategory,
  ReportStatus,
  EmployerLeadDTO,
  AdminOrganizationDTO,
  MyOrganizationDTO,
  MyInvitationsDTO,
  OperatorOverviewDTO,
  OperatorSitesPageDTO,
  OperatorSiteDetailDTO,
  PassDTO,
  PassSubscription,
  PassWithdrawalResult,
  PassCredentialDTO,
  OfflineBundleDTO,
  AccessVerifyResult,
  OrganizationDTO,
  OrganizationStatus,
  EmployerLeadInput,
  EmployerLeadStatus,
  HostLeadDTO,
  HostLeadInput,
  HostLeadStatus,
  BlockDTO,
  DisputeDTO,
  DisputesPageDTO,
  DisputeStatusFilter,
  ReviewDTO,
  ValidationCodeDTO,
  AdminUserDTO,
  AdminUsersPageDTO,
  AdminReportDTO,
  LedgerDTO,
  StripeReconciliationDTO,
  IntegrationsDTO,
  IntegrationProbeDTO,
  AuditLogsDTO,
  OwnerStats,
} from '@/lib/apiTypes';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:4000/api';

// Origin of the API (API_URL without its trailing `/api`), used to resolve the
// relative `/uploads/...` paths returned by the image upload endpoint.
const API_ORIGIN = API_URL.replace(/\/api\/?$/, '');

/** Lot J — volets de paiement de `GET /reservations` (`?payment=`). */
export type ReservationPaymentFilter = 'due' | 'history' | 'disputable';

/** Resolve a stored asset path (e.g. `/uploads/x.jpg`) to a loadable URL. */
export function assetUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return pathOrUrl;
  if (/^(https?:)?\/\//.test(pathOrUrl) || pathOrUrl.startsWith('data:')) return pathOrUrl;
  return `${API_ORIGIN}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

const ACCESS_KEY = 'bsc_access_token';

export interface AuthUser {
  id: string;
  email: string;
  role: 'cyclist' | 'owner' | 'admin';
  email_verified?: boolean;
  mfa_enabled?: boolean;
  /** Version des CGU acceptée par l'utilisateur. */
  terms_version?: string | null;
  /** Version en vigueur, à accepter si différente. */
  terms_required_version?: string;
  /** false ⇒ la nouvelle version doit être acceptée (TermsUpdateDialog). */
  terms_current?: boolean;
}

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  phone: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuthResponse {
  accessToken: string;
  // The refresh token is NEVER part of the response body: it only travels in the
  // httpOnly cookie set by the API (anti-XSS). Do not add it back here.
  user: AuthUser;
  profile: Profile | null;
}

export interface NotificationPrefs {
  reservation_reminder: boolean;
  new_reservation: boolean;
  payment_receipt: boolean;
  /** Décision de modération sur une conciergerie (propriétaire). */
  concierge_decision: boolean;
}

/** Plafond de `GET /concierges/availability` (`AVAILABILITY_BATCH_MAX` côté serveur). */
export const AVAILABILITY_BATCH_MAX = 100;

/** Disponibilité d'un site sur un créneau (`GET /concierges/:id/availability`). */
export interface AvailabilityDTO {
  capacity: number;
  available_capacity: number;
  booked: number;
  blocked: number;
  available: number;
}

export class ApiError extends Error {
  status: number;
  /** Full parsed response body (e.g. to read flags like `mfa_required`). */
  data?: Record<string, unknown> | null;
  constructor(status: number, message: string, data?: Record<string, unknown> | null) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

// The refresh token lives in an httpOnly, SameSite cookie set by the API — it is never
// exposed to JavaScript (mitigates XSS session theft). Only the short-lived access token
// is held here; requests send credentials so the cookie rides along to /auth/refresh.
export const tokenStore = {
  get access() {
    return localStorage.getItem(ACCESS_KEY);
  },
  set(access: string) {
    localStorage.setItem(ACCESS_KEY, access);
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY);
  },
};

async function postRefresh(): Promise<boolean> {
  try {
    // The refresh token travels in the httpOnly cookie, not the body.
    const res = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: '{}',
    });
    if (!res.ok) return false;
    const data = (await res.json()) as AuthResponse;
    tokenStore.set(data.accessToken);
    return true;
  } catch {
    return false;
  }
}

let refreshInFlight: Promise<boolean> | null = null;

/**
 * Lot S : le serveur fait tourner le jeton de session de façon atomique — deux présentations
 * du même jeton, la seconde est une réutilisation qui révoque toutes les sessions. Le
 * rafraîchissement est donc fait une seule fois : un seul à la fois dans l'onglet (les requêtes
 * en 401 attendent le même), et entre onglets sous un verrou (`navigator.locks`) ; un onglet qui
 * obtient le verrou après un autre trouve un jeton d'accès neuf (localStorage partagé) et ne
 * rafraîchit pas à son tour. `staleAccess` = le jeton refusé par l'API.
 */
export function refreshTokens(staleAccess: string | null = tokenStore.access): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  const run = async () => {
    if (staleAccess !== null && tokenStore.access !== null && tokenStore.access !== staleAccess) return true;
    return postRefresh();
  };
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  refreshInFlight = (locks ? locks.request('bsc-auth-refresh', run) : run()).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  auth?: boolean;
  _retried?: boolean;
}

/**
 * Envoie une requête à l'API et rend la réponse brute. Sur 401, renouvelle le jeton d'accès une
 * fois (cookie de session) et rejoue la requête. Lot U : **toute** requête authentifiée passe par
 * ici — envoi de photos, exports CSV et reçus PDF compris — sinon elle échoue en « Session
 * invalide » dès que le jeton d'accès a expiré.
 */
async function send(path: string, opts: RequestOptions = {}): Promise<Response> {
  const { method = 'GET', body, auth = true } = opts;
  const headers: Record<string, string> = {};
  // Un FormData (envoi de fichier) fixe lui-même son Content-Type multipart et sa frontière.
  const multipart = body instanceof FormData;
  if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json';
  const sentAccess = auth ? tokenStore.access : null;
  if (sentAccess) headers.Authorization = `Bearer ${sentAccess}`;

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    // Send cookies (the httpOnly refresh cookie) so token refresh works cross-origin.
    credentials: 'include',
    body: multipart ? body : body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && auth && !opts._retried) {
    if (await refreshTokens(sentAccess)) {
      return send(path, { ...opts, _retried: true });
    }
    tokenStore.clear();
  }
  return res;
}

/** Corps JSON d'une réponse, ou `null` (vide, ou page d'erreur d'un proxy : 413, 502…). */
async function readJson(res: Response): Promise<{ error?: string } & Record<string, unknown> | null> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Message d'une réponse en erreur : celui de l'API, sinon un message par statut, sinon `fallback`. */
function errorMessage(res: Response, data: { error?: string } | null, fallback: string): string {
  if (typeof data?.error === 'string') return data.error;
  if (res.status === 413) return 'Fichier trop volumineux : envoyez des images plus légères ou moins nombreuses.';
  return fallback;
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await send(path, opts);
  if (res.status === 204) return undefined as T;
  const data = await readJson(res);
  if (!res.ok) {
    throw new ApiError(res.status, errorMessage(res, data, 'Une erreur est survenue'), data);
  }
  return data as T;
}

/** GET an authenticated endpoint and return the response body as a Blob (files/exports). */
async function downloadBlob(path: string, fallbackError: string): Promise<Blob> {
  const res = await send(path);
  if (!res.ok) {
    throw new ApiError(res.status, errorMessage(res, await readJson(res), fallbackError));
  }
  return res.blob();
}

/** Trigger a browser download of a Blob with the given filename. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Filtres du grand-livre. `from`/`to` sont gérés par la route depuis toujours
 * mais n'étaient exposés ni ici ni dans la page, alors qu'arrêter une période
 * est le besoin premier d'un journal comptable.
 */
function ledgerQuery(params: {
  type?: string;
  account?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}): string {
  const q = new URLSearchParams();
  if (params.type) q.set('type', params.type);
  if (params.account) q.set('account', params.account);
  if (params.from) q.set('from', params.from);
  if (params.to) q.set('to', params.to);
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  return q.toString();
}

/** Filtres du journal d'audit ; `from`/`to` n'existaient ni ici ni côté route. */
function auditQuery(params: {
  action?: string;
  target_type?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}): string {
  const q = new URLSearchParams();
  if (params.action) q.set('action', params.action);
  if (params.target_type) q.set('target_type', params.target_type);
  if (params.from) q.set('from', params.from);
  if (params.to) q.set('to', params.to);
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  return q.toString();
}

export const api = {
  // ---- Auth ----
  /** Drapeaux publics dont un formulaire a besoin avant de s'afficher. Aucun secret. */
  authConfig() {
    return request<{ admin_signup_enabled: boolean }>('/auth/config', { auth: false });
  },
  signup(input: {
    email: string;
    password: string;
    fullName: string;
    role?: string;
    adminCode?: string;
    /** Explicit GDPR consent to the terms + privacy policy; the API rejects anything but true. */
    acceptTerms: boolean;
  }) {
    return request<AuthResponse>('/auth/signup', { method: 'POST', body: input, auth: false });
  },
  login(email: string, password: string, code?: string) {
    return request<AuthResponse>('/auth/login', { method: 'POST', body: { email, password, code }, auth: false });
  },
  /** Begin TOTP enrolment — returns the secret + otpauth URL to render a QR. */
  mfaSetup() {
    return request<{ secret: string; otpauth_url: string }>('/auth/mfa/setup', { method: 'POST' });
  },
  /** Confirm enrolment with a code and the account password; returns one-time recovery codes. */
  mfaEnable(code: string, password: string) {
    return request<{ enabled: boolean; recovery_codes: string[] }>('/auth/mfa/enable', {
      method: 'POST',
      body: { code, password },
    });
  },
  /** Disable MFA with the account password and a valid TOTP / recovery code. Signs other devices out. */
  mfaDisable(code: string, password: string) {
    return request<{ enabled: boolean }>('/auth/mfa/disable', { method: 'POST', body: { code, password } });
  },
  me() {
    return request<{ user: AuthUser; profile: Profile | null }>('/auth/me');
  },
  /** Accepte la version en vigueur des CGU (409 si `version` n'est plus celle en vigueur). */
  acceptTerms(version: string) {
    return request<{ terms_version: string; terms_required_version: string; terms_current: boolean }>(
      '/auth/accept-terms',
      { method: 'POST', body: { version } },
    );
  },
  /** Change the current user's password. Returns a fresh session (old sessions are revoked). */
  changePassword(currentPassword: string, newPassword: string) {
    return request<AuthResponse>('/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    });
  },
  /** Revoke the refresh token (httpOnly cookie) server-side and clear it (best-effort). */
  logout(pushEndpoint?: string) {
    // Lot W : l'abonnement push de l'appareil part avec sa session.
    const body = pushEndpoint ? { push_endpoint: pushEndpoint } : {};
    return request<void>('/auth/logout', { method: 'POST', body, auth: false }).catch(
      () => undefined,
    );
  },
  /** Request a password-reset email. Always resolves (no account enumeration). */
  forgotPassword(email: string) {
    return request<{ message: string }>('/auth/forgot-password', {
      method: 'POST',
      body: { email },
      auth: false,
    });
  },
  /** Set a new password from a reset-link token. */
  resetPassword(token: string, newPassword: string) {
    return request<{ message: string }>('/auth/reset-password', {
      method: 'POST',
      body: { token, newPassword },
      auth: false,
    });
  },
  /** Confirm an email address from a verification-link token (Lot X : connecté au compte). */
  verifyEmail(token: string) {
    return request<{ message: string }>('/auth/verify-email', {
      method: 'POST',
      body: { token },
    });
  },
  /** Re-send the email-verification link to the current user. */
  resendVerification() {
    return request<{ message: string }>('/auth/resend-verification', { method: 'POST' });
  },

  // ---- Profiles ----
  getProfile(id: string) {
    return request<Profile>(`/profiles/${id}`);
  },
  updateMyProfile(input: { full_name?: string; phone?: string | null }) {
    return request<Profile>('/profiles/me', { method: 'PATCH', body: input });
  },
  /** Current user's notification preferences (each type enabled by default). */
  getNotificationPrefs() {
    return request<NotificationPrefs>('/profiles/me/notifications');
  },
  updateNotificationPrefs(input: Partial<NotificationPrefs>) {
    return request<NotificationPrefs>('/profiles/me/notifications', { method: 'PATCH', body: input });
  },
  /** Per-type PUSH notification preferences (independent from email). */
  getPushNotificationPrefs() {
    return request<NotificationPrefs>('/profiles/me/push-notifications');
  },
  updatePushNotificationPrefs(input: Partial<NotificationPrefs>) {
    return request<NotificationPrefs>('/profiles/me/push-notifications', { method: 'PATCH', body: input });
  },

  // ---- Web Push ----
  /** VAPID public key; empty string when push is disabled server-side. */
  getPushPublicKey() {
    return request<{ key: string }>('/push/public-key', { auth: false });
  },
  subscribePush(subscription: { endpoint: string; keys: { p256dh: string; auth: string } }) {
    return request<{ ok: true }>('/push/subscribe', { method: 'POST', body: subscription });
  },
  unsubscribePush(endpoint: string) {
    return request<{ ok: true }>('/push/unsubscribe', { method: 'POST', body: { endpoint } });
  },

  // ---- Concierges ----
  listConcierges(params?: { city?: string }) {
    const q = params?.city ? `?city=${encodeURIComponent(params.city)}` : '';
    return request<ConciergeDTO[]>(`/concierges${q}`, { auth: false });
  },
  /** Remet une conciergerie refusée dans la file de validation de l'admin. */
  resubmitConcierge(id: string) {
    return request<ConciergeDTO>(`/concierges/${id}/resubmit`, { method: 'POST' });
  },
  listMyConcierges() {
    return request<ConciergeDTO[]>('/concierges/mine');
  },
  /** File de validation admin : filtres de statut, recherche, pagination. */
  listConciergesAdmin(
    params: { status?: string; q?: string; limit?: number; offset?: number } = {},
  ) {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.q) qs.set('q', params.q);
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.offset !== undefined) qs.set('offset', String(params.offset));
    return request<AdminConciergesDTO>(`/concierges/admin?${qs.toString()}`);
  },
  getConcierge(id: string) {
    return request<ConciergeDTO>(`/concierges/${id}`);
  },
  /** Availability for a booking window. */
  getAvailability(conciergeId: string, start: string, end: string) {
    return request<AvailabilityDTO>(
      `/concierges/${conciergeId}/availability?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
      { auth: false },
    );
  },
  /**
   * Disponibilité de plusieurs sites sur un même créneau, en une requête (au plus
   * {@link AVAILABILITY_BATCH_MAX} identifiants ; un identifiant inconnu est absent).
   */
  getAvailabilities(conciergeIds: string[], start: string, end: string) {
    const q = new URLSearchParams({ ids: conciergeIds.join(','), start, end });
    return request<Record<string, AvailabilityDTO>>(`/concierges/availability?${q.toString()}`, { auth: false });
  },
  /** URL of the Server-Sent Events stream that pushes availability changes. */
  availabilityStreamUrl(conciergeId: string) {
    return `${API_URL}/concierges/${conciergeId}/availability/stream`;
  },
  /** URL of the single SSE stream that pushes changes for ANY concierge (id in the event). */
  availabilityStreamAllUrl() {
    return `${API_URL}/concierges/availability/stream`;
  },
  /**
   * Exchanges the access token for a single-use ticket to open the approvals SSE stream.
   * EventSource can't set an Authorization header, so we pass this short-lived ticket in the
   * URL instead of the real JWT (which would leak into logs/history).
   */
  approvalsStreamTicket() {
    return request<{ ticket: string }>(`/concierges/approvals/ticket`, { method: 'POST' });
  },
  /** URL of the approvals SSE stream for a ticket obtained from {@link approvalsStreamTicket}. */
  approvalsStreamUrl(ticket: string) {
    return `${API_URL}/concierges/approvals/stream?ticket=${encodeURIComponent(ticket)}`;
  },
  /** Subscribable iCal URL for one concierge (owner/admin only). */
  conciergeCalendarUrl(conciergeId: string) {
    return request<{ url: string }>(`/concierges/${conciergeId}/calendar-url`);
  },
  /** Fait tourner le secret du flux : l'ancien lien partagé cesse de fonctionner. */
  regenerateConciergeCalendarUrl(conciergeId: string) {
    return request<{ url: string }>(`/concierges/${conciergeId}/calendar-url/regenerate`, {
      method: 'POST',
    });
  },
  listBlocks(conciergeId: string) {
    return request<BlockDTO[]>(`/concierges/${conciergeId}/blocks`);
  },
  createBlock(
    conciergeId: string,
    input: { start_date: string; end_date: string; spots: number; reason?: string },
  ) {
    return request<BlockDTO>(`/concierges/${conciergeId}/blocks`, { method: 'POST', body: input });
  },
  deleteBlock(conciergeId: string, blockId: string) {
    return request<void>(`/concierges/${conciergeId}/blocks/${blockId}`, { method: 'DELETE' });
  },
  createConcierge(input: Record<string, unknown>) {
    return request<ConciergeDTO>('/concierges', { method: 'POST', body: input });
  },
  updateConcierge(id: string, input: Record<string, unknown>) {
    return request<ConciergeDTO>(`/concierges/${id}`, { method: 'PATCH', body: input });
  },
  deleteConcierge(id: string) {
    return request<void>(`/concierges/${id}`, { method: 'DELETE' });
  },
  approveConcierge(id: string) {
    return request<ConciergeDTO>(`/concierges/${id}/approve`, { method: 'POST' });
  },
  rejectConcierge(id: string, reason?: string) {
    return request<ConciergeDTO>(`/concierges/${id}/reject`, { method: 'POST', body: { reason } });
  },
  updateCapacity(id: string, available_capacity: number, reason?: string) {
    return request<ConciergeDTO>(`/concierges/${id}/capacity`, { method: 'PATCH', body: { available_capacity, reason } });
  },

  // ---- Uploads ----
  /** Upload one or more images (owner/admin). Returns their stored `/uploads/...` paths. */
  async uploadImages(files: File[]): Promise<string[]> {
    const form = new FormData();
    for (const file of files) form.append('files', file);
    const res = await send('/uploads/images', { method: 'POST', body: form });
    const data = await readJson(res);
    if (!res.ok) {
      throw new ApiError(res.status, errorMessage(res, data, 'Envoi de l’image impossible'));
    }
    return ((data?.urls as string[] | undefined) ?? []) as string[];
  },

  // ---- Reservations ----
  listReservations(params?: {
    scope?: 'mine' | 'owner' | 'admin';
    status?: string;
    /** Restreint au sein du scope ; ne l'élargit jamais. */
    conciergeId?: string;
    /** Bornes ISO : ne renvoie que les séjours qui chevauchent [from, to). */
    from?: string;
    to?: string;
    /** Lot J : volet de paiement calculé en base (à régler, historique, contestable). */
    payment?: ReservationPaymentFilter;
    limit?: number;
    /** Lot J : page suivante (« Afficher plus »). */
    offset?: number;
  }) {
    const q = new URLSearchParams();
    if (params?.scope) q.set('scope', params.scope);
    if (params?.status) q.set('status', params.status);
    if (params?.conciergeId) q.set('concierge_id', params.conciergeId);
    if (params?.from) q.set('from', params.from);
    if (params?.to) q.set('to', params.to);
    if (params?.payment) q.set('payment', params.payment);
    if (params?.limit) q.set('limit', String(params.limit));
    if (params?.offset) q.set('offset', String(params.offset));
    const qs = q.toString();
    return request<ReservationDTO[]>(`/reservations${qs ? `?${qs}` : ''}`);
  },
  /**
   * Lot H : combien de réservations la liste aurait sans son plafond (mêmes filtres),
   * calculé en base. Un total ou un onglet affiché se lit ici, pas sur la liste reçue.
   */
  reservationCounts(params?: {
    scope?: 'mine' | 'owner' | 'admin';
    status?: string;
    conciergeId?: string;
    from?: string;
    to?: string;
    payment?: ReservationPaymentFilter;
  }) {
    const q = new URLSearchParams();
    if (params?.scope) q.set('scope', params.scope);
    if (params?.status) q.set('status', params.status);
    if (params?.conciergeId) q.set('concierge_id', params.conciergeId);
    if (params?.from) q.set('from', params.from);
    if (params?.to) q.set('to', params.to);
    if (params?.payment) q.set('payment', params.payment);
    const qs = q.toString();
    return request<ReservationCountsDTO>(`/reservations/counts${qs ? `?${qs}` : ''}`);
  },
  getReservation(id: string) {
    return request<ReservationDTO>(`/reservations/${id}`);
  },
  createReservation(input: {
    concierge_id: string;
    start_date: string;
    end_date: string;
    special_requests?: string | null;
  }) {
    return request<ReservationDTO>('/reservations', { method: 'POST', body: input });
  },
  cancelReservation(id: string) {
    return request<ReservationDTO>(`/reservations/${id}/cancel`, { method: 'POST' });
  },
  /** L'hôte annule : le cycliste est remboursé de tout ce qu'il a payé. */
  ownerCancelReservation(id: string, reason: string) {
    return request<ReservationDTO & { refund_amount: number; cancellation_fee: number; host_penalty?: number }>(
      `/reservations/${id}/owner-cancel`,
      { method: 'POST', body: { reason } },
    );
  },
  /** Tentatives de joindre le cycliste en retard (P1-11), tracées par l'hôte. */
  listContactAttempts(id: string) {
    return request<ContactAttemptDTO[]>(`/reservations/${id}/contact-attempts`);
  },
  /** Trace une tentative ; par email, la plateforme prévient elle-même le cycliste. */
  traceContactAttempt(id: string, input: { channel: ContactChannel; note?: string }) {
    return request<ContactAttemptDTO & { attempts: number; required: number }>(
      `/reservations/${id}/contact-attempts`,
      { method: 'POST', body: input },
    );
  },
  /**
   * L'hôte constate une non-présentation après le délai de grâce et deux tentatives de
   * contact : frais plafonnés, solde remboursé. Photo facultative (Décision 2) : sans elle,
   * frais limités à la première heure (ou au premier jour) ; avec elle, l'hôte atteste
   * qu'elle ne montre ni personne, ni plaque, ni vélo d'un tiers.
   */
  markNoShow(id: string, note: string, photo?: File | null) {
    let body: unknown = { note };
    if (photo) {
      const form = new FormData();
      form.append('note', note);
      form.append('attestation', 'true');
      form.append('photo', photo);
      body = form;
    }
    return request<ReservationDTO & { refund_amount: number; cancellation_fee: number }>(
      `/reservations/${id}/no-show`,
      { method: 'POST', body },
    );
  },
  /** Photo privée d'un constat (hôte du site ou admin), jamais une URL publique. */
  getNoShowPhoto(id: string): Promise<Blob> {
    return downloadBlob(`/reservations/${id}/no-show-photo`, 'Photo indisponible');
  },

  // ---- Payments ----
  /** Mock-mode settle (only when Stripe is disabled server-side). */
  payReservation(reservationId: string) {
    return request<ReservationDTO>(`/payments/${reservationId}/pay`, { method: 'POST' });
  },
  /** Create/reuse a Stripe PaymentIntent. `mock: true` when Stripe is disabled. */
  createPaymentIntent(reservationId: string) {
    return request<{ mock: boolean; client_secret?: string; publishable_key?: string }>(
      `/payments/${reservationId}/intent`,
      { method: 'POST' },
    );
  },
  /** Verify the payment (via Stripe or immediately in mock mode) and settle it. */
  confirmPayment(reservationId: string) {
    return request<ReservationDTO>(`/payments/${reservationId}/confirm`, { method: 'POST' });
  },
  /** Paiement séparé du dépassement constaté au check-out (même parcours : intent puis confirm). */
  createOverstayIntent(reservationId: string) {
    return request<{ mock: boolean; client_secret?: string; publishable_key?: string }>(
      `/payments/${reservationId}/overstay/intent`,
      { method: 'POST' },
    );
  },
  confirmOverstay(reservationId: string) {
    return request<ReservationDTO>(`/payments/${reservationId}/overstay/confirm`, { method: 'POST' });
  },
  /** L'hôte (ou un admin) renonce à un dépassement encore dû. */
  waiveOverstay(id: string, reason: string) {
    return request<ReservationDTO>(`/reservations/${id}/overstay/waive`, { method: 'POST', body: { reason } });
  },
  /** Admin : rembourse tout ou partie d'un dépassement encaissé (motif obligatoire, tracé). */
  refundOverstay(id: string, body: { amount?: number; reason: string }) {
    return request<ReservationDTO & { refund_amount: number }>(`/payments/${id}/overstay/refund`, {
      method: 'POST',
      body,
    });
  },
  /** Admin : dépassements par statut (impayés par défaut), avec leur total. */
  listOverstays(status: OverstayListStatus = 'pending', limit = 100) {
    return request<{ count: number; amount: number; overstays: ReservationDTO[] }>(
      `/admin/overstays?status=${status}&limit=${limit}`,
    );
  },
  /** Reçu PDF de la réservation, ou de son dépassement (`kind: 'overstay'`, document distinct). */
  downloadReceipt(reservationId: string, kind: 'booking' | 'overstay' = 'booking'): Promise<Blob> {
    return downloadBlob(
      `/payments/${reservationId}/${kind === 'overstay' ? 'overstay/receipt' : 'receipt'}`,
      'Téléchargement du reçu impossible',
    );
  },

  // ---- Validation (check-in / check-out) ----
  getValidationByReservation(reservationId: string) {
    return request<ValidationCodeDTO>(`/validation/reservation/${reservationId}`);
  },
  checkInByPin(pin_code: string) {
    return request<ValidationCodeDTO>('/validation/check-in/pin', { method: 'POST', body: { pin_code } });
  },
  checkInByQr(qr_code: string) {
    return request<ValidationCodeDTO>('/validation/check-in/qr', { method: 'POST', body: { qr_code } });
  },
  checkOut(reservation_id: string) {
    return request<{ success: boolean; surcharge: number; overstay_hours: number; billable: boolean }>('/validation/check-out', {
      method: 'POST',
      body: { reservation_id },
    });
  },

  // ---- Reviews ----
  listReviews(conciergeId: string) {
    // Lot N : jeton envoyé s'il existe, pour que le serveur marque `is_mine` (route publique).
    return request<ReviewDTO[]>(`/reviews?concierge_id=${conciergeId}`);
  },
  reviewStats(conciergeId: string) {
    return request<{ average: number; count: number }>(`/reviews/stats?concierge_id=${conciergeId}`, {
      auth: false,
    });
  },
  canReview(reservationId: string) {
    return request<{ canReview: boolean }>(`/reviews/can-review/${reservationId}`);
  },
  createReview(input: { reservation_id: string; rating: number; comment?: string | null }) {
    return request<ReviewDTO>('/reviews', { method: 'POST', body: input });
  },
  updateReview(id: string, input: { rating: number; comment?: string | null }) {
    return request<ReviewDTO>(`/reviews/${id}`, { method: 'PATCH', body: input });
  },
  deleteReview(id: string) {
    return request<void>(`/reviews/${id}`, { method: 'DELETE' });
  },

  // ---- Commissions & payouts ----
  /** Commissions du propriétaire connecté : filtres, période, pagination, totaux. */
  myCommissions(
    params: {
      status?: string;
      concierge_id?: string;
      from?: string;
      to?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) {
    const q = new URLSearchParams();
    if (params.status) q.set('status', params.status);
    if (params.concierge_id) q.set('concierge_id', params.concierge_id);
    if (params.from) q.set('from', params.from);
    if (params.to) q.set('to', params.to);
    if (params.limit !== undefined) q.set('limit', String(params.limit));
    if (params.offset !== undefined) q.set('offset', String(params.offset));
    return request<OwnerCommissionsDTO>(`/commissions/mine?${q.toString()}`);
  },
  /** Lot C — commissions de toute la plateforme (admin) : mêmes filtres que `myCommissions`. */
  adminCommissions(
    params: { status?: string; concierge_id?: string; from?: string; to?: string; limit?: number; offset?: number } = {},
  ) {
    const q = new URLSearchParams();
    if (params.status) q.set('status', params.status);
    if (params.concierge_id) q.set('concierge_id', params.concierge_id);
    if (params.from) q.set('from', params.from);
    if (params.to) q.set('to', params.to);
    if (params.limit !== undefined) q.set('limit', String(params.limit));
    if (params.offset !== undefined) q.set('offset', String(params.offset));
    return request<AdminCommissionsDTO>(`/commissions/admin?${q.toString()}`);
  },
  // ---- Payouts (batch reversements) ----
  /** Lots de reversement, paginés (lot C). */
  listPayouts(
    scope: 'owner' | 'admin' = 'owner',
    params: { status?: string; limit?: number; offset?: number } = {},
  ) {
    const q = new URLSearchParams({ scope });
    if (params.status) q.set('status', params.status);
    if (params.limit !== undefined) q.set('limit', String(params.limit));
    if (params.offset !== undefined) q.set('offset', String(params.offset));
    return request<PayoutsPageDTO>(`/payouts?${q.toString()}`);
  },
  getPayout(id: string) {
    return request<PayoutDTO>(`/payouts/${id}`);
  },
  /** Admin: batch the due commissions into payout runs (optionally disburse now). */
  runPayouts(input: { period_start?: string; period_end?: string; auto_process?: boolean } = {}) {
    return request<{ created: number; payouts: PayoutDTO[] }>('/payouts/run', { method: 'POST', body: input });
  },
  processPayout(id: string) {
    return request<PayoutDTO>(`/payouts/${id}/process`, { method: 'POST' });
  },
  /** Download the payouts accounting export as a CSV Blob. */
  exportPayoutsCsv(scope: 'owner' | 'admin' = 'admin', params?: { status?: string; from?: string; to?: string }) {
    const q = new URLSearchParams({ scope });
    if (params?.status) q.set('status', params.status);
    if (params?.from) q.set('from', params.from);
    if (params?.to) q.set('to', params.to);
    return downloadBlob(`/payouts/export.csv?${q.toString()}`, 'Export CSV impossible');
  },
  /** Download the commission ledger export as a CSV Blob. */
  exportCommissionsCsv(
    scope: 'owner' | 'admin' = 'admin',
    filters: { status?: string; concierge_id?: string; from?: string; to?: string } = {},
  ) {
    const q = new URLSearchParams({ scope });
    if (filters.status) q.set('status', filters.status);
    if (filters.concierge_id) q.set('concierge_id', filters.concierge_id);
    if (filters.from) q.set('from', filters.from);
    if (filters.to) q.set('to', filters.to);
    return downloadBlob(`/commissions/export.csv?${q.toString()}`, 'Export CSV impossible');
  },
  /** Download a payout remittance slip (bordereau) as a PDF Blob. */
  downloadPayoutBordereau(id: string) {
    return downloadBlob(`/payouts/${id}/bordereau`, 'Téléchargement du bordereau impossible');
  },
  retryPayout(id: string) {
    return request<PayoutDTO>(`/payouts/${id}/retry`, { method: 'POST' });
  },
  cancelPayout(id: string) {
    return request<PayoutDTO>(`/payouts/${id}/cancel`, { method: 'POST' });
  },
  /** Lot AB : virements Stripe de lots inconnus de la base ; tant qu'il en reste, aucun lot n'est créé. */
  listUnknownTransfers() {
    return request<{ transfers: UnknownTransferDTO[] }>('/payouts/unknown-transfers');
  },
  acknowledgeUnknownTransfer(transferId: string, note: string) {
    return request<{ ok: true; remaining: number }>(
      `/payouts/unknown-transfers/${encodeURIComponent(transferId)}/acknowledge`,
      { method: 'POST', body: { note } },
    );
  },

  // ---- Pénalités d'annulation des hôtes ----
  /** Paginée (Lot H) : `due_total` est le reste dû de tout le périmètre, calculé par le serveur. */
  listPenalties(
    scope: 'owner' | 'admin' = 'owner',
    params: { status?: string; limit?: number; offset?: number } = {},
  ) {
    const q = new URLSearchParams({ scope });
    if (params.status) q.set('status', params.status);
    if (params.limit != null) q.set('limit', String(params.limit));
    if (params.offset != null) q.set('offset', String(params.offset));
    return request<HostPenaltiesPageDTO>(`/penalties?${q.toString()}`);
  },
  /** Admin : remise d'une pénalité encore due (force majeure, erreur). */
  waivePenalty(id: string, reason: string) {
    return request<HostPenaltyDTO>(`/penalties/${id}/waive`, { method: 'POST', body: { reason } });
  },
  /** Hôte : paiement en ligne du reste dû d'une pénalité (intent puis confirm). */
  createPenaltyIntent(id: string) {
    return request<{ mock: boolean; amount: number; client_secret?: string; publishable_key?: string }>(
      `/penalties/${id}/payment/intent`,
      { method: 'POST' },
    );
  },
  confirmPenaltyPayment(id: string) {
    return request<HostPenaltyDTO>(`/penalties/${id}/payment/confirm`, { method: 'POST' });
  },

  // ---- Annulations répétées (§ 7.3) : décisions admin, jamais automatiques ----
  listSanctions() {
    return request<{ window_days: number; sites: SanctionSiteDTO[] }>('/admin/sanctions');
  },
  openSanctionNotice(conciergeId: string, reason: string) {
    return request<ConciergeDTO>(`/concierges/${conciergeId}/sanction-notice`, { method: 'POST', body: { reason } });
  },
  suspendConcierge(conciergeId: string, reason: string) {
    return request<ConciergeDTO & { recidivism: boolean }>(`/concierges/${conciergeId}/suspend`, { method: 'POST', body: { reason } });
  },
  unsuspendConcierge(conciergeId: string, reason: string) {
    return request<ConciergeDTO>(`/concierges/${conciergeId}/unsuspend`, { method: 'POST', body: { reason } });
  },

  // ---- Disputes (litiges) ----
  /** Litiges paginés (`closed` = résolus ou rejetés). */
  listDisputes(
    scope: 'mine' | 'owner' | 'admin' = 'mine',
    params: { status?: DisputeStatusFilter; limit?: number; offset?: number } = {},
  ) {
    const q = new URLSearchParams({ scope });
    if (params.status) q.set('status', params.status);
    if (params.limit != null) q.set('limit', String(params.limit));
    if (params.offset != null) q.set('offset', String(params.offset));
    return request<DisputesPageDTO>(`/disputes?${q.toString()}`);
  },
  getDispute(id: string) {
    return request<DisputeDTO>(`/disputes/${id}`);
  },
  createDispute(input: { reservation_id: string; reason: string }) {
    return request<DisputeDTO>('/disputes', { method: 'POST', body: input });
  },
  /** Admin: resolve a dispute with a (partial or full) refund. */
  resolveDispute(id: string, input: { refund_amount: number; resolution?: string }) {
    return request<DisputeDTO>(`/disputes/${id}/resolve`, { method: 'POST', body: input });
  },
  /** Admin: reject a dispute (no refund). */
  rejectDispute(id: string, resolution?: string) {
    return request<DisputeDTO>(`/disputes/${id}/reject`, { method: 'POST', body: { resolution } });
  },

  // ---- Payout account (Stripe Connect onboarding, owner) ----
  payoutConnectStatus() {
    return request<{ mock: boolean; configured: boolean; payouts_enabled: boolean }>('/payouts/connect/status');
  },
  /** Start/continue onboarding. Returns an onboarding `url` (real Stripe) or `{ mock, configured }`. */
  payoutConnect() {
    return request<{ mock: boolean; configured?: boolean; url?: string }>('/payouts/connect', { method: 'POST' });
  },

  getCommissionSettings() {
    return request<CommissionSettingsDTO>('/commission-settings', { auth: false });
  },
  /** Create a NEW active commission version (rate + fixed fee); history is preserved. */
  /** Publie une nouvelle version du taux. La justification est exigée par le serveur. */
  createCommissionSettings(input: { commission_rate: number; fixed_fee: number; description: string }) {
    return request<CommissionSettingsDTO>('/commission-settings', { method: 'POST', body: input });
  },
  commissionSettingsHistory() {
    return request<CommissionSettingsDTO[]>('/commission-settings/history');
  },
  /** Lot AL : retire une hausse programmée avant sa prise d'effet. */
  cancelCommissionSettings(id: string) {
    return request<CommissionSettingsDTO>(`/commission-settings/${id}/cancel`, { method: 'POST' });
  },
  /** Lot AL : retire la hausse programmée du barème de pénalité de l'hôte. */
  cancelHostPenaltySchedule() {
    return request<PlatformSettingsDTO>('/config/host-penalty-schedule', { method: 'DELETE' });
  },

  // ---- Lot AL : conformité de l'hôte (D1, D3) et signalements (DSA) ----
  getHostInfo() {
    return request<HostInfoDTO>('/profiles/me/host-info');
  },
  updateHostInfo(input: HostInfoInput) {
    return request<HostInfoDTO>('/profiles/me/host-info', { method: 'PUT', body: input });
  },
  listMyInsurance() {
    return request<{ certificates: InsuranceCertificateDTO[]; current_id: string | null }>('/profiles/me/insurance');
  },
  /** Dépôt de l'attestation (multipart) ; vérifiée ensuite par un admin. */
  async submitInsurance(input: { file: File; insurer: string; policy_number: string; valid_until: string }) {
    const form = new FormData();
    form.append('insurer', input.insurer);
    form.append('policy_number', input.policy_number);
    form.append('valid_until', input.valid_until);
    form.append('attestation', 'true');
    form.append('file', input.file);
    const res = await send('/profiles/me/insurance', { method: 'POST', body: form });
    const data = await readJson(res);
    if (!res.ok) throw new ApiError(res.status, errorMessage(res, data, 'Envoi de l’attestation impossible'));
    return data as unknown as InsuranceCertificateDTO;
  },
  listInsuranceQueue(params: { status: InsuranceCertificateDTO['status']; limit?: number; offset?: number }) {
    const q = new URLSearchParams({ status: params.status, limit: String(params.limit ?? 50), offset: String(params.offset ?? 0) });
    return request<InsuranceQueueDTO>(`/compliance/insurance?${q.toString()}`);
  },
  insuranceFile(id: string) {
    return downloadBlob(`/compliance/insurance/${id}/file`, 'Attestation indisponible');
  },
  acceptInsurance(id: string) {
    return request<InsuranceCertificateDTO>(`/compliance/insurance/${id}/accept`, { method: 'POST', body: {} });
  },
  rejectInsurance(id: string, reason: string) {
    return request<InsuranceCertificateDTO>(`/compliance/insurance/${id}/reject`, { method: 'POST', body: { reason } });
  },
  exportDac7(year: number) {
    return downloadBlob(`/compliance/dac7?year=${year}`, 'Export DAC7 impossible');
  },
  /** Signalement public : avec un compte, ou avec une adresse pour recevoir la décision. */
  reportContent(input: { target_type: ReportTargetType; target_id: string; category: ReportCategory; description: string; email?: string }) {
    return request<{ id: string; status: ReportStatus }>('/reports', { method: 'POST', body: input });
  },
  listMyReports() {
    return request<{ reports: ContentReportDTO[] }>('/reports/mine');
  },
  listContentReports(params: { status: ReportStatus; limit?: number; offset?: number }) {
    const q = new URLSearchParams({ status: params.status, limit: String(params.limit ?? 50), offset: String(params.offset ?? 0) });
    return request<ContentReportsPageDTO>(`/reports?${q.toString()}`);
  },
  decideContentReport(id: string, input: { outcome: 'actioned' | 'dismissed'; decision: string }) {
    return request<ContentReportDTO>(`/reports/${id}/decide`, { method: 'POST', body: input });
  },
  /** Réglages plateforme publics : flags et tarifs proposés. */
  getConfig() {
    return request<PlatformSettingsDTO>('/config', { auth: false });
  },
  /** Admin : modifie un ou plusieurs réglages (tracé au journal d'audit). */
  updateConfig(changes: Partial<PlatformSettingsDTO>) {
    return request<PlatformSettingsDTO>('/config', { method: 'PATCH', body: changes });
  },
  /** Formulaire public /employeurs : la réponse ne renvoie aucune donnée. */
  createEmployerLead(input: EmployerLeadInput) {
    return request<{ ok: true }>('/employer-leads', { method: 'POST', body: input, auth: false });
  },
  listEmployerLeads(status?: EmployerLeadStatus) {
    return request<EmployerLeadDTO[]>(`/employer-leads${status ? `?status=${status}` : ''}`);
  },
  updateEmployerLeadStatus(id: string, status: EmployerLeadStatus) {
    return request<EmployerLeadDTO>(`/employer-leads/${id}`, { method: 'PATCH', body: { status } });
  },
  /** Formulaire public /devenir-hote (funnel hôtes) : la réponse ne renvoie aucune donnée. */
  createHostLead(input: HostLeadInput) {
    return request<{ ok: true }>('/host-leads', { method: 'POST', body: input, auth: false });
  },
  listHostLeads(status?: HostLeadStatus) {
    return request<HostLeadDTO[]>(`/host-leads${status ? `?status=${status}` : ''}`);
  },
  updateHostLeadStatus(id: string, status: HostLeadStatus) {
    return request<HostLeadDTO>(`/host-leads/${id}`, { method: 'PATCH', body: { status } });
  },
  exportHostLeadsCsv(status?: HostLeadStatus) {
    return downloadBlob(`/host-leads/export.csv${status ? `?status=${status}` : ''}`, 'Export CSV impossible');
  },
  // ---- Console opérateur (lot C1) ----
  listMyOrganizations() {
    return request<MyOrganizationDTO[]>('/organizations/me');
  },
  // ---- Invitations aux organisations (lot B) ----
  listMyInvitations() {
    return request<MyInvitationsDTO>('/organizations/invitations/mine');
  },
  acceptInvitation(id: string) {
    return request<MyOrganizationDTO>(`/organizations/invitations/${id}/accept`, { method: 'POST' });
  },
  declineInvitation(id: string) {
    return request<void>(`/organizations/invitations/${id}/decline`, { method: 'POST' });
  },
  getOperatorOverview(orgId: string) {
    return request<OperatorOverviewDTO>(`/operator/${orgId}/overview`);
  },
  listOperatorSites(orgId: string, page: { limit: number; offset: number }) {
    return request<OperatorSitesPageDTO>(`/operator/${orgId}/sites?limit=${page.limit}&offset=${page.offset}`);
  },
  getOperatorSite(orgId: string, siteId: string) {
    return request<OperatorSiteDetailDTO>(`/operator/${orgId}/sites/${siteId}`);
  },
  // ---- Pass en abonnement (lot B3) ----
  /** Lot AM : `immediate_start` = demande expresse de démarrage avant la fin du délai de rétractation. */
  subscribePass(plan_code: 'monthly' | 'yearly', concierge_id: string, immediate_start: boolean) {
    return request<PassSubscription>('/passes', { method: 'POST', body: { plan_code, concierge_id, immediate_start } });
  },
  listMyPasses() {
    return request<PassDTO[]>('/passes/mine');
  },
  /**
   * Rouvre le paiement d'un pass en attente (paiement abandonné) ou impayé (autre carte) :
   * de quoi afficher le formulaire de carte sur la facture ouverte.
   */
  resumePassPayment(id: string) {
    return request<{ client_secret: string; publishable_key: string; amount: number }>(`/passes/${id}/payment`, {
      method: 'POST',
    });
  },
  cancelPass(id: string) {
    return request<PassDTO>(`/passes/${id}/cancel`, { method: 'POST' });
  },
  /** Lot AM : rétractation (14 jours) ou résiliation L215-1, effet immédiat. */
  withdrawPass(id: string) {
    return request<PassWithdrawalResult>(`/passes/${id}/withdraw`, { method: 'POST' });
  },
  // ---- Accès aux sites par pass (lot C2) ----
  getPassCredential(passId: string) {
    return request<PassCredentialDTO>(`/access/passes/${passId}/credential`);
  },
  getOfflineBundle(siteId: string) {
    return request<OfflineBundleDTO>(`/access/sites/${siteId}/offline`);
  },
  /** Contrôle d'une entrée ; `occurred_at` resynchronise une entrée acceptée hors ligne. */
  verifyAccess(body: { site_id: string; qr?: string; pin?: string; occurred_at?: string }) {
    return request<AccessVerifyResult>('/access/verify', { method: 'POST', body });
  },
  revokePassAccess(passId: string, reason: string) {
    return request<{ pass_id: string; access_revoked_at: string | null }>(`/access/passes/${passId}/revoke`, {
      method: 'POST',
      body: { reason },
    });
  },
  // ---- Organisations B2B (lot B2) ----
  listOrganizations(status?: OrganizationStatus) {
    return request<AdminOrganizationDTO[]>(`/organizations${status ? `?status=${status}` : ''}`);
  },
  setOrganizationStatus(id: string, status: 'active' | 'suspended') {
    return request<OrganizationDTO>(`/organizations/${id}/status`, { method: 'PATCH', body: { status } });
  },
  exportEmployerLeadsCsv(status?: EmployerLeadStatus) {
    return downloadBlob(`/employer-leads/export.csv${status ? `?status=${status}` : ''}`, 'Export CSV impossible');
  },
  /** Admin: refund a paid reservation (Stripe refund if configured). */
  /** Remboursement total (admin). Le motif est exigé et consigné au journal d'audit. */
  refundReservation(reservationId: string, reason: string) {
    return request<ReservationDTO>(`/payments/${reservationId}/refund`, {
      method: 'POST',
      body: { reason },
    });
  },

  // ---- Admin ----
  adminStats() {
    return request<{
      users: number;
      concierges: number;
      /** Conciergeries en attente d'approbation. */
      pending: number;
      reservations: number;
      /** GMV, dérivé des commissions — même définition que /admin/reports. */
      revenue: number;
      /** Recette plateforme, commissions remboursées exclues. */
      commission: number;
      open_disputes: number;
      pending_payouts: number;
    }>('/admin/stats');
  },
  /** Comptes, paginés ; `q` cherche dans l'email et le nom, `role` filtre (lot C). */
  adminUsers(params: { q?: string; role?: string; limit?: number; offset?: number } = {}) {
    const q = new URLSearchParams();
    if (params.q) q.set('q', params.q);
    if (params.role) q.set('role', params.role);
    if (params.limit !== undefined) q.set('limit', String(params.limit));
    if (params.offset !== undefined) q.set('offset', String(params.offset));
    return request<AdminUsersPageDTO>(`/admin/users?${q.toString()}`);
  },
  /** Time-series KPIs + breakdowns for the admin reporting dashboard. */
  adminReports(months = 6) {
    return request<AdminReportDTO>(`/admin/reports?months=${months}`);
  },
  /** Série mensuelle + totaux de la période affichée, au format CSV. */
  exportReportsCsv(months = 6) {
    return downloadBlob(`/admin/reports/export.csv?months=${months}`, 'Export CSV impossible');
  },
  /** Time-series KPIs + breakdowns for the owner dashboard (scoped to the owner). */
  ownerStats(months = 6) {
    return request<OwnerStats>(`/owner/stats?months=${months}`);
  },
  /** Remplace le rôle d'un compte. Le serveur refuse de changer celui de l'appelant. */
  setUserRole(userId: string, role: 'cyclist' | 'owner' | 'admin') {
    return request<{ id: string; role: string }>(`/admin/users/${userId}/role`, {
      method: 'PATCH',
      body: { role },
    });
  },
  /** GDPR export (art. 15/20): every record tied to the account, as JSON. */
  exportMyData() {
    return request<Record<string, unknown>>('/profiles/me/export');
  },
  /** GDPR erasure (art. 17): anonymises the account; the current password is required. */
  deleteMyAccount(password: string) {
    return request<void>('/profiles/me', { method: 'DELETE', body: { password } });
  },
  /** Suspends (is_active=false) or reactivates an account; suspension kills its sessions. */
  setUserActive(userId: string, isActive: boolean, reason?: string) {
    return request<{ id: string; is_active: boolean }>(`/admin/users/${userId}/status`, {
      method: 'PATCH',
      body: { is_active: isActive, reason },
    });
  },
  /** General ledger (grand-livre): journal entries + account balances + reconciliation. */
  adminLedger(
    params: {
      type?: string;
      account?: string;
      from?: string;
      to?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) {
    return request<LedgerDTO>(`/admin/ledger?${ledgerQuery(params)}`);
  },
  exportLedgerCsv(params: { type?: string; account?: string; from?: string; to?: string } = {}) {
    return downloadBlob(`/admin/ledger/export.csv?${ledgerQuery(params)}`, 'Export CSV impossible');
  },
  /** Rapprochement avec Stripe (lecture seule) : 30 derniers jours par défaut. */
  reconcileStripe(params: { from?: string; to?: string } = {}) {
    const q = new URLSearchParams();
    if (params.from) q.set('from', params.from);
    if (params.to) q.set('to', params.to);
    const qs = q.toString();
    return request<StripeReconciliationDTO>(`/admin/reconciliation/stripe${qs ? `?${qs}` : ''}`);
  },
  /** Page Intégrations : état des services externes et liste « prêt pour la mise en ligne ». */
  adminIntegrations() {
    return request<IntegrationsDTO>('/admin/integrations');
  },
  /** Test sans effet de bord d'un service ; une panne du service répond `ok: false`. */
  testIntegration(id: string) {
    return request<IntegrationProbeDTO>(`/admin/integrations/${encodeURIComponent(id)}/test`, { method: 'POST' });
  },
  /** Admin audit log of sensitive actions (approvals, role changes, disputes, payouts). */
  adminAuditLogs(
    params: {
      action?: string;
      target_type?: string;
      from?: string;
      to?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) {
    return request<AuditLogsDTO>(`/admin/audit-logs?${auditQuery(params)}`);
  },
  /** Journal d'audit filtré, au format CSV — pour transmission à un auditeur. */
  exportAuditLogsCsv(params: { action?: string; target_type?: string; from?: string; to?: string } = {}) {
    return downloadBlob(`/admin/audit-logs/export.csv?${auditQuery(params)}`, 'Export CSV impossible');
  },
};
