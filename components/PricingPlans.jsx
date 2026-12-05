"use client";

import { useState } from "react";
import "./PricingPlans.css";
import { CATEGORIES_CHANTIER, MISE_MINIMALE_ENCHERE, PACKS_JETONS, PRIX_JETON_TTC } from "../lib/jetons-tarifs";
import { CARTES, DOCUMENTS_MOIS, ESSAI_PRO_JOURS, euros, ht, PRIX, PRIX_PIONNIER, TABLEAU_FORMULES } from "../lib/offres";

// Contenu partagé des offres : toggle Mensuel/Annuel + cartes Start/
// Standard/Pro/Business + jetons + comparatif + FAQ. Prix et contenu : note
// d'ABL v3 revue par les propositions d'Imed (4 déc. ; lib/offres.js,
// lib/jetons-tarifs.js), en TTC avec le HT dessous. Utilisé par la page de
// gestion (app/parametres/abonnement/page.jsx), dans le Shell, pour une
// entreprise connectée. `currentPlan` (optionnel) remplace le bouton de la
// carte correspondante par un badge « Formule actuelle ».
function Check() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 12l5 5L19 7" />
    </svg>
  );
}

const STEPS = [
  { title: "Un particulier dépose un projet", text: "Photos, questions guidées, et Koji calcule un prix recommandé. Il fixe la catégorie du chantier (Bronze à Diamant) et son nombre de jetons." },
  { title: "Vous vous positionnez", text: "La catégorie et le coût en jetons sont affichés avant. Les jetons sont réservés, pas débités. Trois entreprises au plus par chantier." },
  { title: "Le client accepte le RDV", text: "C'est à ce moment-là, et seulement là, que les jetons sont débités. Le contact se fait dans le chat Koji jusqu'au RDV." },
  { title: "Pas de suite ? Jetons rendus", text: "Pas de rendez-vous sous 7 jours, demande retirée ou client absent : les jetons réservés reviennent sur votre solde." }
];

const PACK_MAX = PACKS_JETONS[PACKS_JETONS.length - 1];
const TIERS = CATEGORIES_CHANTIER.map((c) => ({
  label: `${c.nom} · ${c.tranche}`,
  jetons: c.jetons,
  prefixe: c.enchere ? "dès " : "",
  text: c.enchere
    ? "Enchère visible 48 h : les 3 meilleures offres gagnent la place au rendez-vous. On ne mise que ce qu'on a ; les perdants récupèrent tout."
    : `${euros(c.jetons * PRIX_JETON_TTC)} TTC à l'unité · ${euros((c.jetons * PACK_MAX.prixTtc) / PACK_MAX.quantite)} TTC en pack ${PACK_MAX.quantite}`
}));

const FAQ = [
  { q: "Les prix sont-ils TTC ?", a: `Oui, TVA à 20 % comprise ; le HT est indiqué dessous. Pro coûte ${euros(PRIX.pro.mois)} TTC par mois, soit ${euros(ht(PRIX.pro.mois))} HT.` },
  { q: "Les chantiers trouvés sur Koji sont-ils limités ?", a: "Non, dans aucune offre. Devis, factures et avenants d'un chantier trouvé sur le Radar ne comptent jamais dans votre limite de documents." },
  { q: "Que se passe-t-il quand j'atteins ma limite de documents ?", a: `Start permet ${DOCUMENTS_MOIS.start} documents par mois pour vos propres clients (devis, facture ou avenant), Standard ${DOCUMENTS_MOIS.standard}. Au-delà, Koji vous propose Pro, ou Standard si vous êtes en Start.` },
  { q: "Je me positionne mais le client ne me répond jamais, je paie ?", a: "Non. Les jetons sont seulement réservés ; ils ne sont débités que si le client accepte le rendez-vous. Sans rendez-vous sous 7 jours, ils reviennent sur votre solde." },
  { q: "Mes jetons ont-ils une date limite ?", a: "Un jeton acheté n'expire jamais. Seuls les jetons offerts ont une date limite. Jamais remboursés en argent. Aucun jeton n'est inclus dans les abonnements ; 10 jetons sont offerts en passant à Pro." },
  { q: "Puis-je changer d'offre quand je veux ?", a: "Oui, à tout moment. Vos devis, factures, chantiers et votre KojiPage sont conservés. En repassant sur Start, vos factures et chantiers restent consultables et exportables." },
  { q: "La catégorie d'un chantier peut-elle changer après la visite ?", a: "Non. La catégorie et le nombre de jetons sont fixés sur le prix recommandé Koji à l'annonce. Si le devis final est plus haut ou plus bas, rien n'est recalculé." }
];

