import { env, emailEnabled } from './env.js';

export interface EmailAttachment {
  filename: string;
  content: Buffer;
}

export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
  attachments?: EmailAttachment[];
}

/** Under NODE_ENV=test, sent emails are captured here (not sent) so tests can assert. */
export const sentEmails: SendEmailInput[] = [];

/**
 * Under NODE_ENV=test only: emails to these recipients fail (not captured, `false` returned),
 * to exercise the "provider refused" path without a network.
 */
export const failingEmailRecipients = new Set<string>();

/**
 * Escapes HTML metacharacters before interpolating user-controlled text (names, concierge
 * titles…) into email HTML — prevents HTML/link injection and phishing via those fields.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Lot AE (E4) : délai maximal d'un appel à Resend. */
export const EMAIL_TIMEOUT_MS = 10_000;

/**
 * Sends a transactional email via Resend when RESEND_API_KEY is configured;
 * otherwise logs the email (mock mode) so local dev works without a provider.
 * Best-effort: failures are logged, never thrown to the caller.
 *
 * Lot E : renvoie `true` seulement si l'email est parti (ou capturé en test, journalisé en
 * mode simulé). Une écriture qui n'a de valeur que si l'email arrive — la date d'une mise
 * en demeure — attend ce `true` avant d'être gardée.
 */
