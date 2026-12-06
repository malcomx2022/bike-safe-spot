import { Link } from 'react-router-dom';

/**
 * Conditions générales d'utilisation. Le texte est un socle à faire valider
 * juridiquement : les mentions entre crochets doivent être complétées par
 * l'éditeur avant mise en production. La version affichée doit rester alignée
 * avec `TERMS_VERSION` (server/src/routes/auth.ts), qui horodate les consentements.
 */
const Terms = () => (
  <main id="contenu" className="min-h-screen bg-background py-10 px-4">
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Conditions générales d'utilisation</h1>
        <p className="text-sm text-muted-foreground">Version du 5 décembre 2026</p>
      </div>

      <div className="space-y-6 text-sm leading-relaxed">
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">1. Objet</h2>
          <p>
            Les présentes conditions régissent l'utilisation de la plateforme BikeConciergerie,
            qui met en relation des cyclistes cherchant un stationnement sécurisé avec des
            propriétaires de conciergeries à vélo. La plateforme fournit un service
            d'intermédiation : elle n'exploite pas elle-même les emplacements.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">2. Éditeur</h2>
          <p>
            Le service est édité par [raison sociale], [forme juridique] au capital de [montant],
            immatriculée sous le numéro [SIRET/RCS], dont le siège est situé [adresse].
            Directeur de la publication : [nom]. Contact : [email de contact].
            Hébergeur : [nom et adresse de l'hébergeur].
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">3. Compte utilisateur</h2>
          <p>
            L'inscription est réservée aux personnes majeures. Vous vous engagez à fournir des
            informations exactes et à préserver la confidentialité de vos identifiants. Vous êtes
            responsable des actions effectuées depuis votre compte. La double authentification
            est disponible depuis votre profil et vous pouvez à tout moment modifier votre mot
            de passe ou fermer votre session sur l'ensemble de vos appareils.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">4. Rôles</h2>
          <p>
            Un compte est <strong>cycliste</strong> (réservation d'emplacements) ou{' '}
            <strong>propriétaire</strong> (mise à disposition d'emplacements). Les comptes
            propriétaires publient des conciergeries qui font l'objet d'une validation par
            l'équipe avant leur mise en ligne. Le rôle administrateur est réservé à l'exploitant
            de la plateforme.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">5. Réservations et prix</h2>
          <p>
            Le prix d'une réservation est calculé par la plateforme à partir des tarifs publiés
            par le propriétaire (horaire, journalier, hebdomadaire ou mensuel) et de la durée
            demandée. Le montant affiché avant paiement fait foi. Une réservation n'est confirmée
            qu'après paiement ; la disponibilité est vérifiée au moment de la validation et une
            demande peut être refusée si l'emplacement n'est plus disponible.
          </p>
          <p>
            Le <strong>pass mensuel</strong> et le <strong>pass annuel</strong> sont des abonnements
            à durée indéterminée, au tarif publié par le site (le pass annuel est facturé dix
            mensualités). Ils prennent effet au paiement et sont reconduits automatiquement à
            chaque échéance, par prélèvement sur le moyen de paiement enregistré. Vous pouvez les
            résilier à tout moment et sans frais depuis la page « Mes pass » : la résiliation prend
            effet à la fin de la période déjà payée, qui n'est pas remboursée. Si un prélèvement
            échoue, aucune nouvelle période n'est ouverte tant qu'il n'est pas régularisé.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">6. Paiement et commission</h2>
          <p>
            Les paiements sont traités par notre prestataire de paiement. La plateforme prélève
            une commission sur chaque réservation payée ; le solde est reversé au propriétaire
            selon le calendrier de reversement en vigueur. Un reçu est mis à disposition dans
            votre espace après chaque paiement.
          </p>
          <p>
            <strong>Annulation par le propriétaire.</strong> Le propriétaire qui annule lui-même
            une réservation payée supporte une pénalité due à la plateforme, calculée sur le
            montant de la réservation avec un minimum et un plafond ; son montant lui est indiqué
            avant toute confirmation de l'annulation. Cette pénalité ne réduit jamais le
            remboursement du cycliste. Elle est compensée sur les reversements dus au
            propriétaire, au besoin en plusieurs fois, et peut être remise en cas de force
            majeure. Si aucun reversement ne la couvre dans un délai de 60 jours, ou en cas de
            fermeture du compte, le solde est facturé et payable sous 30 jours. À défaut, la
            plateforme peut refuser la mise en ligne de nouvelles conciergeries jusqu'à complet
            paiement, sans préjudice de toute action en recouvrement.
          </p>
          <p>
            <strong>Annulations répétées.</strong> Les annulations par le propriétaire de
            réservations payées, hors force majeure reconnue, sont comptabilisées par
            conciergerie sur 90 jours glissants. À partir de deux annulations, le propriétaire
            reçoit un avertissement. À partir de trois, la plateforme peut, après l'avoir invité
            à présenter ses observations sous 7 jours, suspendre les nouvelles réservations de la
            conciergerie pour 30 jours par décision motivée ; les réservations déjà payées sont
            maintenues. En cas de récidive dans les 12 mois, le contrat peut être résilié
            moyennant un préavis de 30 jours. Ces décisions sont toujours prises par une personne
            de l'équipe, jamais de façon automatique.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">7. Annulation et remboursement</h2>
          <p>
            Chaque conciergerie définit un délai d'annulation gratuite et, au-delà, des frais
            d'annulation exprimés en pourcentage du montant réglé. Ces conditions sont affichées
            avant la réservation. En cas de litige, une réclamation peut être ouverte depuis
            votre espace ; l'équipe arbitre et peut décider d'un remboursement total ou partiel.
          </p>
          <p>
            <strong>Annulation par la conciergerie.</strong> Si la conciergerie annule une
            réservation payée avant votre arrivée, vous êtes remboursé de la totalité des sommes
            versées, commission comprise, dans un délai maximum de 14 jours.
          </p>
          <p>
            <strong>Non-présentation.</strong> Si vous ne vous présentez pas, la conciergerie peut
            clôturer la réservation après un délai de grâce de 2 heures suivant l'heure de début
            (24 heures pour une réservation de plus de 24 heures) et au moins deux tentatives de
            vous joindre (email, SMS ou appel), tracées. Des frais de non-présentation
            sont alors retenus : pour une réservation de 24 heures au plus, le plus élevé entre le
            tarif d'une heure, 50 % du montant et 5 € ; au-delà, le plus élevé entre le tarif d'une
            journée et 25 % du montant, dans la limite de sept journées. Ce barème suppose que la
            conciergerie joigne à son constat une photo de l'emplacement vide, sans personne, sans
            plaque d'immatriculation ni vélo d'un tiers ; sans photo, les frais sont limités au tarif
            d'une heure (d'une journée pour une réservation de plus de 24 heures). La photo n'est
            visible que de la conciergerie et de notre équipe, sert uniquement à examiner une
            contestation et est supprimée 30 jours après le constat (ou 30 jours après la clôture
            de votre réclamation). Ces frais ne dépassent
            jamais le montant payé et le solde vous est remboursé sous 14 jours. Si la place libérée
            est relouée alors que la conciergerie était complète, ces frais sont réduits de ce que
            la nouvelle location a rapporté sur votre créneau, et la différence vous est remboursée
            automatiquement. Ils ne
            s'appliquent pas si l'accès au site était impossible : vous pouvez contester le constat
            en ouvrant une réclamation dans les 7 jours. Les pass ne sont pas concernés.
          </p>
          <p>
<strong>Dépassement.</strong> En réservant, vous acceptez que tout dépassement de l'heure
            de fin soit facturé. Une tolérance de 15 minutes s'applique ; au-delà, chaque heure
            entamée depuis l'heure de fin est due au tarif horaire affiché de la conciergerie, dans
            la limite de son tarif journalier (sept fois ce tarif pour une réservation de plus de
            24 heures). Votre vélo vous est rendu dans tous les cas. Le montant vous est indiqué à
            la sortie et par email : il se règle séparément, en ligne depuis votre espace, et donne
            lieu à un reçu distinct ; il n'est jamais ajouté au montant de votre réservation. À
            défaut de règlement, il reste dû : un rappel vous est adressé 3 jours après la sortie,
            puis une mise en demeure à 10 jours. Tant qu'un montant dû au titre d'un dépassement
            reste impayé 8 jours après cette mise en demeure, aucune nouvelle réservation ni
            nouveau pass ne peut être souscrit depuis votre compte. Le paiement du montant dû lève
            immédiatement cette restriction ; les réservations déjà payées ne sont pas affectées.
            Aucun frais de recouvrement ne vous est facturé. La conciergerie peut renoncer au
            dépassement, et vous pouvez le contester en ouvrant une réclamation. Les périodes de
            pass ne donnent lieu à aucun dépassement horaire.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">8. Obligations des utilisateurs</h2>
          <p>
            Le cycliste respecte les règles d'accès de la conciergerie, les horaires réservés et
            présente son justificatif de réservation à l'arrivée. Le propriétaire garantit
            l'exactitude des informations publiées, la disponibilité effective des emplacements
            annoncés et le respect de la réglementation applicable à son établissement. Tout
            usage frauduleux peut entraîner la suspension du compte.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">9. Responsabilité</h2>
          <p>
            La plateforme est responsable du bon fonctionnement du service d'intermédiation. La
            garde matérielle des vélos relève de la conciergerie qui les accueille, dans les
            conditions qu'elle publie. [Préciser ici le régime d'assurance retenu.]
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">10. Données personnelles</h2>
          <p>
            Le traitement de vos données est décrit dans la{' '}
            <Link to="/confidentialite" className="underline">
              politique de confidentialité
            </Link>
            , qui fait partie intégrante des présentes conditions.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">11. Évolution des conditions</h2>
          <p>
            Les présentes conditions peuvent évoluer. La version acceptée lors de votre
            inscription est conservée et horodatée. En cas de modification substantielle, votre
            accord sur la nouvelle version vous sera demandé.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">12. Droit applicable</h2>
          <p>
            Les présentes conditions sont soumises au droit [pays applicable]. À défaut de
            résolution amiable, tout litige relève des juridictions compétentes de [ville].
          </p>
        </section>
      </div>

      <p className="text-xs text-muted-foreground">
        Ce texte est un socle rédactionnel : il doit être complété et validé par un conseil
        juridique avant l'ouverture du service au public.
      </p>

      <Link to="/" className="inline-block text-sm underline">
        Retour à l'accueil
      </Link>
    </div>
  </main>
);

export default Terms;
