import { Link } from 'react-router-dom';

/**
 * Politique de confidentialité (RGPD). Comme les CGU, ce texte est un socle à
 * compléter par l'éditeur : les mentions entre crochets identifient le
 * responsable de traitement et ses sous-traitants réels.
 */
const Privacy = () => (
  <main id="contenu" className="min-h-screen bg-background py-10 px-4">
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Politique de confidentialité</h1>
        <p className="text-sm text-muted-foreground">Version du 5 décembre 2026</p>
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
            <li>Compte : nom, adresse email, mot de passe (stocké haché), rôle, téléphone si renseigné.</li>
            <li>Consentement : date et version des conditions acceptées à l'inscription.</li>
            <li>Réservations : conciergerie, dates, montants, statut, codes de validation ; en cas de retard, les tentatives de l'hôte pour vous joindre (moyen, date, note éventuelle) et, en cas de non-présentation, la photo facultative de l'emplacement vide prise par l'hôte (sans personne ni plaque, métadonnées supprimées), visible de l'hôte et de notre équipe seulement.</li>
            <li>Paiements : identifiants de transaction et montants (les numéros de carte sont traités par le prestataire de paiement, jamais par nos serveurs).</li>
            <li>Conciergeries (propriétaires) : adresse, coordonnées géographiques, tarifs, photos.</li>
            <li>Sécurité et journalisation : adresse IP, tentatives de connexion, actions sensibles horodatées.</li>
            <li>Notifications : préférences par canal et abonnements push de vos appareils.</li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">3. Finalités et bases légales</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>Fourniture du service (compte, réservations, paiements, reçus) — exécution du contrat.</li>
            <li>Emails de service et rappels de réservation — exécution du contrat ; notifications facultatives — consentement, révocable depuis votre profil.</li>
            <li>Sécurité (verrouillage après échecs de connexion, journal d'audit, prévention de la fraude) — intérêt légitime.</li>
            <li>Comptabilité et obligations fiscales (commissions, reversements, grand-livre) — obligation légale.</li>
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
          <h2 className="text-lg font-semibold">4. Destinataires</h2>
          <p>
            Vos données sont accessibles à l'équipe d'exploitation de la plateforme et transmises
            aux sous-traitants strictement nécessaires : prestataire de paiement (traitement des
            paiements et reversements), prestataire d'envoi d'emails, hébergeur [nom], service de
            cartographie pour l'affichage des emplacements. Un propriétaire ne voit que les
            informations nécessaires à l'accueil du cycliste ayant réservé chez lui. Aucune donnée
            n'est vendue à des tiers.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">5. Durées de conservation</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>Compte et profil : pendant la vie du compte, puis [durée] après sa fermeture.</li>
            <li>Pièces comptables (paiements, commissions, reversements) : 10 ans, conformément aux obligations légales, sous forme anonymisée après suppression du compte.</li>
            <li>Journaux de sécurité et d'audit : [durée].</li>
            <li>Historique des annulations d'un hôte : 12 mois glissants pour le suivi des annulations répétées ; sommes impayées : jusqu'au paiement ou à la prescription.</li>
            <li>Jetons de session, de réinitialisation et de vérification : de quelques heures à quelques jours selon leur nature.</li>
            <li>Photo d'un constat de non-présentation : 30 jours après le constat, ou 30 jours après la clôture d'une réclamation sur cette réservation.</li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">6. Vos droits</h2>
          <p>
            Vous disposez d'un droit d'accès, de rectification, d'effacement, de limitation,
            d'opposition et de portabilité de vos données, ainsi que du droit de retirer votre
            consentement pour les traitements qui en dépendent. Vous pouvez exercer ces droits en
            écrivant à [email de contact] ; une réponse vous sera apportée sous un mois. Vous
            pouvez également introduire une réclamation auprès de l'autorité de contrôle
            compétente.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">7. Cookies et stockage local</h2>
          <p>
            L'application utilise un cookie strictement nécessaire à votre session
            d'authentification et conserve dans le stockage de votre navigateur les données
            techniques indispensables au fonctionnement de l'application installable (PWA).
            Aucun cookie publicitaire ni traceur tiers n'est déposé.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">8. Sécurité</h2>
          <p>
            Les mots de passe sont hachés, les échanges chiffrés en transit, les accès
            restreints selon le rôle de chaque compte et les actions sensibles journalisées. La
            double authentification est proposée à tous les utilisateurs depuis leur profil.
          </p>
        </section>
      </div>

      <p className="text-xs text-muted-foreground">
        Ce texte est un socle rédactionnel : il doit être complété et validé par un conseil
        juridique avant l'ouverture du service au public.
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