export async function sendEmail(input: SendEmailInput): Promise<boolean> {
  if (env.nodeEnv === 'test') {
    if (failingEmailRecipients.has(input.to)) return false;
    sentEmails.push(input);
    return true;
  }
  if (!emailEnabled()) {
    // eslint-disable-next-line no-console
    console.log(`[email:mock] to=${input.to} subject="${input.subject}"` +
      (input.attachments?.length ? ` attachments=${input.attachments.map((a) => a.filename).join(',')}` : ''));
    return true;
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      // Lot AE (E4) : un service qui ne répond pas ne doit pas tenir la tâche des rappels (et son
      // verrou) indéfiniment. Délai dépassé = email non parti (`false`) : rien n'est écrit, le
      // passage suivant réessaie.
      signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${env.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.emailFrom,
        to: input.to,
        subject: input.subject,
        html: input.html,
        attachments: input.attachments?.map((a) => ({
          filename: a.filename,
          content: a.content.toString('base64'),
        })),
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      console.error(`[email] Resend error ${res.status}: ${body}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[email] send failed', err);
    return false;
  }
}

/** Builds the "reset your password" email HTML with a one-time link. */
export function passwordResetEmailHtml(params: {
  customerName: string;
  resetUrl: string;
  expiresInMinutes: number;
}): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">Réinitialisation du mot de passe</p>
      <p>Bonjour ${escapeHtml(params.customerName || '')},</p>
      <p>Vous avez demandé à réinitialiser votre mot de passe. Cliquez sur le bouton
        ci-dessous pour en choisir un nouveau. Ce lien expire dans
        ${params.expiresInMinutes} minutes.</p>
      <p style="margin:24px 0">
        <a href="${params.resetUrl}" style="background:#16a34a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">
          Réinitialiser mon mot de passe
        </a>
      </p>
      <p style="color:#6b7280;font-size:12px">Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :<br>
        <span style="word-break:break-all">${params.resetUrl}</span></p>
      <p style="color:#6b7280;font-size:12px">Si vous n'êtes pas à l'origine de cette demande, ignorez cet email : votre mot de passe reste inchangé.</p>
    </div>`;
}

/** Builds the "new reservation" alert sent to a concierge owner. */
/** Accusé de réception envoyé au prospect employeur (landing /employeurs). */
/**
 * Accusé de réception d'une demande employeur. Lot N : **aucun texte saisi** dans le formulaire
 * public (nom, entreprise) — sinon n'importe qui faisait envoyer par la plateforme un message de
 * son choix à n'importe quelle adresse (relais de spam ou d'hameçonnage, même échappé).
 */
export function employerLeadConfirmationEmailHtml(): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">Offre entreprise</p>
      <p>Bonjour,</p>
      <p>Nous avons bien reçu une demande d'offre entreprise faite avec cette adresse.
        Un membre de l'équipe vous recontacte pour étudier vos besoins. Si vous n'êtes pas à
        l'origine de cette demande, ignorez ce message.</p>
      <p style="color:#6b7280;font-size:12px">Vos coordonnées servent uniquement à traiter cette demande ;
        elles sont conservées au plus 3 ans sans échange.</p>
    </div>`;
}

/** Alerte de l'équipe commerciale : tous les champs viennent du formulaire public, donc échappés. */
export function employerLeadTeamEmailHtml(lead: {
  company: string;
  siret: string | null;
  contactName: string;
  email: string;
  phone: string | null;
  employees: number;
  sites: string | null;
  message: string | null;
}): string {
  const rows: [string, string | number | null][] = [
    ['Entreprise', lead.company],
    ['SIRET', lead.siret],
    ['Contact', lead.contactName],
    ['Email', lead.email],
    ['Téléphone', lead.phone],
    ['Effectif', lead.employees],
    ['Sites', lead.sites],
    ['Message', lead.message],
  ];
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">Nouveau prospect employeur</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0">
        ${rows
          .map(
            ([label, value]) =>
              `<tr><td style="padding:6px 0;color:#6b7280;vertical-align:top">${label}</td>` +
              `<td style="text-align:right">${escapeHtml(String(value ?? '—'))}</td></tr>`,
          )
          .join('')}
      </table>
      <p style="color:#6b7280;font-size:12px">Suivez ce prospect depuis l'espace admin, rubrique Prospects.</p>
    </div>`;
}

/** Libellés des types d'établissement d'un prospect hôte (copie de `src/lib/hostLeads.ts`). */
const HOST_BUSINESS_TYPE_LABELS: Record<string, string> = {
  hotel: 'Hôtel',
  shop: 'Commerce',
  cafe: 'Café, restaurant',
  bike_shop: 'Vélociste',
  parking: 'Parking',
  building: 'Immeuble, bureaux',
  other: 'Autre',
};

/**
 * Accusé de réception d'une demande « Devenir hôte ». Comme pour les employeurs (Lot N) :
 * **aucun texte saisi** dans le formulaire public, pour que la page ne serve pas de relais.
 */
export function hostLeadConfirmationEmailHtml(): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">Devenir hôte</p>
      <p>Bonjour,</p>
      <p>Nous avons bien reçu une demande pour accueillir des vélos avec BikeConciergerie, faite avec
        cette adresse. Un membre de l'équipe vous recontacte pour en parler pendant 15 minutes et
        répondre à vos questions. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.</p>
      <p style="color:#6b7280;font-size:12px">Vos coordonnées servent uniquement à traiter cette demande ;
        elles sont conservées au plus 3 ans sans échange. Vous pouvez demander leur suppression à tout moment.</p>
    </div>`;
}

/** Alerte de l'équipe : tous les champs viennent du formulaire public, donc échappés. */
export function hostLeadTeamEmailHtml(lead: {
  businessName: string;
  businessType: string;
  contactName: string;
  email: string;
  phone: string | null;
  address: string | null;
  spots: number;
  message: string | null;
}): string {
  const rows: [string, string | number | null][] = [
    ['Établissement', lead.businessName],
    ['Type', HOST_BUSINESS_TYPE_LABELS[lead.businessType] ?? lead.businessType],
    ['Contact', lead.contactName],
    ['Email', lead.email],
    ['Téléphone', lead.phone],
    ['Adresse', lead.address],
    ['Places', lead.spots],
    ['Message', lead.message],
  ];
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">Nouveau prospect hôte</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0">
        ${rows
          .map(
            ([label, value]) =>
              `<tr><td style="padding:6px 0;color:#6b7280;vertical-align:top">${label}</td>` +
              `<td style="text-align:right">${escapeHtml(String(value ?? '—'))}</td></tr>`,
          )
          .join('')}
      </table>
      <p style="color:#6b7280;font-size:12px">Suivez ce prospect depuis l'espace admin, rubrique Prospects hôtes.</p>
    </div>`;
}

export function newReservationOwnerEmailHtml(params: {
  ownerName: string;
  conciergeName: string;
  cyclistName: string;
  start: string;
  end: string;
  total: string;
}): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">Nouvelle réservation</p>
      <p>Bonjour ${escapeHtml(params.ownerName || '')},</p>
      <p>Une nouvelle réservation vient d'être créée pour <strong>${escapeHtml(params.conciergeName)}</strong>
        par ${escapeHtml(params.cyclistName || 'un cycliste')}.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0">
        <tr><td style="padding:6px 0;color:#6b7280">Début</td><td style="text-align:right">${params.start}</td></tr>
        <tr><td style="padding:6px 0;color:#6b7280">Fin</td><td style="text-align:right">${params.end}</td></tr>
        <tr><td style="padding:6px 0;color:#6b7280">Montant</td><td style="text-align:right;font-weight:bold">${params.total}</td></tr>
      </table>
      <p style="color:#6b7280;font-size:12px">Retrouvez le détail et gérez le check-in depuis votre espace propriétaire.</p>
    </div>`;
}

/**
 * Annonce au cycliste une décision de l'hôte sur sa réservation payée : annulation
 * (remboursement intégral) ou non-présentation (frais retenus, solde remboursé).
 * Le motif est une saisie de l'hôte : échappé.
 */
export function hostDecisionEmailHtml(params: {
  cyclistName: string;
  conciergeName: string;
  start: string;
  kind: 'owner_cancel' | 'no_show';
  reason?: string;
  refund: string;
  fee?: string;
  hasRefund: boolean;
}): string {
  const noShow = params.kind === 'no_show';
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">${noShow ? 'Non-présentation constatée' : 'Réservation annulée par l\'hôte'}</p>
      <p>Bonjour ${escapeHtml(params.cyclistName || '')},</p>
      <p>${
        noShow
          ? `Vous ne vous êtes pas présenté à <strong>${escapeHtml(params.conciergeName)}</strong> pour votre réservation du ${params.start}. Elle a été clôturée après le délai de grâce.`
          : `<strong>${escapeHtml(params.conciergeName)}</strong> a annulé votre réservation du ${params.start}.`
      }</p>
      ${params.reason ? `<p style="color:#374151">Motif indiqué : ${escapeHtml(params.reason)}</p>` : ''}
      <table style="width:100%;border-collapse:collapse;margin:16px 0">
        ${params.fee ? `<tr><td style="padding:6px 0;color:#6b7280">Frais de non-présentation</td><td style="text-align:right">${params.fee}</td></tr>` : ''}
        <tr><td style="padding:6px 0;color:#6b7280">Montant remboursé</td><td style="text-align:right;font-weight:bold">${params.refund}</td></tr>
      </table>
      ${params.hasRefund ? '<p>Le remboursement est émis sur votre moyen de paiement et vous parvient sous 14 jours au plus tard.</p>' : ''}
      <p style="color:#6b7280;font-size:12px">${
        noShow
          ? 'Vous n\'avez pas pu accéder au site, ou vous contestez ce constat ? Ouvrez une réclamation depuis votre espace dans les 7 jours.'
          : 'Un désaccord ? Vous pouvez ouvrir une réclamation depuis votre espace.'
      }</p>
    </div>`;
}

