import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useConfig } from '@/hooks/useConfig';
import { TERMS_VERSION_LABEL, WITHDRAWAL_FORM_LINES } from '@/lib/legalTexts';
import { INSURANCE_MINIMUMS } from '@/lib/insurance';

/**
 * Conditions générales d'utilisation (lot AN : décisions D1 à D8 et rétractation des pass, D4).
 * Le texte décrit ce que fait le logiciel ; il reste soumis à la relecture d'un avocat
 * (`docs/RELECTURE_JURIDIQUE.md`) et les mentions entre crochets sont à compléter par l'éditeur.
 * La version affichée vient de `src/lib/legalTexts.ts`, alignée sur `TERMS_VERSION`
 * (server/src/routes/auth.ts) qui horodate les consentements : toute modification de ce texte
 * relève les deux.
 */
const eur = (n: number) => `${n.toLocaleString('fr-FR')} €`;

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-2">
    <h2 className="text-lg font-semibold">{title}</h2>
    {children}
  </section>
);

/** Médiateur de la consommation (D7) : réglage admin, comme le pied de page. */
const Mediator = () => {
  const config = useConfig();
  if (!config?.mediator_name || !config.mediator_url) {
    return (
      <p>
        Les coordonnées du médiateur de la consommation dont nous relevons sont indiquées en pied de
        page de chaque page du site et sur la page de vos litiges.
      </p>
    );
  }
  return (
    <p>
      Médiateur de la consommation dont nous relevons :{' '}
      <a href={config.mediator_url} target="_blank" rel="noopener noreferrer" className="underline">
        {config.mediator_name}
      </a>
      {config.mediator_address ? `, ${config.mediator_address}` : ''}.
    </p>
  );
};

