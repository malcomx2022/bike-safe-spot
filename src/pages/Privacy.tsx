import { Link } from 'react-router-dom';
import { TERMS_VERSION_LABEL } from '@/lib/legalTexts';

/**
 * Politique de confidentialité (RGPD), lot AN : sous-traitants nommés (D8) et durées de
 * conservation appliquées par le code (D5 : `retention.ts`, `inactivity.ts`, `env.ts`). Reste
 * soumise à la relecture d'un avocat ; les mentions entre crochets identifient l'éditeur. Même
 * version que les CGU (`src/lib/legalTexts.ts` ↔ `TERMS_VERSION`).
 */
const Privacy = () => (
  <main id="contenu" className="min-h-screen bg-background py-10 px-4">
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Politique de confidentialité</h1>
        <p className="text-sm text-muted-foreground">{TERMS_VERSION_LABEL}</p>
      </div>

      <div className="space-y-6 text-sm leading-relaxed">
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">1. Responsable du traitement</h2>
          <p>
            [Raison sociale], [adresse], est responsable des traitements décrits ci-dessous.
            Pour toute question relative à vos données : [email de contact / DPO].
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">2. Données collectées</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>Compte : nom, adresse email, mot de passe (stocké haché), rôle, téléphone si renseigné, date de dernière activité.</li>
            <li>Consentement : date et version des conditions acceptées, et votre déclaration d'avoir 18 ans ou plus (aucune pièce d'identité n'est demandée).</li>
            <li>Réservations : site, dates, montants, statut, codes de validation ; en cas de retard, les tentatives de l'hôte pour vous joindre (moyen, date, note éventuelle) et, en cas de non-présentation, la photo facultative de l'emplacement vide prise par l'hôte (sans personne ni plaque, métadonnées supprimées), visible de l'hôte et de notre équipe seulement.</li>
            <li>Pass : formule, périodes, date de votre demande de démarrage immédiat, date et nature d'une rétractation ou d'une résiliation, rappels de reconduction envoyés, passages enregistrés sur les sites.</li>
            <li>Paiements : identifiants de transaction et montants (les numéros de carte sont traités par le prestataire de paiement, jamais par nos serveurs).</li>
            <li>Hôtes : fiches (adresse, coordonnées géographiques, tarifs, photos) ; qualité déclarée et, pour un professionnel, raison sociale, SIRET et numéro de TVA, pour un particulier, date de naissance et numéro fiscal, ainsi que l'adresse ; attestations d'assurance.</li>
            <li>Organisations : rôle de chaque membre, invitations, coordonnées de facturation.</li>
            <li>Signalements de contenus : motif, description, adresse email de la personne qui signale sans compte, décision.</li>
            <li>Sécurité et journalisation : adresse IP, tentatives de connexion, actions sensibles horodatées.</li>
            <li>Notifications : préférences par canal et abonnements push de vos appareils.</li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">3. Finalités et bases légales</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>Fourniture du service (compte, réservations, pass, accès aux sites, paiements, reçus, rétractation) — exécution du contrat.</li>
            <li>Emails de service, rappels de réservation et information avant la reconduction d'un pass annuel — exécution du contrat et obligation légale ; notifications facultatives — consentement, révocable depuis votre profil.</li>
            <li>Sécurité (verrouillage après échecs de connexion, journal d'audit, prévention de la fraude) — intérêt légitime.</li>
            <li>Comptabilité et obligations fiscales (commissions, reversements, grand-livre, déclaration annuelle des revenus des hôtes à l'administration fiscale au titre de la directive DAC7) — obligation légale.</li>
            <li>Vérification de l'assurance des hôtes, modération des fiches et traitement des signalements de contenus (règlement européen sur les services numériques) — obligation légale et intérêt légitime.</li>
            <li>
              Recouvrement des sommes dues (dépassement, pénalité d'annulation) et suivi des annulations
              répétées d'un hôte — intérêt légitime. Une somme restée impayée après mise en demeure peut
              restreindre les nouvelles réservations, les nouveaux pass ou la publication de nouvelles
              conciergeries ; la restriction est levée dès le paiement et disparaît à la prescription
              (2 ans pour un consommateur). La suspension d'une conciergerie n'est jamais automatique :
              elle est décidée par une personne de l'équipe, après vos observations, et vous pouvez la
              contester en nous écrivant.
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">4. Destinataires et sous-traitants</h2>
          <p>
            Vos données sont accessibles à l'équipe d'exploitation de la plateforme, selon le rôle de
            chacun. Un hôte ne voit que les informations nécessaires à l'accueil du cycliste ayant
            réservé chez lui. Les données DAC7 des hôtes sont transmises à l'administration fiscale ;
            un dossier de médiation est transmis au médiateur que vous saisissez. Aucune donnée n'est
            vendue à des tiers. Nos sous-traitants sont :
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>IONOS (Allemagne) — hébergement des serveurs et des bases de données, dans l'Union européenne.</li>
            <li>Stripe — paiements, abonnements des pass et reversements aux hôtes.</li>
            <li>Resend — envoi des emails.</li>
            <li>Mapbox — affichage de la carte des emplacements.</li>
            <li>Services de notification de votre navigateur (Google, Apple, Mozilla) — acheminement des notifications push, si vous les activez.</li>
          </ul>
          <p>
            Stripe, Resend et Mapbox peuvent traiter certaines données aux États-Unis. Ces transferts
            sont encadrés par le cadre de protection des données UE–États-Unis (Data Privacy Framework)
            auquel ces sociétés adhèrent et par des clauses contractuelles types de la Commission
            européenne (articles 45 et 46 du RGPD).
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">5. Durées de conservation</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>Compte et profil : pendant la vie du compte. Un compte sans connexion pendant 3 ans est supprimé, après un avertissement par email 30 jours avant.</li>
            <li>À la suppression du compte, vos données sont effacées ou anonymisées immédiatement ; les pièces comptables (paiements, commissions, reversements) sont conservées 10 ans, comme l'impose la loi, sans données permettant de vous identifier.</li>
            <li>Identité légale d'un hôte dont le compte est supprimé : téléphone et compte de versement 6 mois, nom, email et données fiscales 10 ans, en accès restreint et tracé.</li>
            <li>Passages enregistrés sur les sites : 90 jours.</li>
            <li>Adresse IP et email dans le journal de sécurité et d'audit : 1 an.</li>
            <li>Photo d'un constat de non-présentation : 30 jours après le constat, ou 30 jours après la clôture d'une réclamation sur cette réservation.</li>
            <li>Signalements de contenus : texte et adresse email supprimés 1 an après la décision.</li>
            <li>Attestations d'assurance des hôtes : pendant la vie du compte de l'hôte.</li>
            <li>Historique des annulations d'un hôte : 12 mois glissants pour le suivi des annulations répétées ; sommes impayées : jusqu'au paiement ou à la prescription.</li>
            <li>Jetons de session, de réinitialisation et de vérification : de quelques heures à quelques jours selon leur nature, supprimés 30 jours après leur expiration.</li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">6. Vos droits</h2>
          <p>
            Vous disposez d'un droit d'accès, de rectification, d'effacement, de limitation,
            d'opposition et de portabilité de vos données, ainsi que du droit de retirer votre
            consentement pour les traitements qui en dépendent et de définir des directives sur le
            sort de vos données après votre décès. Depuis votre profil, vous pouvez télécharger vos
            données et supprimer votre compte ; pour tout autre droit, écrivez à [email de contact] :
            une réponse vous sera apportée sous un mois. Vous pouvez également introduire une
            réclamation auprès de la CNIL (www.cnil.fr) ou de l'autorité de contrôle de votre pays
            de résidence.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">7. Cookies et stockage local</h2>
          <p>
            L'application utilise un cookie strictement nécessaire à votre session
            d'authentification et conserve dans le stockage de votre navigateur les données
            techniques indispensables au fonctionnement de l'application installable (PWA), dont
            votre pass pour l'utiliser sans réseau ; elles sont effacées à la déconnexion. Aucun
            cookie publicitaire ni traceur tiers n'est déposé.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">8. Sécurité</h2>
          <p>
            Les mots de passe sont hachés, les échanges chiffrés en transit, les accès
            restreints selon le rôle de chaque compte et les actions sensibles journalisées. La
            double authentification est proposée à tous les utilisateurs depuis leur profil. Les
            photos de constat et les attestations d'assurance sont conservées dans un stockage
            privé, jamais accessible par une adresse publique.
          </p>
        </section>
      </div>

      <p className="text-xs text-muted-foreground">
        Ce texte reste soumis à la validation d'un conseil juridique avant l'ouverture du service au
        public.
      </p>

      <div className="flex gap-4 text-sm">
        <Link to="/cgu" className="underline">
          Conditions générales
        </Link>
        <Link to="/" className="underline">
          Retour à l'accueil
        </Link>
      </div>
    </div>
  </main>
);

export default Privacy;