/**
 * Builds the moderation decision email sent to a concierge owner.
 *
 * Un refus sans motif n'apprend rien au propriétaire : la route l'exige
 * désormais, et le motif est repris ici tel quel (échappé).
 */
export function conciergeDecisionEmailHtml(params: {
  ownerName: string;
  conciergeName: string;
  approved: boolean;
  reason?: string | null;
  ownerUrl: string;
}): string {
  const color = params.approved ? '#16a34a' : '#dc2626';
  const title = params.approved ? 'Conciergerie approuvée' : 'Conciergerie refusée';
  const body = params.approved
    ? `<p>Votre conciergerie <strong>${escapeHtml(params.conciergeName)}</strong> vient d'être approuvée :
         elle est désormais visible des cyclistes et réservable.</p>`
    : `<p>Votre conciergerie <strong>${escapeHtml(params.conciergeName)}</strong> n'a pas été retenue en l'état.</p>
       <p style="background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:12px">
         <strong>Motif :</strong><br>${escapeHtml(params.reason ?? '')}
       </p>
       <p>Corrigez les points signalés depuis votre espace, puis soumettez à nouveau la fiche.</p>`;
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:${color};margin-top:0;font-weight:bold">${title}</p>
      <p>Bonjour ${escapeHtml(params.ownerName || '')},</p>
      ${body}
      <p style="margin:20px 0">
        <a href="${params.ownerUrl}" style="background:#16a34a;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">
          Ouvrir mon espace propriétaire</a>
      </p>
    </div>`;
}

/** Builds the "upcoming reservation" reminder sent to a cyclist. */
export function reservationReminderEmailHtml(params: {
  customerName: string;
  conciergeName: string;
  start: string;
  end: string;
}): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">Rappel de réservation</p>
      <p>Bonjour ${escapeHtml(params.customerName || '')},</p>
      <p>Petit rappel : votre réservation à <strong>${escapeHtml(params.conciergeName)}</strong> approche.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0">
        <tr><td style="padding:6px 0;color:#6b7280">Début</td><td style="text-align:right">${params.start}</td></tr>
        <tr><td style="padding:6px 0;color:#6b7280">Fin</td><td style="text-align:right">${params.end}</td></tr>
      </table>
      <p style="color:#6b7280;font-size:12px">Pensez à votre QR code / code PIN pour le check-in. À bientôt !</p>
    </div>`;
}

