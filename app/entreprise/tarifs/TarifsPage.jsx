import { DM_Sans } from '../../fonts';
import { Check, CONTACT, EndCta, PLANS, PlansBlock, PlansFine, SiteFooter, SiteHeader } from '../SiteParts';
import '../landing.css';
import { CATEGORIES_CHANTIER, PACKS_JETONS, PRIX_JETON_HT } from '../../../lib/jetons-tarifs';

// SITE-03 (maquette « KOJI Pro pages ») : page Tarifs, getkoji.io/entreprise/
// tarifs. Mise en page de la maquette ; contenu de la tarification réelle.
// La maquette précise que ses prix, son tableau et son barème de jetons sont
// des hypothèses « à remplacer après le travail de tarification » : ce
// travail, c'est la page Tarifs du 24 oct. (components/PricingPlans.jsx,
// prix Stripe en ligne). Les lignes du tableau et les jetons en viennent,
// rangés dans les familles de la maquette.
//
// Rendue côté serveur, sans JavaScript.

const YES = 'yes';
const NO = 'no';

// [libellé, Start, Pro, Business] ; texte libre = limite affichée telle quelle.
const TABLE = [
  ['Devis', [
    ['Devis manuel, à vos couleurs', 'Illimité', 'Illimité', 'Illimité'],
    ["Devis guidé par Koji (à partir de la bibliothèque)", '5 par mois', 'Illimité', 'Illimité'],
    ['Signature électronique des devis', NO, YES, YES],
    ['Avenants sur devis signé', NO, YES, YES],
  ]],
  ['Chantiers', [
    ["Fiche chantier et suivi d'avancement", YES, YES, YES],
    ['Calendrier, planning et tâches', NO, YES, YES],
    ['Archives', NO, YES, YES],
  ]],
  ['Clients', [
    ['Contacts', 'Clients', 'Tous types', 'Tous types'],
    ['Votre page Koji (vitrine hébergée par Koji)', 'Essentielle', 'Complète', 'Complète'],
    ['Demandes de devis par votre page Koji, sans jeton', NO, YES, YES],
    ['Carte de visite Koji', NO, YES, YES],
    ['Radar des chantiers (demandes de particuliers)', 'jetons', 'jetons', 'jetons'],
  ]],
  ['Factures', [
    ['Factures, acomptes, situations, relances', NO, YES, YES],
    ['Comptabilité : CA, charges, résultat, TVA', NO, YES, YES],
    ["Export pour l'expert-comptable", NO, NO, YES],
    ['Tableau de bord multi-chantiers, rentabilité par lot', NO, NO, YES],
  ]],
  ['Prix et fournitures', [
    ["Bibliothèque d'ouvrages (380 ouvrages, temps × taux horaire)", 'Lecture', '+ vos ouvrages', '+ import, partagée'],
    ['Fournitures : commandes et livraisons', NO, YES, YES],
    ['Stock, alertes stock bas, dépenses par chantier', NO, NO, YES],
  ]],
  ['Radar des chantiers', [
    ['Prix du jeton à l’unité', '6 € HT', '6 € HT', '6 € HT'],
    ['Packs de 10, 30 ou 100 jetons (jusqu’à 4,50 € HT le jeton)', NO, YES, YES],
    ['Positions ouvertes en même temps', '2', '5', '15'],
    ["Zones d'intervention", '1', '1', 'Plusieurs'],
    ['Mode Urgences (dépannages)', NO, NO, YES],
  ]],
  ['Équipe', [
    ['Comptes terrain (planning, tâches, photos)', 'Illimités', 'Illimités', 'Illimités'],
    ['Comptes gestion (devis, factures, marges)', '1', '1, puis 9 €/mois', '5, puis 7 €/mois'],
    ['Support', 'Aide en ligne', 'Chat', 'Prioritaire'],
  ]],
  ["Koji, l'assistant", [
    ['Sur chaque page, réponses chiffrées sur vos chantiers, devis et factures', 'inclus', 'inclus', 'inclus'],
  ]],
];

// Jetons (note d'ABL v2 du 10 nov., lib/jetons-tarifs.js) : un seul jeton à
// 6 € HT, nombre de jetons fixé par la catégorie du chantier, packs réservés
// à Pro et Business, aucun jeton inclus dans les abonnements.
const eur = (n) => `${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(n)} €`;

