// Formatage monétaire unique de l'application. Le serveur expose une devise
// configurable (`STRIPE_CURRENCY`) mais ne la renvoie pas encore au client :
// tant que ce n'est pas le cas, l'euro reste le défaut, centralisé ici plutôt
// que dispersé en « {montant} € » dans les pages.
const DEFAULT_CURRENCY = 'EUR';

export function formatMoney(amount: number | string, currency = DEFAULT_CURRENCY): string {
  const value = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(value);
}