function cell(value) {
  if (value === true) return <span className="tarifs-yes"><Check /></span>;
  if (value === false) return <span className="tarifs-no">—</span>;
  return <span className="tarifs-lim">{value}</span>;
}

const LIBELLES_CTA = { start: "Créer mon compte", standard: "Passer en Standard", pro: "Passer en Pro", business: "Passer en Business" };

// [pionniers] : réponse de /api/billing/pionniers (places restantes, droit
// au prix pionnier pour Pro et Business), ou null.
export function PricingPlans({ currentPlan = "", onChoosePlan, pendingPlan = "", showHero = true, pionniers = null }) {
  const [yearly, setYearly] = useState(false);
  const interval = yearly ? "year" : "month";

  function prixCarte(id) {
    const p = PRIX[id];
    if (!p.mois) return { n: "0 €", u: "/ mois", note: "Gratuit, sans carte bancaire" };
    if (!p.an) return { n: euros(p.mois), u: "TTC / mois", note: `${euros(ht(p.mois))} HT par mois · au mois seulement` };
    const montant = yearly ? p.an : p.mois;
    return {
      n: `${euros(montant)}`,
      u: yearly ? "TTC / an" : "TTC / mois",
      note: yearly ? `${euros(ht(p.an))} HT par an · 10 mois payés pour 12` : `${euros(ht(p.mois))} HT par mois · ou ${euros(p.an)} TTC par an`
    };
  }

  function cardCta(plan, className) {
    if (currentPlan === plan) {
      return <span className="tarifs-cta tarifs-cta-current">Formule actuelle</span>;
    }
    // Standard se paie au mois seulement.
    const periode = PRIX[plan]?.an ? interval : "month";
    return (
      <button type="button" className={className} onClick={() => onChoosePlan?.(plan, periode)} disabled={pendingPlan === plan}>
        {pendingPlan === plan ? "Redirection…" : LIBELLES_CTA[plan]}
      </button>
    );
  }

  return (
    <>
      <section id="top" style={{ padding: showHero ? "72px 0 40px" : "0 0 32px" }}>
        <div className="tarifs-wrap" style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: 8, padding: showHero ? undefined : 0 }}>
          {showHero ? (
            <>
              <span className="tarifs-eyebrow">Tarifs</span>
              <h1 className="tarifs-h1" style={{ maxWidth: 820 }}>Un prix clair. Des jetons seulement quand un client vous reçoit.</h1>
              <p className="tarifs-lead" style={{ margin: "0 0 28px" }}>Les chantiers que Koji vous apporte ne sont jamais limités. Les offres servent à gérer vos propres clients. Vous ne payez des jetons que lorsqu'un rendez-vous est accepté. Aucune commission.</p>
            </>
          ) : null}
          <div className="tarifs-toggle" role="group" aria-label="Période de facturation">
            <button type="button" className={!yearly ? "on" : ""} onClick={() => setYearly(false)}>Mensuel</button>
            <button type="button" className={yearly ? "on" : ""} onClick={() => setYearly(true)}>Annuel <span className="tarifs-pill" style={{ marginLeft: 8 }}>2 mois offerts</span></button>
          </div>
          <p className="tarifs-sub" style={{ margin: "10px 0 0" }}>Prix TTC, TVA 20 % comprise, HT indiqué dessous. Sans engagement en mensuel.</p>
        </div>
      </section>

      <section id="plans" style={{ padding: "16px 0 72px" }}>
        <div className="tarifs-wrap tarifs-cards">
          {CARTES.map((c) => {
            const p = prixCarte(c.id);
            const hi = c.id === "pro";
            return (
              <article className={`tarifs-card${hi ? " hi" : ""}`} aria-label={`Offre ${c.nom}`} key={c.id}>
                <div style={hi ? { display: "flex", justifyContent: "space-between", alignItems: "center" } : undefined}>
                  <div>
                    <div className="tarifs-plan" style={{ color: hi ? "#F3EDA8" : "#5B6472" }}>{c.nom}</div>
                    <p className={`tarifs-who${hi ? " tarifs-muted" : ""}`}>{c.pour}</p>
                  </div>
                  {c.badge ? <span className="tarifs-pill">{c.badge}</span> : null}
                </div>
                <div>
                  <div className="tarifs-price"><span className="tarifs-n">{p.n}</span><span className="tarifs-u" style={hi ? { color: "#B8C0D4" } : undefined}>{p.u}</span></div>
                  <div className="tarifs-sub">{p.note}</div>
                </div>
                {cardCta(c.id, hi ? "tarifs-cta fill" : "tarifs-cta")}
                {/* Programme pionniers : prix bloqué 24 mois, un seul compteur. */}
                {PRIX_PIONNIER[c.id] && pionniers && !pionniers.pionnier && currentPlan !== c.id ? (
                  pionniers[c.id]?.ok && pionniers.restantes > 0 ? (
                    <button type="button" className="tarifs-cta" onClick={() => onChoosePlan?.(c.id, interval, { pionnier: true })} disabled={pendingPlan === c.id}>
                      Devenir pionnier · {euros(yearly ? PRIX_PIONNIER[c.id].an : PRIX_PIONNIER[c.id].mois)} TTC {yearly ? "par an" : "par mois"} · {pionniers.restantes} place{pionniers.restantes > 1 ? "s" : ""}
                    </button>
                  ) : pionniers[c.id]?.message ? <p className="tarifs-sub">{pionniers[c.id].message}</p> : null
                ) : null}
                <div className="tarifs-feat">
                  <div className="tarifs-sect" style={hi ? { color: "#B8C0D4" } : undefined}>Inclus</div>
                  {c.points.map((f) => (
                    <div className="tarifs-check" key={f}><Check /><span>{f}</span></div>
                  ))}
                </div>
                <div className="tarifs-radar">
                  <div><div className="tarifs-k">Jeton</div><div className="tarifs-v">{euros(PRIX_JETON_TTC)}</div></div>
                  <div><div className="tarifs-k">En pack</div><div className="tarifs-v">{c.id === "start" || c.id === "standard" ? "—" : `dès ${euros(PACK_MAX.prixTtc / PACK_MAX.quantite)}`}</div></div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section id="jetons" style={{ padding: "72px 0", background: "#FFFFFF", borderTop: "1px solid #E3E0D8", borderBottom: "1px solid #E3E0D8" }}>
        <div className="tarifs-wrap" style={{ display: "flex", flexDirection: "column", gap: 36 }}>
          <div style={{ maxWidth: 760 }}>
            <span className="tarifs-eyebrow">Le Radar des chantiers</span>
            <h2 className="tarifs-h2" style={{ marginTop: 10 }}>Comment marchent les jetons</h2>
            <p className="tarifs-lead" style={{ fontSize: 17 }}>Un seul jeton, un seul solde : {euros(PRIX_JETON_TTC)} TTC à l'unité dans toutes les offres. Le nombre de jetons d'un chantier dépend de sa catégorie, fixée par le prix recommandé Koji dès l'annonce : vous savez ce que ça coûte avant de vous positionner. Au-delà de 60 000 €, la place se gagne aux enchères, dès {MISE_MINIMALE_ENCHERE} jetons. Aucune commission sur vos travaux.</p>
          </div>

          <div className="tarifs-steps">
            {STEPS.map((step, i) => (
              <div className="tarifs-step" key={step.title}>
                <div className="tarifs-num">{i + 1}</div>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </div>
            ))}
          </div>

          <div className="tarifs-tiers">
            {TIERS.map((tier) => (
              <div className="tarifs-tier" key={tier.label}>
                <div className="tarifs-t">{tier.label}</div>
                <div className="tarifs-j">{tier.prefixe}{tier.jetons}<span>jeton{tier.jetons > 1 ? "s" : ""}</span></div>
                <div className="tarifs-d">{tier.text}</div>
              </div>
            ))}
          </div>

          <div className="tarifs-two">
            <div className="tarifs-box">
              <h3>Acheter des jetons</h3>
              <p>À l'unité, {euros(PRIX_JETON_TTC)} TTC dans toutes les offres. En Pro et Business, packs de {PACKS_JETONS.map((p) => `${p.quantite} (${euros(p.prixTtc)})`).join(", ")}, soit {PACKS_JETONS.map((p) => euros(p.prixTtc / p.quantite)).join(", ")} le jeton. Aucun jeton inclus dans les abonnements ; 10 offerts en passant à Pro. Un jeton acheté n'expire jamais ; jamais remboursé en argent.</p>
            </div>
            <div className="tarifs-box">
              <h3>Ce que ça coûte vraiment</h3>
              <p>Un chantier Argent à 4 000 € : 3 jetons, {euros(3 * PRIX_JETON_TTC)} TTC à l'unité, soit environ 0,5 %. Un chantier Or à 15 000 € : 8 jetons, {euros((8 * PACK_MAX.prixTtc) / PACK_MAX.quantite)} TTC en pack {PACK_MAX.quantite}, soit 0,3 %. Et les demandes qui arrivent par votre KojiPage ne coûtent jamais de jeton.</p>
            </div>
          </div>
        </div>
      </section>

      <section id="comparatif" style={{ padding: "72px 0" }}>
        <div className="tarifs-wrap" style={{ display: "flex", flexDirection: "column", gap: 28 }}>
          <div>
            <span className="tarifs-eyebrow">Dans le détail</span>
            <h2 className="tarifs-h2" style={{ marginTop: 10 }}>Ce que contient chaque offre</h2>
          </div>
          <div className="tarifs-tablebox">
            <table>
              <thead>
                <tr><th>Fonction</th><th className="c">Start</th><th className="c">Standard</th><th className="c">Pro</th><th className="c">Business</th></tr>
              </thead>
              <tbody>
                {TABLEAU_FORMULES.map(([label, start, standard, pro, biz]) => (
                  <tr key={label}>
                    <td>{label}</td>
                    <td className="c">{cell(start)}</td>
                    <td className="c">{cell(standard)}</td>
                    <td className="c">{cell(pro)}</td>
                    <td className="c">{cell(biz)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tarifs-sub">Le menu est le même dans toutes les offres : ce qui n'est pas inclus reste visible, grisé, et vous mène vers l'offre qui le contient. Essai de Pro gratuit {ESSAI_PRO_JOURS} jours à l'inscription.</p>
        </div>
      </section>

      <section id="faq" style={{ padding: "0 0 80px" }}>
        <div className="tarifs-wrap" style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <h2 className="tarifs-h2">Questions fréquentes</h2>
          <div className="tarifs-faq">
            {FAQ.map((item) => (
              <div className="tarifs-q" key={item.q}>
                <h4>{item.q}</h4>
                <p>{item.a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
