/**
 * Lot AN : version des CGU et de la politique de confidentialité affichée par `/cgu` et
 * `/confidentialite`. Copie de `TERMS_VERSION` (`server/src/routes/auth.ts`), qui horodate les
 * consentements : `legalTexts.test.ts` les compare — modifier les deux, avec la date affichée.
 */
export const TERMS_VERSION = '2026-12-09.1';
export const TERMS_VERSION_LABEL = 'Version du 9 décembre 2026';

/**
 * Modèle de formulaire de rétractation (annexe à l'article R221-1 du Code de la consommation),
 * adapté à un pass en abonnement. Le texte officiel est repris sans reformulation : seules les
 * mentions entre crochets sont à compléter par l'éditeur.
 */
export const WITHDRAWAL_FORM_LINES = [
  "(Veuillez compléter et renvoyer le présent formulaire uniquement si vous souhaitez vous rétracter du contrat.)",
  "À l'attention de [raison sociale], [adresse postale], [adresse électronique] :",
  "Je/Nous (*) vous notifie/notifions (*) par la présente ma/notre (*) rétractation du contrat portant sur la prestation de services ci-dessous : pass [mensuel/annuel] du site [nom du site]",
  'Commandé le (*) :',
  'Nom du (des) consommateur(s) :',
  'Adresse du (des) consommateur(s) :',
  'Signature du (des) consommateur(s) (uniquement en cas de notification du présent formulaire sur papier) :',
  'Date :',
  '(*) Rayez la mention inutile.',
] as const;