/** Builds the "confirm your email" verification email HTML with a one-time link. */
export function emailVerificationEmailHtml(params: {
  customerName: string;
  verifyUrl: string;
  expiresInHours: number;
}): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">Confirmez votre adresse email</p>
      <p>Bonjour ${escapeHtml(params.customerName || '')},</p>
      <p>Bienvenue ! Confirmez votre adresse email en cliquant sur le bouton ci-dessous.
        Il vous sera demandé de vous connecter à votre compte. Ce lien expire dans ${params.expiresInHours} heures.</p>
      <p style="margin:24px 0">
        <a href="${params.verifyUrl}" style="background:#16a34a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">
          Confirmer mon email
        </a>
      </p>
      <p style="color:#6b7280;font-size:12px">Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :<br>
        <span style="word-break:break-all">${params.verifyUrl}</span></p>
      <p style="color:#6b7280;font-size:12px">Si vous n'êtes pas à l'origine de cette inscription, ne cliquez pas sur ce lien.
        Pour reprendre l'adresse, utilisez « Mot de passe oublié ».</p>
    </div>`;
}

/**
 * Dépassement de l'heure de fin : somme due (`due`), reçu (`paid`) ou abandon (`waived`).
 * Le vélo est toujours rendu : cet email ne conditionne rien, il informe.
 */
export function overstayEmailHtml(params: {
  customerName: string;
  conciergeName: string;
  hours: number;
  amount: string;
  kind: 'due' | 'paid' | 'waived' | 'reminder' | 'refunded';
  /** Relance : la dernière vaut mise en demeure (DECISIONS_JURIDIQUES § 7.1). */
  final?: boolean;
  /** Mise en demeure annonçant la restriction (cycliste ayant accepté les CGU qui la prévoient). */
  formalNotice?: boolean;
  noticeDays?: number;
  payUrl: string;
}): string {
  const title = {
    due: 'Dépassement à régler',
    paid: 'Dépassement réglé',
    waived: 'Dépassement annulé',
    reminder: params.final ? 'Mise en demeure : dépassement à régler' : 'Rappel : dépassement à régler',
    refunded: 'Dépassement remboursé',
  }[params.kind];
  const site = `<strong>${escapeHtml(params.conciergeName)}</strong>`;
  const body = {
    due: `Vous avez récupéré votre vélo à ${site} après l'heure de fin de votre réservation. Conformément aux conditions générales, le dépassement est facturé par heure entamée au tarif horaire du site, après 15 minutes de tolérance.`,
    paid: `Nous avons bien reçu le règlement de votre dépassement à ${site}. Votre reçu est joint à cet email (PDF).`,
    waived: `Le dépassement constaté à ${site} a été annulé : vous n'avez rien à régler.`,
    reminder: params.final
      ? `Malgré nos rappels, le dépassement constaté lors du retrait de votre vélo à ${site} n'est pas réglé. Nous vous mettons en demeure de régler le montant ci-dessous sous ${params.noticeDays ?? 8} jours, en ligne depuis votre espace.${
          params.formalNotice
            ? ` Passé ce délai, et conformément à l'article 7 des conditions générales, aucune nouvelle réservation ni aucun nouveau pass ne pourra être pris depuis votre compte jusqu'au paiement, qui lèvera aussitôt cette restriction. Vos réservations déjà payées ne sont pas concernées.`
            : ' Le montant reste dû.'
        } Aucuns frais de recouvrement ne vous seront facturés.`
      : `Le dépassement constaté lors du retrait de votre vélo à ${site} n'est pas encore réglé. Vous pouvez le régler en ligne depuis votre espace.`,
    refunded: `Le remboursement de votre dépassement à ${site} est émis sur votre moyen de paiement ; il vous parvient sous 14 jours au plus tard.`,
  }[params.kind];
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">${title}</p>
      <p>Bonjour ${escapeHtml(params.customerName || '')},</p>
      <p>${body}</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0">
        <tr><td style="padding:6px 0;color:#6b7280">Heures facturées</td><td style="text-align:right">${params.hours}</td></tr>
        <tr><td style="padding:6px 0;color:#6b7280">${params.kind === 'refunded' ? 'Montant remboursé' : 'Montant'}</td><td style="text-align:right;font-weight:bold">${params.amount}</td></tr>
      </table>
      ${
        params.kind === 'due' || params.kind === 'reminder'
          ? `<p><a href="${escapeHtml(params.payUrl)}" style="background:#16a34a;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Régler le dépassement</a></p>
      <p style="color:#6b7280;font-size:12px">Vous contestez ce constat ? Ouvrez une réclamation depuis votre espace.</p>`
          : ''
      }
    </div>`;
}

/** Builds the confirmation email HTML for a paid reservation. */
export function receiptEmailHtml(params: {
  customerName: string;
  conciergeName: string;
  total: string;
  start: string;
  end: string;
}): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">Confirmation de paiement</p>
      <p>Bonjour ${escapeHtml(params.customerName || '')},</p>
      <p>Votre réservation à <strong>${escapeHtml(params.conciergeName)}</strong> est confirmée et payée.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0">
        <tr><td style="padding:6px 0;color:#6b7280">Début</td><td style="text-align:right">${params.start}</td></tr>
        <tr><td style="padding:6px 0;color:#6b7280">Fin</td><td style="text-align:right">${params.end}</td></tr>
        <tr><td style="padding:6px 0;color:#6b7280">Montant payé</td><td style="text-align:right;font-weight:bold;color:#16a34a">${params.total}</td></tr>
      </table>
      <p>Votre reçu est joint à cet email (PDF) et disponible dans votre espace.</p>
      <p style="color:#6b7280;font-size:12px">Merci d'avoir utilisé BikeConciergerie.</p>
    </div>`;
}

