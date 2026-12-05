import { DM_Sans } from '../../fonts';
import { Check, CONTACT, EndCta, PLANS, PlansBlock, PlansFine, SiteFooter, SiteHeader } from '../SiteParts';
import '../landing.css';
import { CATEGORIES_CHANTIER, MISE_MINIMALE_ENCHERE, PACKS_JETONS, PRIX_JETON_TTC } from '../../../lib/jetons-tarifs';
import { DOCUMENTS_MOIS, ESSAI_PRO_JOURS, euros, ht, PRIX, PRIX_PIONNIER, TABLEAU_FORMULES } from '../../../lib/offres';

// SITE-03 (maquette « KOJI Pro pages ») : page Tarifs, getkoji.io/entreprise/
// tarifs. Mise en page de la maquette ; contenu de la note d'ABL v3 revue
// par les propositions d'Imed (4 déc.) : lib/offres.js pour les formules,
// lib/jetons-tarifs.js pour les jetons. Prix TTC, HT indiqué à côté.
//
// Rendue côté serveur, sans JavaScript.

// Le tableau des formules, rangé en trois familles.
const TABLE = [
  ['Chantiers et documents', TABLEAU_FORMULES.slice(0, 3)],
  ['Gestion et équipe', TABLEAU_FORMULES.slice(3, 7)],
  ['Compte, Radar et documents', TABLEAU_FORMULES.slice(7)],
];

const TIERS = CATEGORIES_CHANTIER.map((c) => [
  `${c.nom} · ${c.tranche}`,
  c.enchere
    ? `enchère 48 h, dès ${c.jetons} jetons`
    : `${c.jetons} jeton${c.jetons > 1 ? 's' : ''} · ${euros(c.jetons * PRIX_JETON_TTC)}`,
]);

const PRIX_JETON = [
  ['À l’unité · toutes les offres', `${euros(PRIX_JETON_TTC)} TTC le jeton`],
  ...PACKS_JETONS.map((p) => [`Pack ${p.quantite} · Pro et Business`, `${euros(p.prixTtc)} TTC · ${euros(p.prixTtc / p.quantite)} le jeton`]),
];

const FAQ = [
  ["Puis-je changer d'offre ou arrêter ?", "À tout moment, depuis Paramètres › Abonnement. Un passage à l'offre inférieure prend effet à la fin de la période payée ; vos devis, factures et chantiers restent consultables et exportables."],
  ['Les prix sont-ils TTC ?', `Oui, les prix affichés sont TTC, TVA à 20 % comprise ; le montant HT est indiqué dessous (Pro : ${euros(PRIX.pro.mois)} TTC, soit ${euros(ht(PRIX.pro.mois))} HT par mois). Vous recevez une facture Koji à chaque paiement.`],
  ['Les chantiers trouvés sur Koji sont-ils limités ?', "Non, dans aucune offre. Vous avez déjà payé ce chantier en jetons : devis, factures et avenants de ce chantier ne comptent jamais dans votre limite de documents."],
  ["Que se passe-t-il quand j'atteins ma limite de documents ?", `Start permet ${DOCUMENTS_MOIS.start} documents par mois pour vos propres clients, au choix : devis, facture ou avenant. Standard en permet ${DOCUMENTS_MOIS.standard}. Au-delà, Koji vous propose Pro, ou Standard si vous êtes en Start.`],
  ['Y a-t-il un engagement ?', "Non. L'offre annuelle est payée d'avance : 10 mois payés pour 12. Elle n'est pas remboursée en cours d'année. Standard se paie au mois."],
  ['Combien coûte un chantier trouvé sur le Radar ?', `De 1 à 15 jetons selon la catégorie du chantier, soit ${euros(PRIX_JETON_TTC)} à ${euros(15 * PRIX_JETON_TTC)} TTC à l'unité (moins en pack Pro). Au-delà de 60 000 €, la place au rendez-vous se gagne aux enchères pendant 48 h, à partir de ${MISE_MINIMALE_ENCHERE} jetons : les 3 meilleures offres l'emportent. Les jetons ne sont débités que si le client accepte un rendez-vous avec vous ; sinon ils vous sont rendus. Aucune commission sur vos travaux.`],
  ['Mes jetons ont-ils une date limite ?', "Un jeton acheté n'expire jamais. Seuls les jetons offerts ont une date limite. Les jetons ne sont jamais remboursés en argent."],
  ['Comment marche l’essai de Pro ?', `À l'inscription, vous avez Pro gratuitement pendant ${ESSAI_PRO_JOURS} jours. Ensuite, vous choisissez : rester en Start gratuit, passer en Standard ou en Pro.`],
];

const valeur = (v) => (v === true ? YES : v === false ? NO : v);
const YES = 'yes';
const NO = 'no';

// `plan` : nom de l'offre, repris en tête de case sur téléphone (landing.css).
function Cell({ value, plan }) {
  if (value === YES) return <td className="c" data-p={plan}><Check /><span className="lp-sr">Inclus</span></td>;
  if (value === NO) return <td className="c" data-p={plan}><span className="no" aria-label="Non inclus">—</span></td>;
  return <td className="c t" data-p={plan}>{value}</td>;
}

