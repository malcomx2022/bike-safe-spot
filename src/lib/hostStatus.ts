import type { HostStatus } from '@/lib/apiTypes';

/**
 * Lot AL (décision D3) : la plateforme dit au cycliste si l'hôte est un professionnel ou un
 * particulier (art. L111-7 II et D111-8 du Code de la consommation). Face à un particulier, le
 * droit de la consommation ne s'applique pas au contrat conclu avec lui : il faut le dire avant
 * la réservation, sur la fiche.
 */
export const HOST_STATUS_LABELS: Record<HostStatus, string> = {
  professional: 'Hôte professionnel',
  individual: 'Hôte particulier',
};

export const HOST_STATUS_NOTES: Record<HostStatus, string> = {
  professional:
    "Cet hôte déclare agir à titre professionnel : les droits que vous tenez du Code de la consommation s'appliquent au contrat conclu avec lui.",
  individual:
    "Cet hôte déclare agir à titre de particulier : les droits que vous tenez du Code de la consommation ne s'appliquent pas au contrat conclu avec lui. Les CGU de la plateforme et votre recours auprès de nous restent les mêmes.",
};

export const HOST_STATUS_UNKNOWN_NOTE =
  "Cet hôte n'a pas encore déclaré s'il agit à titre professionnel ou de particulier.";