/**
 * Annulations répétées (DECISIONS_JURIDIQUES § 7.3) : avertissement automatique, ouverture de
 * la procédure (observations sous 7 jours), suspension motivée, levée. Le motif est saisi par
 * un admin : échappé comme toute donnée interpolée.
 */
export function sanctionEmailHtml(params: {
  kind: 'warning' | 'notice' | 'suspended' | 'lifted';
  ownerName: string;
  conciergeName: string;
  count?: number;
  windowDays?: number;
  observationDays?: number;
  until?: string;
  reason?: string;
  url: string;
}): string {
  const site = `<strong>${escapeHtml(params.conciergeName)}</strong>`;
  const title = {
    warning: 'Avertissement : annulations répétées',
    notice: 'Ouverture d’une procédure : annulations répétées',
    suspended: 'Suspension des nouvelles réservations',
    lifted: 'Fin de la suspension',
  }[params.kind];
  const body = {
    warning: `Vous avez annulé ${params.count ?? 2} réservations payées à ${site} au cours des ${params.windowDays ?? 90} derniers jours. Conformément à l'article 6 des conditions générales, à partir de trois annulations sur cette période, la plateforme peut, après vous avoir invité à présenter vos observations, suspendre les nouvelles réservations du site pendant 30 jours. Les annulations pour force majeure reconnue ne sont pas comptées : signalez-les-nous.`,
    notice: `Plusieurs réservations payées ont été annulées à ${site} au cours des 90 derniers jours. Nous envisageons de suspendre les nouvelles réservations de ce site pendant 30 jours. Vous pouvez nous présenter vos observations, en répondant à cet email, dans un délai de ${params.observationDays ?? 7} jours. Aucune décision ne sera prise avant.`,
    suspended: `Après examen de vos observations, les nouvelles réservations de ${site} sont suspendues jusqu'au ${escapeHtml(params.until ?? '')}. Les réservations déjà payées sont maintenues et doivent être honorées. Vous pouvez contester cette décision en répondant à cet email.`,
    lifted: `La suspension des nouvelles réservations de ${site} est levée : le site est de nouveau réservable.`,
  }[params.kind];
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">${title}</p>
      <p>Bonjour ${escapeHtml(params.ownerName || '')},</p>
      <p>${body}</p>
      ${params.reason ? `<p><strong>Motif :</strong> ${escapeHtml(params.reason)}</p>` : ''}
      <p><a href="${escapeHtml(params.url)}" style="color:#16a34a">Voir mes conciergeries</a></p>
    </div>`;
}

/**
 * Pénalité qu'aucun versement ne couvre (DECISIONS_JURIDIQUES § 7.2) : facture payable sous
 * 30 jours, puis mise en demeure à l'échéance.
 */
export function penaltyEmailHtml(params: {
  kind: 'invoice' | 'formal_notice';
  ownerName: string;
  amount: string;
  dueDate: string;
  /** La mise en demeure annonce le blocage des nouveaux sites (CGU acceptées). */
  announceBlock?: boolean;
  payUrl: string;
}): string {
  const title = params.kind === 'invoice' ? 'Pénalité d’annulation à régler' : 'Mise en demeure : pénalité d’annulation';
  const body =
    params.kind === 'invoice'
      ? `Aucun versement n'a pu compenser la pénalité d'annulation restant due depuis 60 jours. Conformément à l'article 6 des conditions générales, elle vous est facturée et doit être réglée avant le ${escapeHtml(params.dueDate)}.`
      : `La pénalité d'annulation qui vous a été facturée n'a pas été réglée à son échéance du ${escapeHtml(params.dueDate)}. Nous vous mettons en demeure de la régler sans délai.${
          params.announceBlock
            ? ` Jusqu'à complet paiement, et conformément à l'article 6 des conditions générales, vous ne pouvez plus mettre en ligne de nouvelle conciergerie ; vos sites existants et leurs réservations ne sont pas affectés.`
            : ''
        }`;
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">${title}</p>
      <p>Bonjour ${escapeHtml(params.ownerName || '')},</p>
      <p>${body}</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0">
        <tr><td style="padding:6px 0;color:#6b7280">Montant dû</td><td style="text-align:right;font-weight:bold">${params.amount}</td></tr>
      </table>
      <p><a href="${escapeHtml(params.payUrl)}" style="background:#16a34a;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Régler la pénalité</a></p>
      <p style="color:#6b7280;font-size:12px">Vous contestez cette pénalité ? Répondez à cet email.</p>
    </div>`;
}

/**
 * P1-11 — tentative de contact par email avant un constat de non-présentation (§ 2.3) :
 * le cycliste est attendu, il peut prévenir ou annuler. Aucune saisie de l'hôte n'y figure.
 */
export function noShowContactEmailHtml(params: {
  cyclistName: string;
  conciergeName: string;
  start: string;
  graceEnd: string;
}): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">Votre hôte vous attend</p>
      <p>Bonjour ${escapeHtml(params.cyclistName || '')},</p>
      <p><strong>${escapeHtml(params.conciergeName)}</strong> vous attendait pour votre réservation du ${params.start} et ne vous a pas vu arriver.</p>
      <p>Vous êtes en route ou retenu ? Présentez-vous ou prévenez l'hôte. Sans nouvelles de votre part, la non-présentation pourra être constatée à partir du ${params.graceEnd} : des frais plafonnés seraient alors retenus et le solde vous serait remboursé.</p>
      <p style="color:#6b7280;font-size:12px">Vous n'avez pas pu accéder au site ? Signalez-le depuis votre espace : la plateforme arbitre.</p>
    </div>`;
}

