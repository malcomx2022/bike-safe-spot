import { Link } from 'react-router-dom';

/**
 * Lot AL (décision D3) : critères de classement des offres, publiés comme l'exigent
 * l'art. L111-7 II du Code de la consommation (consommateurs) et l'art. 5 du règlement P2B
 * 2019/1150 (hôtes). Doit décrire ce que fait réellement la liste : l'ordre servi par
 * `GET /api/concierges` (plus récentes d'abord) et les tris de `src/lib/discovery.ts`.
 * Aucun placement n'est payant : toute rémunération future d'un classement devra y être dite.
 */
const RankingCriteria = () => (
  <main id="contenu" className="min-h-screen bg-background py-10 px-4">
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Comment les conciergeries sont classées</h1>
        <p className="text-sm text-muted-foreground">Critères de référencement et de classement des offres</p>
      </div>

      <div className="space-y-6 text-sm leading-relaxed">
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Quelles offres apparaissent</h2>
          <p>
            Seules apparaissent les fiches approuvées par notre équipe de modération, actives et non suspendues.
            Une fiche est approuvée lorsque son contenu est conforme à nos conditions et que son hôte a déclaré sa
            qualité (professionnel ou particulier) et justifié d’une assurance en cours de validité. Une fiche
            modifiée repasse en modération avant d’être de nouveau publiée.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Ordre par défaut (« Pertinence »)</h2>
          <p>
            Sans tri choisi, les fiches sont présentées de la plus récemment créée à la plus ancienne. Ni la note,
            ni le prix, ni la commission versée, ni la qualité de l’hôte n’entrent dans cet ordre.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Tris et filtres que vous choisissez</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>Prix croissant ou décroissant : selon le tarif horaire.</li>
            <li>Mieux notés : selon la note moyenne des avis, puis le nombre d’avis ; les fiches sans avis viennent en dernier.</li>
            <li>Distance : depuis votre position ou l’adresse choisie, si vous l’indiquez.</li>
            <li>
              Filtres : ville ou texte, prix maximal, capacité, équipements et, pour un créneau donné, places
              disponibles.
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Aucun placement payant</h2>
          <p>
            Aucun hôte ne peut payer pour être mieux placé. Si cela devait changer, ce serait indiqué ici et sur les
            fiches concernées, et annoncé aux hôtes 15 jours à l’avance.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Avis</h2>
          <p>
            Seul un cycliste dont la réservation a eu lieu peut laisser un avis sur le site concerné. Les avis sont
            affichés du plus récent au plus ancien ; ils ne sont ni triés ni filtrés selon leur note. Un avis peut être
            signalé ; il n’est retiré qu’après examen, par une décision motivée.
          </p>
        </section>

        <p>
          Voir aussi les <Link to="/cgu" className="underline underline-offset-4">conditions générales</Link>.
        </p>
      </div>
    </div>
  </main>
);

export default RankingCriteria;
