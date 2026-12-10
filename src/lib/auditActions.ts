/**
 * Libellés des actions du journal d'audit.
 *
 * Cette table doit couvrir l'intégralité de l'union `AuditAction`
 * (`server/src/audit.ts`) : le sélecteur de filtre de `/admin/audit` n'est
 * construit qu'à partir d'elle, si bien qu'une action absente d'ici devient
 * introuvable — dix l'étaient, dont sept ajoutées au journal sans que cette
 * page suive. `src/lib/auditActions.test.ts` échoue désormais si l'écart
 * réapparaît.
 */
export type AuditVariant = 'default' | 'secondary' | 'destructive' | 'outline';

/**
 * Familles affichées dans le sélecteur de filtre. Trente-cinq actions à plat
 * forment une liste illisible ; l'ordre ci-dessous est celui du menu.
 */
export const AUDIT_GROUPS = [
  'Modération',
  'Comptes',
  'Litiges',
  'Argent',
  'Conciergeries',
  'Sécurité du compte',
] as const;

export type AuditGroup = (typeof AUDIT_GROUPS)[number];

export const AUDIT_ACTIONS: Record<
  string,
  { label: string; variant: AuditVariant; group: AuditGroup }
> = {
  // Modération des conciergeries (admin)
  'concierge.approve': { label: 'Conciergerie approuvée', variant: 'default', group: 'Modération' },
  'concierge.reject': { label: 'Conciergerie rejetée', variant: 'destructive', group: 'Modération' },
  'concierge.sanction_notice': { label: 'Procédure ouverte (annulations répétées)', variant: 'secondary', group: 'Modération' },
  'concierge.suspend': { label: 'Conciergerie suspendue', variant: 'destructive', group: 'Modération' },
  'concierge.unsuspend': { label: 'Suspension levée', variant: 'default', group: 'Modération' },
  // Lot AL : conformité de l'hôte (D1, D3) et signalements (DSA)
  'insurance.accept': { label: 'Attestation d’assurance acceptée', variant: 'default', group: 'Modération' },
  'insurance.reject': { label: 'Attestation d’assurance refusée', variant: 'destructive', group: 'Modération' },
  'insurance.read': { label: 'Attestation d’assurance consultée', variant: 'outline', group: 'Modération' },
  'report.decide': { label: 'Signalement tranché', variant: 'secondary', group: 'Modération' },
  'dac7.export': { label: 'Export DAC7', variant: 'outline', group: 'Argent' },
  'host_penalty.schedule_cancel': { label: 'Hausse du barème de pénalité retirée', variant: 'secondary', group: 'Argent' },
  'commission.schedule_cancel': { label: 'Hausse de commission retirée', variant: 'secondary', group: 'Argent' },
  'host_info.update': { label: 'Statut d’hôte déclaré', variant: 'outline', group: 'Conciergeries' },
  'insurance.submit': { label: 'Attestation d’assurance déposée', variant: 'outline', group: 'Conciergeries' },

  // Comptes (admin)
  'user.role_change': { label: 'Changement de rôle', variant: 'secondary', group: 'Comptes' },
  'user.suspend': { label: 'Compte suspendu', variant: 'destructive', group: 'Comptes' },
  'user.reactivate': { label: 'Compte réactivé', variant: 'default', group: 'Comptes' },
  'user.delete': { label: 'Compte supprimé', variant: 'destructive', group: 'Comptes' },
  'user.inactive_erase': { label: 'Compte inactif supprimé (3 ans)', variant: 'destructive', group: 'Comptes' },
  'gdpr.stripe_customer_erase_failed': {
    label: 'Client Stripe à supprimer (effacement)',
    variant: 'destructive',
    group: 'Comptes',
  },
  'terms.accept': { label: 'Nouvelles CGU acceptées', variant: 'secondary', group: 'Comptes' },

  // Litiges (admin)
  'dispute.resolve': { label: 'Litige résolu', variant: 'default', group: 'Litiges' },
  'dispute.reject': { label: 'Litige rejeté', variant: 'destructive', group: 'Litiges' },

  // Argent (admin)
  'payout.run': { label: 'Reversements générés', variant: 'secondary', group: 'Argent' },
  'payout.unknown_transfers': { label: 'Versements suspendus : virement Stripe inconnu', variant: 'destructive', group: 'Argent' },
  'payout.transfer_acknowledge': { label: 'Virement inconnu reconnu', variant: 'secondary', group: 'Argent' },
  'payout.process': { label: 'Reversement versé', variant: 'default', group: 'Argent' },
  'payout.retry': { label: 'Reversement relancé', variant: 'secondary', group: 'Argent' },
  'payout.cancel': { label: 'Reversement annulé', variant: 'destructive', group: 'Argent' },
  'commission.mark_paid': { label: 'Commission marquée payée', variant: 'secondary', group: 'Argent' },
  'commission.rate_change': { label: 'Taux de commission modifié', variant: 'destructive', group: 'Argent' },
  'payment.refund': { label: 'Réservation remboursée', variant: 'destructive', group: 'Argent' },
  'reservation.owner_cancel': { label: "Réservation annulée par l'hôte", variant: 'destructive', group: 'Argent' },
  'reservation.no_show': { label: 'Non-présentation constatée', variant: 'destructive', group: 'Argent' },
  'reservation.contact_attempt': { label: 'Tentative de contact (retard)', variant: 'outline', group: 'Argent' },
  'reservation.no_show_relet': { label: 'Place relouée — frais réduits', variant: 'secondary', group: 'Argent' },
  'penalty.waive': { label: "Pénalité d'un hôte remise", variant: 'destructive', group: 'Argent' },
  'overstay.waive': { label: 'Dépassement abandonné', variant: 'destructive', group: 'Argent' },
  'overstay.write_off': { label: 'Dépassement prescrit', variant: 'secondary', group: 'Argent' },
  'penalty.invoice': { label: "Pénalité d'un hôte facturée", variant: 'secondary', group: 'Argent' },
  'penalty.formal_notice': { label: 'Mise en demeure (pénalité)', variant: 'destructive', group: 'Argent' },
  'penalty.pay': { label: "Pénalité réglée par l'hôte", variant: 'default', group: 'Argent' },
  'penalty.payment_released': { label: 'Paiement de pénalité abandonné libéré', variant: 'secondary', group: 'Argent' },
  'penalty.orphan_refund': { label: 'Paiement de pénalité non dû rendu', variant: 'destructive', group: 'Argent' },
  'overstay.refund': { label: 'Dépassement remboursé', variant: 'destructive', group: 'Argent' },
  'payment.external_refund': { label: 'Remboursement fait dans Stripe', variant: 'destructive', group: 'Argent' },
  'payment.orphan_refund': { label: 'Paiement remboursé (réservation annulée ou dépassement abandonné)', variant: 'destructive', group: 'Argent' },
  'payment.app_refund_recovered': { label: 'Remboursement non écrit rattrapé', variant: 'destructive', group: 'Argent' },
  'payment.refund_failed': { label: 'Remboursement refusé par la banque', variant: 'destructive', group: 'Argent' },
  'payment.clawback_returned': { label: 'Part de l’hôte rendue (remboursement refusé)', variant: 'secondary', group: 'Argent' },
  'payment.clawback_unreturned': { label: 'Part de l’hôte non rendue (à traiter)', variant: 'destructive', group: 'Argent' },
  'payment.clawback_kept': { label: 'Part de l’hôte gardée (remboursement incertain)', variant: 'outline', group: 'Argent' },
  'pass.orphan_refund': { label: 'Facture de pass remboursée (pass résilié)', variant: 'destructive', group: 'Argent' },
  'payment.chargeback_opened': { label: 'Contestation bancaire ouverte', variant: 'destructive', group: 'Argent' },
  'payment.chargeback_closed': { label: 'Contestation bancaire close', variant: 'secondary', group: 'Argent' },
  'settings.update': { label: 'Réglages plateforme modifiés', variant: 'secondary', group: 'Modération' },
  'retention.run': { label: 'Purge de conservation lancée', variant: 'outline', group: 'Modération' },
  'integration.test': { label: 'Service externe testé', variant: 'outline', group: 'Modération' },
  'legal_archive.read': { label: 'Identité légale consultée', variant: 'outline', group: 'Modération' },
  'lead.status_change': { label: 'Prospect (employeur ou hôte) suivi', variant: 'outline', group: 'Modération' },
  'lead.export': { label: 'Prospects (employeurs ou hôtes) exportés', variant: 'outline', group: 'Modération' },
  'review.delete': { label: 'Avis supprimé par un admin', variant: 'destructive', group: 'Modération' },
  'audit.export': { label: 'Journal d’audit exporté', variant: 'outline', group: 'Modération' },
  'organization.create': { label: 'Organisation créée', variant: 'outline', group: 'Modération' },
  'organization.status_change': { label: 'Organisation validée ou suspendue', variant: 'secondary', group: 'Modération' },
  'organization.member_add': { label: 'Membre d’organisation ajouté', variant: 'outline', group: 'Modération' },
  'organization.invitation_send': { label: 'Invitation à une organisation envoyée', variant: 'outline', group: 'Modération' },
  'organization.invitation_revoke': { label: 'Invitation à une organisation retirée', variant: 'outline', group: 'Modération' },
  'organization.invitation_decline': { label: 'Invitation à une organisation refusée', variant: 'outline', group: 'Modération' },
  'organization.member_role_change': { label: 'Rôle d’un membre modifié', variant: 'secondary', group: 'Modération' },
  'organization.member_remove': { label: 'Membre d’organisation retiré', variant: 'outline', group: 'Modération' },
  'organization.site_attach': { label: 'Site rattaché à une organisation', variant: 'outline', group: 'Modération' },
  'organization.site_detach': { label: 'Site détaché d’une organisation', variant: 'outline', group: 'Modération' },
  'pass.subscribe': { label: 'Pass souscrit', variant: 'outline', group: 'Argent' },
  'pass.cancel': { label: 'Pass résilié', variant: 'secondary', group: 'Argent' },
  'pass.withdraw': { label: 'Rétractation ou résiliation immédiate d’un pass', variant: 'secondary', group: 'Argent' },
  'pass.renewal_notice': { label: 'Rappel de reconduction d’un pass annuel', variant: 'outline', group: 'Argent' },

  // Conciergeries (propriétaire, ou admin agissant dessus)
  'concierge.create': { label: 'Conciergerie créée', variant: 'secondary', group: 'Conciergeries' },
  'concierge.update': { label: 'Conciergerie modifiée', variant: 'outline', group: 'Conciergeries' },
  'concierge.delete': { label: 'Conciergerie supprimée', variant: 'destructive', group: 'Conciergeries' },
  'concierge.capacity_change': { label: 'Capacité modifiée', variant: 'outline', group: 'Conciergeries' },
  'concierge.activate': { label: 'Conciergerie activée', variant: 'default', group: 'Conciergeries' },
  'concierge.deactivate': { label: 'Conciergerie désactivée', variant: 'destructive', group: 'Conciergeries' },
  'concierge.close': { label: 'Site fermé (compte de l’hôte supprimé)', variant: 'destructive', group: 'Conciergeries' },
  'concierge.transfer': { label: 'Site repris par l’organisation', variant: 'outline', group: 'Conciergeries' },
  'concierge.revalidation_required': { label: 'Conciergerie renvoyée en validation', variant: 'secondary', group: 'Conciergeries' },
  'concierge.resubmit': { label: 'Conciergerie resoumise', variant: 'secondary', group: 'Conciergeries' },
  'concierge.calendar_secret.rotate': { label: 'Lien d’agenda révoqué', variant: 'outline', group: 'Conciergeries' },
  'block.create': { label: 'Créneau bloqué', variant: 'secondary', group: 'Conciergeries' },
  'block.delete': { label: 'Blocage retiré', variant: 'outline', group: 'Conciergeries' },
  'access.revoke': { label: 'Accès d’un pass coupé', variant: 'destructive', group: 'Conciergeries' },
  'access.restore': { label: 'Accès d’un pass rétabli', variant: 'secondary', group: 'Conciergeries' },
  'access.offline_rejected': { label: 'Entrée hors ligne refusée', variant: 'destructive', group: 'Conciergeries' },
  'access.pin_key_rotate': { label: 'Codes PIN d’un site renouvelés (départ du personnel)', variant: 'secondary', group: 'Conciergeries' },

  // Sécurité du compte (tout utilisateur)
  'auth.signup': { label: 'Inscription', variant: 'secondary', group: 'Sécurité du compte' },
  'auth.login': { label: 'Connexion', variant: 'default', group: 'Sécurité du compte' },
  'auth.login_failed': { label: 'Échec de connexion', variant: 'destructive', group: 'Sécurité du compte' },
  'auth.account_locked': { label: 'Compte verrouillé', variant: 'destructive', group: 'Sécurité du compte' },
  'auth.logout': { label: 'Déconnexion', variant: 'outline', group: 'Sécurité du compte' },
  'auth.password_change': { label: 'Mot de passe changé', variant: 'secondary', group: 'Sécurité du compte' },
  'auth.password_reset_requested': { label: 'Réinitialisation demandée', variant: 'outline', group: 'Sécurité du compte' },
  'auth.password_reset_completed': { label: 'Réinitialisation effectuée', variant: 'secondary', group: 'Sécurité du compte' },
  'auth.mfa_enabled': { label: '2FA activée', variant: 'default', group: 'Sécurité du compte' },
  'auth.mfa_disabled': { label: '2FA désactivée', variant: 'destructive', group: 'Sécurité du compte' },
};