/** P1-11 — la place libérée par une non-présentation a été relouée : une part des frais est rendue (§ 2.2). */
export function noShowReletEmailHtml(params: {
  cyclistName: string;
  conciergeName: string;
  start: string;
  refund: string;
}): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">Frais de non-présentation réduits</p>
      <p>Bonjour ${escapeHtml(params.cyclistName || '')},</p>
      <p>La place que vous aviez réservée à <strong>${escapeHtml(params.conciergeName)}</strong> pour le ${params.start} a été relouée à un autre cycliste. Les frais de non-présentation sont réduits d'autant.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0">
        <tr><td style="padding:6px 0;color:#6b7280">Montant remboursé</td><td style="text-align:right;font-weight:bold">${params.refund}</td></tr>
      </table>
      <p>Le remboursement est émis sur votre moyen de paiement et vous parvient sous 14 jours au plus tard.</p>
    </div>`;
}

const ORG_ROLE_LABELS: Record<string, string> = {
  owner: 'responsable (owner)',
  manager: 'gestionnaire',
  staff: 'personnel',
  billing: 'facturation',
};

/**
 * Lot B — invitation à rejoindre une organisation. Le nom de l'organisation est une saisie
 * libre de son créateur : toujours échappé. L'objet de l'email est fixe (aucune saisie dans
 * un en-tête).
 */
export function organizationInvitationEmailHtml(params: {
  orgName: string;
  role: string;
  expiresAt: Date;
  url: string;
}): string {
  const role = ORG_ROLE_LABELS[params.role] ?? params.role;
  const expires = params.expiresAt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p>Bonjour,</p>
      <p>Vous êtes invité·e à rejoindre l'organisation <strong>${escapeHtml(params.orgName)}</strong>
         en tant que <strong>${escapeHtml(role)}</strong>.</p>
      <p>Connectez-vous (ou créez votre compte) avec cette adresse email, puis acceptez ou refusez
         l'invitation depuis votre profil. Rien n'est partagé avec l'organisation tant que vous
         n'avez pas accepté.</p>
      <p style="margin:20px 0">
        <a href="${params.url}" style="background:#16a34a;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">
          Voir l'invitation</a>
      </p>
      <p style="color:#6b7280;font-size:13px">Invitation valable jusqu'au ${escapeHtml(expires)}.
         Si vous ne connaissez pas cette organisation, ignorez simplement ce message.</p>
    </div>`;
}

/**
 * Lot AK (D5) : avertissement envoyé 30 jours avant l'effacement d'un compte resté sans
 * connexion. Une connexion suffit à le garder ; sinon il est anonymisé (comptabilité conservée).
 */
