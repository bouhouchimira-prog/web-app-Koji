import Stripe from "stripe";

let client = null;

export const hasStripe = Boolean(process.env.STRIPE_SECRET_KEY);

export function getStripe() {
  if (!hasStripe) {
    throw new Error("Stripe n'est pas configuré — définissez STRIPE_SECRET_KEY dans .env.local");
  }
  if (!client) client = new Stripe(process.env.STRIPE_SECRET_KEY);
  return client;
}

// 3 paliers (24 oct, page publique /abonnement, maquette Amira) : Start
// (gratuit, aucun prix Stripe), Pro et Business, chacun mensuel/annuel.
// Remplace l'ancien modele 1 plan + 2 addons cumulables (Site web Koji,
// Koji Premium) — ces 2 addons disparaissent de la vente/gestion, mais les
// champs _addonWebsite/_addonPremium restent tels quels dans le modele de
// donnees (dormants, plus jamais ecrits par le webhook). Crees via
// scripts/stripe-setup-3-tiers.js, puis colles dans .env.local (et Vercel).
// Radar des Chantiers reste inclus dans Pro/Business (pas de prix separe) —
// la seule mecanique d'argent du Radar aujourd'hui est l'escrow Stripe
// Connect particulier→entreprise (voir app/api/billing/connect et
// .../offres/[id]/paiement), une capacite Stripe differente de ces
// abonnements. Le systeme de "jetons" affiche sur la page publique n'est
// pas encore relie a Stripe (Phase 2, pas construit).
//
// Note d'ABL v3 du 2 déc. : prix TTC (Pro 39 € / 390 €, Business 89 € /
// 890 €). Les prix Stripe sont créés à ces montants TTC, puis leurs
// identifiants remplacent ceux des variables ci-dessous. Pour que la TVA
// apparaisse sur les factures Stripe sans changer le montant payé, un taux
// « TVA 20 % » inclus dans le prix (inclusive) est créé dans Stripe et son
// identifiant posé dans STRIPE_TAX_RATE_TVA : il est alors appliqué à chaque
// paiement (abonnements et jetons). Sans lui, le montant payé est le même
// mais la facture Stripe n'affiche pas la TVA.
export const TAUX_TVA_STRIPE = process.env.STRIPE_TAX_RATE_TVA || "";
export const avecTva = (ligne) => (TAUX_TVA_STRIPE ? { ...ligne, tax_rates: [TAUX_TVA_STRIPE] } : ligne);

// Standard (propositions d'Imed, 4 déc.) : 15 € TTC par mois, au mois
// seulement.
export const STANDARD_PRICE_IDS = {
  month: process.env.STRIPE_PRICE_STANDARD_MONTHLY || "",
  year: ""
};

export const PRO_PRICE_IDS = {
  month: process.env.STRIPE_PRICE_PRO_MONTHLY || "",
  year: process.env.STRIPE_PRICE_PRO_YEARLY || ""
};

export const BUSINESS_PRICE_IDS = {
  month: process.env.STRIPE_PRICE_BUSINESS_MONTHLY || "",
  year: process.env.STRIPE_PRICE_BUSINESS_YEARLY || ""
};

// Prix pionniers (Pro 29 € / 290 €, Business 69 € / 690 € TTC, bloqués
// 24 mois) : lib/pionniers.js.
export const PIONNIER_PRICE_IDS = {
  pro: { month: process.env.STRIPE_PRICE_PRO_PIONNIER_MONTHLY || "", year: process.env.STRIPE_PRICE_PRO_PIONNIER_YEARLY || "" },
  business: { month: process.env.STRIPE_PRICE_BUSINESS_PIONNIER_MONTHLY || "", year: process.env.STRIPE_PRICE_BUSINESS_PIONNIER_YEARLY || "" }
};
export const pionnierPriceIdFor = (plan, interval) => PIONNIER_PRICE_IDS[plan]?.[interval] || "";

export function priceIdFor(plan, interval) {
  const ids = plan === "business" ? BUSINESS_PRICE_IDS : plan === "standard" ? STANDARD_PRICE_IDS : PRO_PRICE_IDS;
  return ids[interval] || "";
}

// Reverse lookup used by the webhook, which only receives Stripe price ids.
export function planAndIntervalFromPriceId(priceId) {
  if (!priceId) return null;
  if (priceId === STANDARD_PRICE_IDS.month) return { plan: "standard", interval: "month" };
  for (const plan of ["pro", "business"]) {
    for (const interval of ["month", "year"]) {
      if (priceId === PIONNIER_PRICE_IDS[plan][interval]) return { plan, interval, pionnier: true };
    }
  }
  if (priceId === PRO_PRICE_IDS.month) return { plan: "pro", interval: "month" };
  if (priceId === PRO_PRICE_IDS.year) return { plan: "pro", interval: "year" };
  if (priceId === BUSINESS_PRICE_IDS.month) return { plan: "business", interval: "month" };
  if (priceId === BUSINESS_PRICE_IDS.year) return { plan: "business", interval: "year" };
  return null;
}