// [placesPionniers] : places pionniers restantes (chiffre réel), ou null.
export function TarifsPage({ placesPionniers = null } = {}) {
  return (
    <div className={`lp ${DM_Sans.variable}`}>
      <SiteHeader page="tarifs" />

      <section className="lp-pgh">
        <div>
          <span className="lp-ey">Tarifs</span>
          <h1>Des offres simples, sans engagement</h1>
          <p>Commencez gratuitement : les chantiers que Koji vous apporte ne sont jamais limités. Les offres servent à gérer vos propres clients : Standard pour quelques chantiers par mois, Pro pour tout faire avec Koji, Business pour une équipe.</p>
        </div>
      </section>

      <section className="lp-plans" id="lp-tarifs">
        <PlansBlock placesPionniers={placesPionniers} />
        <PlansFine />
      </section>

      {/* Programme pionniers (propositions d'Imed) : un seul compteur affiché. */}
      {placesPionniers != null ? (
        <section className="lp-jet" id="lp-pionniers">
          <div className="lp-sh">
            <h2>Programme pionniers{placesPionniers > 0 ? ` · il reste ${placesPionniers} place${placesPionniers > 1 ? 's' : ''}` : ' · complet'}</h2>
            <p>Pro à {euros(PRIX_PIONNIER.pro.mois)} TTC par mois au lieu de {euros(PRIX.pro.mois)}, Business à {euros(PRIX_PIONNIER.business.mois)} au lieu de {euros(PRIX.business.mois)}, prix bloqué 24 mois. En annuel, 10 mois payés pour 12 ({euros(PRIX_PIONNIER.pro.an)} et {euros(PRIX_PIONNIER.business.an)}) et 30 jetons offerts au lieu de 10. Badge Pionnier sur votre KojiPage. Aucune condition d'activité ; à la résiliation, le statut est perdu et la place revient au compteur. 150 places, 10 au plus par métier et par département, 30 en Business : si les places de votre métier sont prises dans votre département, vous pouvez vous inscrire au prix normal.</p>
          </div>
        </section>
      ) : null}

      {/* Outil par outil : les cases vides disent « — », jamais une croix rouge. */}
      <section className="lp-tc" id="lp-outils">
        <div className="lp-sh">
          <h2>Outil par outil</h2>
          <p>Le menu est le même dans toutes les offres : ce qui n'est pas inclus reste visible, grisé, et vous mène vers l'offre qui le contient.</p>
        </div>
        <div className="lp-ttw">
          <table className="lp-tt">
            <thead>
              <tr>
                <th scope="col"><span className="lp-sr">Outil</span></th>
                {PLANS.map((plan) => (
                  <th scope="col" key={plan.name}>{plan.name}<small>{plan.table}</small></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {TABLE.map(([group, rows]) => (
                <FamilyRows key={group} group={group} rows={rows} />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="lp-jet" id="lp-jetons">
        <div className="lp-sh">
          <h2>Les jetons du Radar</h2>
          <p>Un seul jeton, un seul solde. Il est réservé quand vous vous positionnez et débité seulement quand le particulier accepte le rendez-vous. Positionné sans suite : les jetons reviennent. Aucune commission sur vos travaux.</p>
        </div>
        <div className="lp-jg">
          <div className="lp-card lp-jt">
            <b>Selon la catégorie du chantier</b>
            {TIERS.map(([label, jetons]) => (
              <div className="r" key={label}><span>{label}</span><b>{jetons}</b></div>
            ))}
            <small className="lp-fine">Catégorie fixée par le prix recommandé Koji (TTC) à l'annonce, affichée avant de vous positionner ; elle ne change pas après la visite. Exemple : un chantier Or à 7 000 € = 8 jetons, {euros(8 * PRIX_JETON_TTC)} TTC à l'unité ou {euros(8 * PACKS_JETONS[2].prixTtc / PACKS_JETONS[2].quantite)} en pack 100. Enchère : on ne mise que les jetons qu'on a ; les perdants récupèrent tout ; Koji ne mise jamais.</small>
          </div>
          <div className="lp-card lp-jt">
            <b>Acheter des jetons</b>
            {PRIX_JETON.map(([plan, detail]) => (
              <div className="r" key={plan}><span>{plan}</span><b>{detail}</b></div>
            ))}
            <small className="lp-fine">Aucun jeton inclus dans les abonnements ; 10 jetons offerts en passant à Pro. Un jeton acheté n'expire jamais ; seuls les jetons offerts ont une date limite. Jamais remboursés en argent. Les demandes reçues par votre KojiPage ne coûtent jamais de jeton.</small>
          </div>
        </div>
      </section>

      <section className="lp-faq" id="lp-faq">
        <div className="lp-sh">
          <h2>Questions sur les offres</h2>
          <p>Une autre question ? <a href={CONTACT} className="lp-ul">Écrivez-nous</a>.</p>
        </div>
        <div className="lp-fq">
          {FAQ.map(([question, answer], idx) => (
            <details key={question} open={idx === 0 ? true : undefined}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>

      <EndCta />
      <SiteFooter page="tarifs" />
    </div>
  );
}

function FamilyRows({ group, rows }) {
  return (
    <>
      <tr className="g"><td colSpan={5}>{group}</td></tr>
      {rows.map(([label, start, standard, pro, business]) => (
        <tr key={label}>
          <td>{label}</td>
          <Cell value={valeur(start)} plan="Start" />
          <Cell value={valeur(standard)} plan="Standard" />
          <Cell value={valeur(pro)} plan="Pro" />
          <Cell value={valeur(business)} plan="Business" />
        </tr>
      ))}
    </>
  );
}