export function inactivityNoticeEmailHtml(params: {
  customerName: string;
  loginUrl: string;
  eraseOn: string;
  inactiveYears: number;
}): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">Votre compte va être supprimé</p>
      <p>Bonjour ${escapeHtml(params.customerName || '')},</p>
      <p>Vous ne vous êtes pas connecté·e à BikeConciergerie depuis ${params.inactiveYears} ans. Pour ne pas
        garder vos données plus longtemps que nécessaire, votre compte sera supprimé le
        <strong>${escapeHtml(params.eraseOn)}</strong>.</p>
      <p>Pour le garder, il suffit de vous connecter avant cette date.</p>
      <p style="margin:24px 0">
        <a href="${params.loginUrl}" style="background:#16a34a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">
          Me connecter
        </a>
      </p>
      <p style="color:#6b7280;font-size:12px">La suppression retire votre nom, votre email et vos préférences ; les pièces
        comptables (réservations, paiements) sont conservées sans vous identifier, comme la loi l'exige.</p>
    </div>`;
}

/**
 * Lot AK (D7) : rappel du médiateur de la consommation dans la décision d'un litige (Code de la
 * consommation L616-1). Vide si le médiateur n'est pas encore renseigné dans les réglages.
 */
export function mediatorNoticeHtml(mediator: { name: string; url: string; address: string }): string {
  if (!mediator.name || !mediator.url) return '';
  const address = mediator.address ? `, ${escapeHtml(mediator.address)}` : '';
  return `<p style="color:#6b7280;font-size:12px">Si cette réponse ne vous satisfait pas, vous pouvez saisir gratuitement
    le médiateur de la consommation dans un délai d'un an : ${escapeHtml(mediator.name)}
    (<a href="${escapeHtml(mediator.url)}">${escapeHtml(mediator.url)}</a>${address}).</p>`;
}

const box = (title: string, body: string) => `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">${title}</p>
      ${body}
    </div>`;

/** Lot AL (D3, P2B art. 3) : annonce d'une modification des conditions faites aux hôtes. */
export function hostTermsNoticeEmailHtml(params: {
  customerName: string;
  change: string;
  effectiveOn: string;
  noticeDays: number;
  dashboardUrl: string;
}): string {
  return box(
    'Évolution de vos conditions',
    `<p>Bonjour ${escapeHtml(params.customerName || '')},</p>
      <p>Les conditions de la plateforme évoluent : ${escapeHtml(params.change)}.</p>
      <p>Ce changement prendra effet le <strong>${escapeHtml(params.effectiveOn)}</strong>, au moins
        ${params.noticeDays} jours après cette annonce. Les réservations déjà payées gardent leurs conditions.</p>
      <p>Si vous ne les acceptez pas, vous pouvez fermer vos fiches avant cette date, sans frais.</p>
      <p style="margin:24px 0"><a href="${params.dashboardUrl}" style="background:#16a34a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">Mon espace hôte</a></p>`,
  );
}

/** Lot AL (D1) : échéance de l'attestation d'assurance de l'hôte (bientôt, ou passée). */
export function insuranceExpiryEmailHtml(params: { customerName: string; validUntil: string; expired: boolean; profileUrl: string }): string {
  const lead = params.expired
    ? `Votre attestation d'assurance a expiré le <strong>${escapeHtml(params.validUntil)}</strong>.`
    : `Votre attestation d'assurance arrive à échéance le <strong>${escapeHtml(params.validUntil)}</strong>.`;
  return box(
    "Attestation d'assurance",
    `<p>Bonjour ${escapeHtml(params.customerName || '')},</p>
      <p>${lead} Déposez la nouvelle attestation dans votre profil : elle est exigée pour accueillir des vélos.</p>
      <p style="margin:24px 0"><a href="${params.profileUrl}" style="background:#16a34a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">Déposer mon attestation</a></p>`,
  );
}

/** Lot AL (D1) : décision d'un admin sur une attestation (le motif d'un refus est échappé). */
export function insuranceDecisionEmailHtml(params: { customerName: string; accepted: boolean; reason: string; profileUrl: string }): string {
  const body = params.accepted
    ? '<p>Votre attestation d\'assurance a été vérifiée et acceptée.</p>'
    : `<p>Votre attestation d'assurance n'a pas pu être acceptée : ${escapeHtml(params.reason)}</p>
       <p>Déposez une attestation conforme depuis votre profil.</p>`;
  return box(
    "Attestation d'assurance",
    `<p>Bonjour ${escapeHtml(params.customerName || '')},</p>${body}
      <p style="margin:24px 0"><a href="${params.profileUrl}" style="background:#16a34a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">Mon profil</a></p>`,
  );
}