/** Repli sur la clé technique si le serveur introduit une action inconnue. */
export const auditAction = (action: string) =>
  AUDIT_ACTIONS[action] ?? {
    label: action,
    variant: 'outline' as const,
    group: 'Sécurité du compte' as AuditGroup,
  };

/** Actions d'une famille, dans l'ordre de déclaration. */
export const actionsInGroup = (group: AuditGroup) =>
  Object.entries(AUDIT_ACTIONS).filter(([, a]) => a.group === group);

/**
 * Rôle de l'acteur : le journal couvre aussi les propriétaires et les
 * connexions de simples cyclistes, que la page étiquetait « Administrateur ».
 */
export const ACTOR_ROLE_LABELS: Record<string, string> = {
  admin: 'Administrateur',
  owner: 'Propriétaire',
  cyclist: 'Cycliste',
};

/** Types de cible exposés au filtre, alignés sur `AuditInput['targetType']`. */
export const AUDIT_TARGET_TYPES: Record<string, string> = {
  concierge: 'Conciergerie',
  user: 'Compte',
  dispute: 'Litige',
  payout: 'Reversement',
  host_penalty: "Pénalité d'un hôte",
  commission: 'Commission',
  commission_settings: 'Taux de commission',
  platform_settings: 'Réglages plateforme',
  platform: 'Plateforme',
  employer_lead: 'Prospect employeur',
  host_lead: 'Prospect hôte',
  organization: 'Organisation',
  pass: 'Pass',
  reservation: 'Réservation',
  block: 'Blocage',
  auth: 'Authentification',
  review: 'Avis',
  audit_log: "Journal d'audit",
  insurance_certificate: "Attestation d'assurance",
  content_report: 'Signalement',
};

