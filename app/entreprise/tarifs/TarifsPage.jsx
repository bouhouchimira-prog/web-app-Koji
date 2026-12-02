import { DM_Sans } from '../../fonts';
import { Check, CONTACT, EndCta, PLANS, PlansBlock, PlansFine, SiteFooter, SiteHeader } from '../SiteParts';
import '../landing.css';
import { CATEGORIES_CHANTIER, PACKS_JETONS, PRIX_JETON_TTC } from '../../../lib/jetons-tarifs';
import { ESSAI_PRO_JOURS, euros, ht, MODULES, PRIX, TABLEAU_FORMULES } from '../../../lib/offres';

// SITE-03 (maquette « KOJI Pro pages ») : page Tarifs, getkoji.io/entreprise/
// tarifs. Mise en page de la maquette ; contenu de la note d'ABL v3 du
// 2 décembre (lib/offres.js pour les formules et les modules,
// lib/jetons-tarifs.js pour les jetons). Prix TTC, HT indiqué à côté.
//
// Rendue côté serveur, sans JavaScript.

// Le tableau de la note, rangé en trois familles.
const TABLE = [
  ['Devis et factures', TABLEAU_FORMULES.slice(0, 5)],
  ['Chantiers et gestion', TABLEAU_FORMULES.slice(5, 9)],
  ['Compte, Radar et documents', TABLEAU_FORMULES.slice(9)],
];

const TIERS = CATEGORIES_CHANTIER.map((c) => [
  c.nom ? `${c.nom} · ${c.tranche}` : 'Plus de 60 000 €',
  `${c.jetons} jeton${c.jetons > 1 ? 's' : ''} · ${euros(c.jetons * PRIX_JETON_TTC)}`,
]);

const PRIX_JETON = [
  ['À l’unité · toutes les offres', `${euros(PRIX_JETON_TTC)} TTC le jeton`],
  ...PACKS_JETONS.map((p) => [`Pack ${p.quantite} · Pro et Business`, `${euros(p.prixTtc)} TTC · ${euros(p.prixTtc / p.quantite)} le jeton`]),
];

const FAQ = [
  ["Puis-je changer d'offre ou arrêter ?", "À tout moment, depuis Paramètres › Abonnement. Un passage à l'offre inférieure prend effet à la fin de la période payée ; vos devis, factures et chantiers restent consultables et exportables."],
  ['Les prix sont-ils TTC ?', `Oui, les prix affichés sont TTC, TVA à 20 % comprise ; le montant HT est indiqué dessous (Pro : ${euros(PRIX.pro.mois)} TTC, soit ${euros(ht(PRIX.pro.mois))} HT par mois). Vous recevez une facture Koji à chaque paiement.`],
  ["Que se passe-t-il quand j'atteins la limite de Start ?", "Start permet d'envoyer 1 devis et d'émettre 1 facture par mois (acompte compris). Au 2e devis, à la 2e facture ou pour un avenant, Koji vous propose Pro, ou seulement le module dont vous avez besoin."],
  ['Puis-je prendre un seul module plutôt que Pro ?', "Oui. Les modules s'ajoutent à Start ou à Pro, au mois, sans engagement. Dès que votre formule et vos modules atteignent le prix de la formule supérieure, Koji vous la propose au même prix ou moins."],
  ['Y a-t-il un engagement ?', "Non. L'offre annuelle est payée d'avance : 10 mois payés pour 12. Elle n'est pas remboursée en cours d'année."],
  ['Combien coûte un chantier trouvé sur le Radar ?', `De 1 à 25 jetons selon la catégorie du chantier, soit ${euros(PRIX_JETON_TTC)} à ${euros(25 * PRIX_JETON_TTC)} TTC à l'unité (moins en pack Pro). La catégorie et le nombre de jetons sont affichés avant de vous positionner. Ils ne sont débités que si le client accepte un rendez-vous avec vous ; sinon ils vous sont rendus. Aucune commission sur vos travaux.`],
  ['Comment marche l’essai de Pro ?', `À l'inscription, vous avez Pro gratuitement pendant ${ESSAI_PRO_JOURS} jours. Ensuite, vous choisissez : rester en Start gratuit, prendre un module ou passer en Pro.`],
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

export function TarifsPage() {
  return (
    <div className={`lp ${DM_Sans.variable}`}>
      <SiteHeader page="tarifs" />

      <section className="lp-pgh">
        <div>
          <span className="lp-ey">Tarifs</span>
          <h1>Des offres simples, sans engagement</h1>
          <p>Commencez gratuitement. Passez à Pro le jour où vous facturez avec Koji, à Business quand vous avez une équipe. Besoin d'une seule fonction ? Prenez un module.</p>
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
          <p>Le menu est le même dans les trois offres : ce qui n'est pas inclus reste visible, grisé, et vous mène vers Pro ou le module correspondant.</p>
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

      <section className="lp-jet" id="lp-modules">
        <div className="lp-sh">
          <h2>Modules à la carte</h2>
          <p>Pour ne prendre que la fonction dont vous avez besoin. Au mois, sans engagement. Dès que votre formule et vos modules atteignent le prix de la formule supérieure, Koji vous la propose au même prix ou moins.</p>
        </div>
        <div className="lp-jg">
          {[['start', 'Avec Start'], ['pro', 'Avec Pro']].map(([formule, titre]) => (
            <div className="lp-card lp-jt" key={formule}>
              <b>{titre}</b>
              {MODULES[formule].map((m) => (
                <div className="r" key={m.id}><span>{m.nom}<small className="lp-fine" style={{ display: 'block' }}>{m.contenu}</small></span><b>{euros(m.ttc)} TTC / mois</b></div>
              ))}
              <small className="lp-fine">{formule === 'start'
                ? `Exemple : Start + Devis + Facturation = ${euros(MODULES.start[0].ttc + MODULES.start[1].ttc)} par mois ; ajouter Achats ferait ${euros(MODULES.start[0].ttc + MODULES.start[1].ttc + MODULES.start[2].ttc)}, Koji propose alors Pro à ${euros(PRIX.pro.mois)} avec tout inclus.`
                : 'Le compte bureau supplémentaire existe aussi en Business, au-delà de 5 comptes.'}</small>
            </div>
          ))}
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
            <small className="lp-fine">Catégorie fixée par le prix recommandé Koji (TTC) à l'annonce, affichée avant de vous positionner ; elle ne change pas après la visite. Exemple : un chantier Or à 7 000 € = 6 jetons, {euros(6 * PRIX_JETON_TTC)} TTC à l'unité ou {euros(6 * PACKS_JETONS[2].prixTtc / PACKS_JETONS[2].quantite)} en pack 100.</small>
          </div>
          <div className="lp-card lp-jt">
            <b>Acheter des jetons</b>
            {PRIX_JETON.map(([plan, detail]) => (
              <div className="r" key={plan}><span>{plan}</span><b>{detail}</b></div>
            ))}
            <small className="lp-fine">Aucun jeton inclus dans les abonnements ; 10 jetons offerts à l'activation de Pro. Jetons valables 12 mois, jamais remboursés en argent. Les demandes reçues par votre KojiPage ne coûtent jamais de jeton.</small>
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
          <Cell value={valeur(start)} plan="Start" />
          <Cell value={valeur(pro)} plan="Pro" />
          <Cell value={valeur(business)} plan="Business" />
        </tr>
      ))}
    </>
  );
}
