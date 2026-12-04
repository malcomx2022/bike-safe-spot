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

/**
 * Sends a transactional email via Resend when RESEND_API_KEY is configured;
 * otherwise logs the email (mock mode) so local dev works without a provider.
 * Best-effort: failures are logged, never thrown to the caller.
 */
export async function sendEmail(input: SendEmailInput): Promise<void> {
  if (env.nodeEnv === 'test') {
    sentEmails.push(input);
    return;
  }
  if (!emailEnabled()) {
    // eslint-disable-next-line no-console
    console.log(`[email:mock] to=${input.to} subject="${input.subject}"` +
      (input.attachments?.length ? ` attachments=${input.attachments.map((a) => a.filename).join(',')}` : ''));
    return;
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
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
      // eslint-disable-next-line no-console
      console.error(`[email] Resend error ${res.status}: ${body}`);
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[email] send failed', err);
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
export function employerLeadConfirmationEmailHtml(params: { contactName: string; company: string }): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111827">
      <h2 style="color:#16a34a;margin-bottom:4px">BikeConciergerie</h2>
      <p style="color:#6b7280;margin-top:0">Offre entreprise</p>
      <p>Bonjour ${escapeHtml(params.contactName)},</p>
      <p>Nous avons bien reçu votre demande pour <strong>${escapeHtml(params.company)}</strong>.
        Un membre de l'équipe vous recontacte pour étudier vos besoins.</p>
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
        Ce lien expire dans ${params.expiresInHours} heures.</p>
      <p style="margin:24px 0">
        <a href="${params.verifyUrl}" style="background:#16a34a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">
          Confirmer mon email
        </a>
      </p>
      <p style="color:#6b7280;font-size:12px">Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :<br>
        <span style="word-break:break-all">${params.verifyUrl}</span></p>
      <p style="color:#6b7280;font-size:12px">Si vous n'êtes pas à l'origine de cette inscription, ignorez cet email.</p>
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
  /** Relance : la dernière le dit. */
  final?: boolean;
  payUrl: string;
}): string {
  const title = {
    due: 'Dépassement à régler',
    paid: 'Dépassement réglé',
    waived: 'Dépassement annulé',
    reminder: params.final ? 'Dernier rappel : dépassement à régler' : 'Rappel : dépassement à régler',
    refunded: 'Dépassement remboursé',
  }[params.kind];
  const site = `<strong>${escapeHtml(params.conciergeName)}</strong>`;
  const body = {
    due: `Vous avez récupéré votre vélo à ${site} après l'heure de fin de votre réservation. Conformément aux conditions générales, le dépassement est facturé par heure entamée au tarif horaire du site, après 15 minutes de tolérance.`,
    paid: `Nous avons bien reçu le règlement de votre dépassement à ${site}. Votre reçu est joint à cet email (PDF).`,
    waived: `Le dépassement constaté à ${site} a été annulé : vous n'avez rien à régler.`,
    reminder: `Le dépassement constaté lors du retrait de votre vélo à ${site} n'est pas encore réglé. Vous pouvez le régler en ligne depuis votre espace.${params.final ? ' Ceci est le dernier rappel automatique ; le montant reste dû.' : ''}`,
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