const TIERS = CATEGORIES_CHANTIER.map((c) => [
  c.nom ? `${c.nom} · ${c.tranche}` : `Plus de 60 000 €`,
  `${c.jetons} jetons · ${eur(c.jetons * PRIX_JETON_HT)}`,
]);

const PRIX_JETON = [
  ['À l’unité · toutes les offres', `${eur(PRIX_JETON_HT)} HT le jeton`],
  ...PACKS_JETONS.map((p) => [`Pack ${p.quantite} · Pro et Business`, `${eur(p.prixHt)} HT · ${eur(p.prixHt / p.quantite)} le jeton`]),
];

const FAQ = [
  ["Puis-je changer d'offre ou arrêter ?", "À tout moment, depuis Paramètres › Abonnement. Un passage à l'offre inférieure prend effet à la fin du mois payé ; vos données restent."],
  ['Que se passe-t-il pour mes factures si je repasse en Start ?', "Elles restent consultables et téléchargeables. Vous ne pouvez plus en émettre de nouvelles jusqu'au retour à Pro."],
  ['Les prix sont-ils hors taxes ?', 'Oui, HT ; la TVA à 20 % s’ajoute. Vous recevez une facture Koji chaque mois ou chaque année.'],
  ['Y a-t-il un engagement ?', "Non. L'offre annuelle est payée d'avance avec deux mois offerts ; elle n'est pas remboursée en cours d'année."],
  ['Combien coûte un chantier trouvé sur le Radar ?', "De 2 à 25 jetons selon la catégorie du chantier, soit 12 à 150 € HT à l'unité (moins en pack Pro). La catégorie et le nombre de jetons sont affichés avant de vous positionner. Ils ne sont débités que si le client accepte un rendez-vous avec vous ; sinon ils vous sont rendus. Aucune commission sur vos travaux."],
  ["Mes ouvriers ont besoin d'un compte payant ?", "Non. Les comptes terrain sont gratuits et illimités dans toutes les offres. Seuls les comptes qui créent des devis ou des factures sont facturés."],
];

// `plan` : nom de l'offre, repris en tête de case sur téléphone (landing.css).
function Cell({ value, plan }) {
  if (value === YES) return <td className="c" data-p={plan}><Check /><span className="lp-sr">Inclus</span></td>;
  if (value === NO) return <td className="c" data-p={plan}><span className="no" aria-label="Non inclus">—</span></td>;
  return <td className="c t" data-p={plan}>{value}</td>;
}

export function TarifsPage() {
  return (
    <div className={`lp ${DM_Sans.variable}`}>
      <SiteHeader page="tarifs" />

      <section className="lp-pgh">
        <div>
          <span className="lp-ey">Tarifs</span>
          <h1>Des offres simples, sans engagement</h1>
          <p>Commencez gratuitement. Passez à Pro le jour où vous facturez avec Koji, à Business quand vous avez une équipe.</p>
        </div>
      </section>

      <section className="lp-plans" id="lp-tarifs">
        <PlansBlock />
        <PlansFine />
      </section>

      {/* Outil par outil : les cases vides disent « — », jamais une croix rouge. */}
      <section className="lp-tc" id="lp-outils">
        <div className="lp-sh">
          <h2>Outil par outil</h2>
          <p>Le menu est le même dans les trois offres : ce qui n'est pas inclus reste visible, grisé, et vous dit vers quelle offre aller.</p>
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
            <small className="lp-fine">Catégorie fixée par le prix recommandé Koji (TTC) à l'annonce, affichée avant de vous positionner ; elle ne change pas après la visite. Exemple : un chantier Or à 7 000 € = 6 jetons, 36 € HT à l'unité ou 27 € HT en pack 100.</small>
          </div>
          <div className="lp-card lp-jt">
            <b>Acheter des jetons</b>
            {PRIX_JETON.map(([plan, detail]) => (
              <div className="r" key={plan}><span>{plan}</span><b>{detail}</b></div>
            ))}
            <small className="lp-fine">Aucun jeton inclus dans les abonnements. Jetons valables 12 mois, jamais remboursés en argent. Les demandes reçues par votre page Koji ne coûtent jamais de jeton.</small>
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
      <tr className="g"><td colSpan={4}>{group}</td></tr>
      {rows.map(([label, start, pro, business]) => (
        <tr key={label}>
          <td>{label}</td>
          <Cell value={start} plan="Start" />
          <Cell value={pro} plan="Pro" />
          <Cell value={business} plan="Business" />
        </tr>
      ))}
    </>
  );
}