const Terms = () => (
  <main id="contenu" className="min-h-screen bg-background py-10 px-4">
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Conditions générales d'utilisation</h1>
        <p className="text-sm text-muted-foreground">{TERMS_VERSION_LABEL}</p>
      </div>

      <nav aria-label="Sommaire des conditions" className="text-sm">
        <a href="#retractation" className="underline">
          Droit de rétractation et formulaire
        </a>
        {' · '}
        <a href="#hotes" className="underline">
          Conditions des hôtes
        </a>
        {' · '}
        <a href="#litiges" className="underline">
          Litiges et médiation
        </a>
      </nav>

      <div className="space-y-6 text-sm leading-relaxed">
        <Section title="1. Objet et rôle de la plateforme">
          <p>
            Les présentes conditions régissent l'utilisation de la plateforme BikeConciergerie, place
            de marché qui met en relation des cyclistes cherchant un stationnement sécurisé pour leur
            vélo avec des hôtes (conciergeries, commerces, particuliers ou organisations) qui
            proposent des emplacements. La plateforme est un <strong>intermédiaire</strong> : elle
            publie les offres, calcule les prix, encaisse les paiements pour le compte des hôtes et
            leur reverse leur part, mais n'exploite pas elle-même les emplacements. Le contrat de
            stationnement est conclu entre le cycliste et l'hôte du site.
          </p>
        </Section>

        <Section title="2. Éditeur et hébergeur">
          <p>
            Le service est édité par [raison sociale], [forme juridique] au capital de [montant],
            immatriculée sous le numéro [SIRET/RCS], dont le siège est situé [adresse], numéro de TVA
            intracommunautaire [numéro]. Directeur de la publication : [nom]. Contact : [email de
            contact].
          </p>
          <p>
            Hébergeur : IONOS SE, Elgendorfer Straße 57, 56410 Montabaur, Allemagne. Les données sont
            hébergées dans l'Union européenne.
          </p>
        </Section>

        <Section title="3. Compte utilisateur">
          <p>
            L'inscription est réservée aux personnes <strong>âgées de 18 ans ou plus</strong>, qui le
            certifient en cochant la case prévue à cet effet ; aucune pièce d'identité n'est demandée.
            Un compte dont il apparaît qu'il est tenu par un mineur est clos. Vous vous engagez à
            fournir des informations exactes et à préserver la confidentialité de vos identifiants ;
            vous êtes responsable des actions effectuées depuis votre compte. La double
            authentification est disponible depuis votre profil, et vous pouvez à tout moment
            modifier votre mot de passe ou fermer vos sessions sur l'ensemble de vos appareils.
          </p>
          <p>
            Vous pouvez supprimer votre compte depuis votre profil, sauf tant qu'une réservation, un
            pass, un litige ou une somme due est en cours. Un compte resté sans connexion pendant
            3 ans est supprimé ; vous en êtes averti par email 30 jours avant, et une simple
            connexion l'évite.
          </p>
        </Section>

        <Section title="4. Rôles et qualité des hôtes">
          <p>
            Un compte est <strong>cycliste</strong> (réservation d'emplacements) ou{' '}
            <strong>hôte</strong> (mise à disposition d'emplacements). Un hôte peut agir seul ou au
            sein d'une organisation (opérateur de sites, employeur) dont les membres ont chacun un
            rôle. Le rôle administrateur est réservé à l'exploitant de la plateforme.
          </p>
          <p>
            Chaque hôte déclare s'il agit à titre <strong>professionnel</strong> ou de{' '}
            <strong>particulier</strong>, et cette qualité est affichée sur sa fiche avant toute
            réservation. Face à un hôte particulier, les droits que vous tenez du Code de la
            consommation ne s'appliquent pas au contrat conclu avec lui ; les présentes conditions,
            nos engagements et votre recours auprès de nous restent les mêmes.
          </p>
        </Section>

        <Section title="5. Publication, classement, avis et signalement">
          <p>
            Une fiche n'est publiée qu'après approbation par notre équipe de modération ; une fiche
            modifiée repasse en modération. Les critères de référencement et de classement des
            offres sont décrits sur la page{' '}
            <Link to="/classement" className="underline">
              « Comment les conciergeries sont classées »
            </Link>{' '}
            : par défaut, les fiches les plus récentes d'abord ; aucun placement n'est payant.
          </p>
          <p>
            Seul un cycliste dont la réservation sur le site est terminée peut y déposer un avis, une
            fois par réservation. Les avis sont publiés sans contrôle préalable de leur contenu, avec
            le nom affiché du cycliste et sans son adresse email ; ils peuvent être retirés par notre équipe
            s'ils sont contraires aux présentes conditions.
          </p>
          <p>
            Toute personne, avec ou sans compte, peut nous signaler une fiche ou un avis qu'elle
            estime illicite ou contraire aux présentes conditions, par le bouton « Signaler ». Le
            signalement fait l'objet d'un accusé de réception, puis d'une décision motivée notifiée à
            son auteur et, si une mesure est prise, à la personne concernée, qui peut la contester en
            nous écrivant.
          </p>
        </Section>

        <Section title="6. Réservations et prix">
          <p>
            Le prix d'une réservation est calculé par la plateforme à partir des tarifs publiés par
            l'hôte (horaire, journalier, hebdomadaire ou mensuel) et de la durée demandée. Le montant
            affiché avant paiement fait foi. Une réservation ne peut pas commencer dans le passé et
            n'est confirmée qu'après paiement ; une réservation non payée dans les 30 minutes est
            annulée. La disponibilité est vérifiée au moment de la validation et une demande peut
            être refusée si l'emplacement n'est plus disponible.
          </p>
          <p>
            Les tarifs et la politique d'annulation affichés au moment de la réservation sont ceux qui
            s'appliquent à celle-ci, même si l'hôte les modifie ensuite.
          </p>
        </Section>

        <Section title="7. Pass">
          <p>
            Le <strong>pass journée</strong> est une réservation de 24 heures soumise aux règles de
            l'article 6. Le <strong>pass mensuel</strong> et le <strong>pass annuel</strong> sont des
            abonnements au tarif publié par le site (le pass annuel est facturé dix mensualités) ; ils
            sont reconduits automatiquement à chaque échéance, pour une durée identique, par
            prélèvement sur le moyen de paiement enregistré. Le renouvellement automatique vous est
            indiqué avant le paiement.
          </p>
          <p>
            Lors de la souscription, vous demandez expressément, en cochant une case non pré-cochée,
            que le pass commence dès le paiement, avant la fin du délai de rétractation (article 8).
          </p>
          <p>
            Vous pouvez résilier un pass à tout moment et sans frais depuis la page « Mes pass » : la
            résiliation prend effet à la fin de la période déjà payée, qui n'est pas remboursée (sous
            réserve du droit de rétractation et de l'alinéa suivant). Si un prélèvement échoue, aucune
            nouvelle période n'est ouverte tant qu'il n'est pas régularisé.
          </p>
          <p>
            <strong>Pass annuel.</strong> Nous vous informons par email, entre trois mois et un mois
            avant le terme de chaque année, de la possibilité de ne pas reconduire votre pass
            (article L215-1 du Code de la consommation). Si cette information ne vous a pas été
            adressée, vous pouvez mettre fin à votre pass reconduit à tout moment, à compter de sa
            reconduction ; la part de la période non écoulée vous est alors remboursée.
          </p>
        </Section>

        <section id="retractation" className="space-y-2 scroll-mt-20">
          <h2 className="text-lg font-semibold">8. Droit de rétractation</h2>
          <p>
            <strong>Stationnement à date déterminée.</strong> Conformément à l'article L221-28 12° du
            Code de la consommation, le droit de rétractation <strong>ne s'applique pas</strong> aux
            réservations d'un emplacement pour une date ou une période déterminée, pass journée
            compris. Cette exclusion vous est rappelée avant la réservation ; ces réservations
            restent annulables selon la politique d'annulation du site (article 10).
          </p>
          <p>
            <strong>Pass mensuel et annuel.</strong> Vous disposez d'un délai de{' '}
            <strong>14 jours</strong> à compter de la souscription pour vous rétracter, sans avoir à
            motiver votre décision ni à supporter d'autres coûts que ceux indiqués ci-dessous.
          </p>
          <p>
            Pour exercer ce droit, utilisez le bouton « Se rétracter du contrat ici » de la page « Mes
            pass », puis confirmez. Vous pouvez aussi nous adresser, avant l'expiration du délai, le
            formulaire ci-dessous ou toute autre déclaration dénuée d'ambiguïté exprimant votre
            volonté de vous rétracter, par email à [adresse électronique] ou par courrier à [adresse
            postale]. Nous vous adressons sans délai un accusé de réception par email.
          </p>
          <p>
            La rétractation met fin au pass et à son renouvellement dès la date de votre demande. Nous
            vous remboursons les sommes versées, déduction faite du montant correspondant au service
            fourni jusqu'à cette date, calculé au prorata des jours entamés de la période en cours
            (article L221-25), au plus tard 14 jours après votre demande, par le même moyen de
            paiement que celui utilisé pour la souscription, sans frais. Si vous n'aviez pas demandé
            le démarrage immédiat du pass, aucune somme n'est retenue.
          </p>
          <div className="rounded-md border p-4">
            <h3 className="font-semibold">Modèle de formulaire de rétractation</h3>
            <div className="mt-2 space-y-1">
              {WITHDRAWAL_FORM_LINES.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </div>
        </section>

        <Section title="9. Paiement et commission">
          <p>
            Les paiements sont traités par notre prestataire de paiement (Stripe) ; vos données de
            carte ne transitent jamais par nos serveurs. La plateforme prélève une commission sur
            chaque somme encaissée ; le solde est reversé à l'hôte une fois la prestation rendue (dès
            leur paiement pour une période de pass ou un dépassement). Un reçu est mis à disposition
            dans votre espace après chaque paiement.
          </p>
        </Section>

        <Section title="10. Annulation et remboursement">
          <p>
            <strong>Annulation par le cycliste.</strong> Chaque site définit un délai d'annulation
            gratuite et, au-delà, des frais d'annulation exprimés en pourcentage du montant réglé ;
            ces conditions sont affichées avant la réservation. Passé 15 minutes après l'heure de
            début, une réservation payée ne peut plus être annulée : une absence relève alors de la
            non-présentation ci-dessous. Une réservation non payée peut toujours être annulée.
          </p>
          <p>
            <strong>Annulation par l'hôte.</strong> Si l'hôte annule une réservation payée, vous êtes
            remboursé de la totalité des sommes versées, commission comprise, dans un délai maximum de
            14 jours.
          </p>
          <p>
            <strong>Non-présentation.</strong> Si vous ne vous présentez pas, l'hôte peut clôturer la
            réservation après un délai de grâce de 2 heures suivant l'heure de début (24 heures pour
            une réservation de plus de 24 heures) et au moins deux tentatives de vous joindre
            (email, SMS ou appel), tracées. Des frais de non-présentation sont alors retenus :
            pour une réservation de 24 heures au plus, le plus élevé entre le tarif d'une heure, 50 %
            du montant et 5 € ; au-delà, le plus élevé entre le tarif d'une journée et 25 % du
            montant, dans la limite de sept journées. Ce barème suppose que l'hôte joigne à son
            constat une photo de l'emplacement vide, sans personne, sans plaque d'immatriculation ni
            vélo d'un tiers ; sans photo, les frais sont limités au tarif d'une heure (d'une journée
            pour une réservation de plus de 24 heures). La photo n'est visible que de l'hôte et de
            notre équipe, sert uniquement à examiner une contestation et est supprimée 30 jours après
            le constat (ou 30 jours après la clôture de votre réclamation). Ces frais ne dépassent
            jamais le montant payé et le solde vous est remboursé sous 14 jours. Si la place libérée
            est relouée alors que le site était complet, ces frais sont réduits de ce que la nouvelle
            location a rapporté sur votre créneau, et la différence vous est remboursée
            automatiquement. Ils ne s'appliquent pas si l'accès au site était impossible : vous
            pouvez contester le constat en ouvrant une réclamation dans les 7 jours. Les pass ne sont
            pas concernés.
          </p>
          <p>
            <strong>Dépassement.</strong> En réservant, vous acceptez que tout dépassement de l'heure
            de fin soit facturé. Une tolérance de 15 minutes s'applique ; au-delà, chaque heure
            entamée depuis l'heure de fin est due au tarif horaire affiché du site, dans la limite de
            son tarif journalier (sept fois ce tarif pour une réservation de plus de 24 heures). Votre
            vélo vous est rendu dans tous les cas. Le montant vous est indiqué à la sortie et par
            email : il se règle séparément, en ligne depuis votre espace, et donne lieu à un reçu
            distinct ; il n'est jamais ajouté au montant de votre réservation. À défaut de règlement,
            il reste dû : un rappel vous est adressé 3 jours après la sortie, puis une mise en demeure
            à 10 jours. Tant qu'un montant dû au titre d'un dépassement reste impayé 8 jours après
            cette mise en demeure, aucune nouvelle réservation ni nouveau pass ne peut être souscrit
            depuis votre compte. Le paiement du montant dû lève immédiatement cette restriction ; les
            réservations déjà payées ne sont pas affectées. Aucun frais de recouvrement ne vous est
            facturé. L'hôte peut renoncer au dépassement, et vous pouvez le contester en ouvrant une
            réclamation. Les périodes de pass ne donnent lieu à aucun dépassement horaire.
          </p>
        </Section>

        <section id="hotes" className="space-y-2 scroll-mt-20">
          <h2 className="text-lg font-semibold">11. Conditions propres aux hôtes</h2>
          <p>
            <strong>Déclarations.</strong> L'hôte déclare sa qualité (professionnel : raison sociale,
            SIRET, numéro de TVA ; particulier : date de naissance, numéro fiscal) et son adresse. Ces
            informations sont transmises chaque année à l'administration fiscale, comme l'impose la
            directive DAC7 (article 1649 ter A du Code général des impôts) ; seule la qualité de
            l'hôte est publique.
          </p>
          <p>
            <strong>Assurance.</strong> La garde des vélos confiés relève de l'hôte. Il justifie,
            chaque année, par une attestation déposée dans son espace, d'une responsabilité civile
            couvrant les biens confiés d'au moins {eur(INSURANCE_MINIMUMS.perBike)} par vélo et{' '}
            {eur(INSURANCE_MINIMUMS.perClaim)} par sinistre, et d'une responsabilité civile
            d'exploitation d'au moins {eur(INSURANCE_MINIMUMS.bodilyInjury)} en dommages corporels.
            Sans attestation acceptée et en cours de validité, ses fiches ne sont pas publiées. Ces
            montants sont un minimum d'assurance, jamais une limite de sa responsabilité envers le
            cycliste.
          </p>
          <p>
            <strong>Engagements.</strong> L'hôte garantit l'exactitude des informations publiées, la
            disponibilité effective des emplacements annoncés et le respect de la réglementation
            applicable à son établissement. Il est payé une fois la prestation rendue, déduction faite
            de la commission de la plateforme, sur le compte de versement qu'il a ouvert auprès de
            notre prestataire de paiement.
          </p>
          <p>
            <strong>Pénalité d'annulation.</strong> L'hôte qui annule lui-même une réservation payée
            supporte une pénalité due à la plateforme, calculée sur le montant de la réservation avec
            un minimum et un plafond ; son montant lui est indiqué avant toute confirmation de
            l'annulation. Cette pénalité ne réduit jamais le remboursement du cycliste. Elle est
            compensée sur les reversements dus à l'hôte, au besoin en plusieurs fois, et peut être
            remise en cas de force majeure. Si aucun reversement ne la couvre dans un délai de 60
            jours, ou en cas de fermeture du compte, le solde est facturé et payable sous 30 jours. À
            défaut, la plateforme peut refuser la mise en ligne de nouvelles fiches jusqu'à complet
            paiement, sans préjudice de toute action en recouvrement.
          </p>
          <p>
            <strong>Annulations répétées.</strong> Les annulations par l'hôte de réservations payées,
            hors force majeure reconnue, sont comptabilisées par site sur 90 jours glissants. À partir
            de deux annulations, l'hôte reçoit un avertissement. À partir de trois, la plateforme
            peut, après l'avoir invité à présenter ses observations sous 7 jours, suspendre les
            nouvelles réservations du site pour 30 jours par décision motivée ; les réservations déjà
            payées sont maintenues. En cas de récidive dans les 12 mois, le contrat peut être résilié
            moyennant un préavis de 30 jours. Ces décisions sont toujours prises par une personne de
            l'équipe, jamais de façon automatique.
          </p>
          <p>
            <strong>Modification des conditions des hôtes.</strong> Toute modification défavorable
            des conditions faites aux hôtes, notamment une hausse du taux ou du forfait de commission
            ou du barème de pénalité, leur est notifiée par email et n'entre en vigueur que{' '}
            <strong>15 jours</strong> après cette notification ; l'hôte qui la refuse peut mettre fin
            à son contrat avant cette date en fermant ses fiches. Une baisse s'applique
            immédiatement.
          </p>
          <p>
            <strong>Réclamations des hôtes.</strong> Toute décision de restriction, de suspension ou
            de refus de publication est motivée. L'hôte peut la contester gratuitement en nous
            écrivant à [email de contact] ; sa réclamation est examinée par une personne de l'équipe
            et reçoit une réponse motivée.
          </p>
        </section>

        <Section title="12. Obligations des utilisateurs">
          <p>
            Le cycliste respecte les règles d'accès du site, les horaires réservés et présente son
            justificatif de réservation ou son pass à l'arrivée. Chacun s'abstient de publier un
            contenu illicite, trompeur ou injurieux. Tout usage frauduleux peut entraîner la
            suspension du compte, par décision motivée.
          </p>
        </Section>

        <Section title="13. Responsabilité">
          <p>
            La plateforme est responsable du bon fonctionnement du service d'intermédiation ; elle est
            couverte par une assurance de responsabilité civile professionnelle. La garde matérielle
            des vélos relève de l'hôte qui les accueille, assuré dans les conditions de l'article 11.
            En cas de vol ou de dégradation, vous pouvez ouvrir une réclamation depuis votre espace :
            nous vous aidons à obtenir réparation auprès de l'hôte et de son assureur.{' '}
            <strong>
              Aucune clause des présentes ne limite votre droit à réparation en tant que
              consommateur.
            </strong>
          </p>
        </Section>

        <Section title="14. Données personnelles">
          <p>
            Le traitement de vos données est décrit dans la{' '}
            <Link to="/confidentialite" className="underline">
              politique de confidentialité
            </Link>
            , qui fait partie intégrante des présentes conditions.
          </p>
        </Section>

        <Section title="15. Évolution des conditions">
          <p>
            Les présentes conditions peuvent évoluer. La version acceptée lors de votre inscription
            est conservée et horodatée. Une nouvelle version vous est présentée à votre connexion et
            votre accord vous est demandé ; les mesures de recouvrement et de sanction ne s'appliquent
            qu'aux comptes qui ont accepté une version qui les prévoit. Les conditions des hôtes
            suivent en outre le préavis de l'article 11.
          </p>
        </Section>

        <section id="litiges" className="space-y-2 scroll-mt-20">
          <h2 className="text-lg font-semibold">16. Réclamations, médiation et droit applicable</h2>
          <p>
            En cas de difficulté, ouvrez une réclamation depuis votre espace (page « Litiges ») ou
            écrivez-nous à [email de contact] ; notre équipe l'examine et peut décider d'un
            remboursement total ou partiel.
          </p>
          <p>
            Si votre réclamation écrite n'a pas abouti, vous pouvez saisir gratuitement le médiateur
            de la consommation, dans un délai d'un an à compter de cette réclamation (articles L612-1
            et suivants du Code de la consommation).
          </p>
          <Mediator />
          <p>
            Les présentes conditions sont soumises au droit français. Si vous êtes un consommateur,
            vous conservez la protection des dispositions impératives de la loi de votre pays de
            résidence habituelle, et vous pouvez saisir à votre choix le tribunal de votre domicile ou
            l'une des juridictions territorialement compétentes en vertu du Code de procédure
            civile. Entre professionnels (hôtes professionnels, organisations), tout litige relève de
            la compétence exclusive des tribunaux de Lyon.
          </p>
        </section>
      </div>

      <p className="text-xs text-muted-foreground">
        Ce texte reste soumis à la validation d'un conseil juridique avant l'ouverture du service au
        public.
      </p>

      <Link to="/" className="inline-block text-sm underline">
        Retour à l'accueil
      </Link>
    </div>
  </main>
);

export default Terms;