/** Clés de métadonnées traduites ; les autres s'affichent telles quelles. */
const METADATA_LABELS: Record<string, string> = {
  from: 'avant',
  to: 'après',
  reason: 'motif',
  resolution: 'décision',
  amount: 'montant',
  refund_amount: 'remboursement',
  owner_payout_amount: 'net propriétaire',
  reservation_id: 'réservation',
  commission_id: 'commission',
  commission_ids: 'commissions',
  payout_ids: 'lots',
  owner_id: 'propriétaire',
  description: 'justification',
  status: 'statut',
  created: 'créés',
  updated: 'mis à jour',
  kind: 'type',
  auto_process: 'versement immédiat',
  period_start: 'début de période',
  period_end: 'fin de période',
  commission_was_paid_out: 'commission déjà versée',
};

/**
 * Résumé lisible des métadonnées d'une entrée.
 *
 * L'ancienne version écartait les tableaux (`!Array.isArray(v)`), ce qui faisait
 * disparaître `payout_ids` et `commission_ids` — précisément ce qu'on veut lire
 * pour savoir quels lots ont été générés.
 */
export function summarizeMetadata(metadata: Record<string, unknown> | null): string {
  if (!metadata) return '';
  return Object.entries(metadata)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([key, value]) => {
      const label = METADATA_LABELS[key] ?? key;
      if (Array.isArray(value)) {
        const shown = value.slice(0, 3).map((v) => String(v).slice(0, 8));
        const rest = value.length > shown.length ? ` +${value.length - shown.length}` : '';
        return `${label} : ${shown.join(', ')}${rest}`;
      }
      if (typeof value === 'object') {
        const parts = Object.entries(value as Record<string, unknown>)
          .map(([k, v]) => `${METADATA_LABELS[k] ?? k} ${v}`)
          .join(', ');
        return `${label} : ${parts}`;
      }
      if (typeof value === 'boolean') return `${label} : ${value ? 'oui' : 'non'}`;
      return `${label} : ${value}`;
    })
    .join(' · ');
}