/**
 * Lot AL (DSA art. 16) : accusé de réception d'un signalement. Texte fixe : rien de ce que le
 * signalant a saisi n'y figure (un formulaire public ne doit pas servir de relais d'emails).
 */
export function reportReceivedEmailHtml(): string {
  return box(
    'Signalement reçu',
    `<p>Bonjour,</p>
      <p>Nous avons bien reçu votre signalement. Il sera examiné par notre équipe, qui vous informera de sa décision.</p>`,
  );
}

/** Lot AL (DSA art. 16-17) : décision motivée, au signalant ou à l'auteur du contenu visé. */
export function reportDecisionEmailHtml(params: { audience: 'reporter' | 'author'; actioned: boolean; decision: string; target: string }): string {
  const outcome = params.actioned
    ? params.audience === 'reporter'
      ? 'Après examen, nous avons pris des mesures sur le contenu signalé.'
      : `Après un signalement, nous avons pris des mesures sur votre contenu (${escapeHtml(params.target)}).`
    : 'Après examen, le contenu signalé ne nous paraît contraire ni à la loi ni à nos conditions : il reste en ligne.';
  return box(
    params.audience === 'reporter' ? 'Décision sur votre signalement' : 'Décision sur votre contenu',
    `<p>Bonjour,</p>
      <p>${outcome}</p>
      <p>Motifs : ${escapeHtml(params.decision)}</p>
      <p style="color:#6b7280;font-size:12px">Vous pouvez contester cette décision en répondant à cet email ; elle sera
        réexaminée par une autre personne de l'équipe.</p>`,
  );
}

/**
 * Lot AM (L221-21) : accusé de réception d'une rétractation (ou d'une résiliation L215-1) sur
 * support durable. Montants déjà formatés par l'appelant ; textes saisis : aucun.
 */
export function passWithdrawalEmailHtml(params: {
  customerName: string;
  siteName: string;
  kind: 'withdrawal' | 'termination';
  at: string;
  refunded: string;
  retained: string;
  passesUrl: string;
}): string {
  const what =
    params.kind === 'withdrawal'
      ? `Nous avons bien reçu votre rétractation du pass <strong>${escapeHtml(params.siteName)}</strong>, le ${escapeHtml(params.at)}.`
      : `Nous avons bien reçu la résiliation de votre pass <strong>${escapeHtml(params.siteName)}</strong>, le ${escapeHtml(params.at)}. Le pass annuel a été reconduit sans que le rappel prévu par l'article L215-1 du Code de la consommation vous soit parvenu : vous pouvez y mettre fin à tout moment.`;
  return box(
    params.kind === 'withdrawal' ? 'Rétractation enregistrée' : 'Résiliation enregistrée',
    `<p>Bonjour ${escapeHtml(params.customerName || '')},</p>
      <p>${what} Le pass prend fin immédiatement et ne sera plus prélevé.</p>
      <p>Montant remboursé : <strong>${escapeHtml(params.refunded)}</strong> (sur le moyen de paiement utilisé, sous 14 jours au plus).<br/>
      Montant conservé pour la période déjà écoulée : <strong>${escapeHtml(params.retained)}</strong>.</p>
      <p style="margin:24px 0"><a href="${params.passesUrl}" style="background:#16a34a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">Mes pass</a></p>`,
  );
}

/**
 * Lot AM (L215-1) : rappel, entre trois mois et un mois avant la fin de la période, de la
 * possibilité de ne pas reconduire un pass annuel. Texte fixe, montants formatés par l'appelant.
 */
export function passRenewalNoticeEmailHtml(params: {
  customerName: string;
  siteName: string;
  endsAt: string;
  price: string;
  passesUrl: string;
}): string {
  return box(
    'Reconduction de votre pass annuel',
    `<p>Bonjour ${escapeHtml(params.customerName || '')},</p>
      <p>Votre pass annuel <strong>${escapeHtml(params.siteName)}</strong> se termine le <strong>${escapeHtml(params.endsAt)}</strong>.
      Sauf résiliation de votre part, il sera reconduit automatiquement pour un an, au prix de <strong>${escapeHtml(params.price)}</strong>.</p>
      <p>Vous pouvez refuser cette reconduction, sans frais, en résiliant le pass avant cette date depuis la page « Mes pass » :
      il restera valable jusqu'au ${escapeHtml(params.endsAt)}, puis ne sera plus prélevé.</p>
      <p style="font-size:13px;color:#555">Information prévue par l'article L215-1 du Code de la consommation.</p>
      <p style="margin:24px 0"><a href="${params.passesUrl}" style="background:#16a34a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">Gérer mon pass</a></p>`,
  );
}
