import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { sendEmail, escapeHtml } from './email.js';

/**
 * Alerte des admins par email (argent : webhook Stripe, reprises, versements — Lot AB : sortie
 * de `stripeSync.ts` pour servir aussi aux versements). Best-effort : un échec d'envoi ne doit
 * ni faire rejouer un webhook ni casser une tâche.
 */
export async function alertAdmins(subject: string, lines: string[]) {
  try {
    const admins = await prisma.user.findMany({
      where: { isActive: true, roles: { some: { role: 'admin' } } },
      select: { email: true },
    });
    const html = `<div style="font-family:Arial,sans-serif"><h2 style="color:#b91c1c">BikeConciergerie — alerte paiement</h2>${lines
      .map((l) => `<p>${escapeHtml(l)}</p>`)
      .join('')}</div>`;
    await Promise.all(admins.map((a) => sendEmail({ to: a.email, subject, html })));
  } catch (err) {
    logger.error('stripe.admin_alert_failed', { error: err instanceof Error ? err.message : String(err) });
  }
}
