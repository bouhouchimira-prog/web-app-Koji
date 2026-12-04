// Prix des jetons du Radar et catégories de chantier : note d'ABL « Formules,
// modules, jetons et pionniers », v3 du 2 décembre 2026 (partie 4), qui
// remplace la v2. Prix affichés et facturés TTC (TVA 20 %), HT à côté.
// Source unique : serveur (achat Stripe, coût d'un chantier), page Tarifs du
// site, page Tarifs de l'app, recharge. Sans dépendance, importable partout.
//
// - Un seul jeton, un seul solde : 7 € TTC à l'unité, quelle que soit l'offre
//   (prix « proposé, à valider » dans la note, appliqué le 2 déc.).
// - Packs réservés à Pro et Business : 10 = 65 €, 30 = 180 €, 100 = 540 € TTC.
// - Aucun jeton inclus dans les abonnements ; jamais de remboursement en
//   argent. Un jeton acheté n'expire jamais ; seuls les jetons offerts ont
//   une date limite (propositions d'Imed, 4 déc.).
// - Le nombre de jetons d'un chantier dépend de sa catégorie, fixée par le
//   prix recommandé Koji (TTC).

export const TVA_JETONS = 0.2;
export const PRIX_JETON_TTC = 7;
export const UNITE_MAX = 99;

export const PACKS_JETONS = [
  { quantite: 10, prixTtc: 65 },
  { quantite: 30, prixTtc: 180 },
  { quantite: 100, prixTtc: 540 }
];

// Catégories (propositions d'Imed, 4 déc. : Or et Platine fusionnés à 8
// jetons, enchère au-delà de 60 000 €). `max` : montant TTC jusqu'auquel la
// catégorie s'applique (compris) ; Bronze s'arrête juste sous 2 000 €. Un
// chantier de moins de 300 € reste compté Bronze tant que rien n'est décidé.
// Au-delà de 60 000 € : enchère de 48 h, mise de départ 25 jetons
// (lib/radar-enchere.js) ; `jetons` est alors la mise minimale.
export const MISE_MINIMALE_ENCHERE = 25;
export const CATEGORIES_CHANTIER = [
  { id: "bronze", nom: "Bronze", tranche: "300 à 2 000 €", max: 1999.99, jetons: 1 },
  { id: "argent", nom: "Argent", tranche: "2 000 à 5 000 €", max: 5000, jetons: 3 },
  { id: "or", nom: "Or", tranche: "5 000 à 25 000 €", max: 25000, jetons: 8 },
  { id: "diamant", nom: "Diamant", tranche: "25 000 à 60 000 €", max: 60000, jetons: 15 },
  { id: "enchere", nom: "Enchère", tranche: "plus de 60 000 €", max: Infinity, jetons: MISE_MINIMALE_ENCHERE, enchere: true }
];

// Sans prix recommandé : catégorie Argent (3 jetons).
const PAR_DEFAUT = CATEGORIES_CHANTIER[1];

export function categorieChantier(ttc) {
  const m = Number(ttc) || 0;
  if (m <= 0) return PAR_DEFAUT;
  return CATEGORIES_CHANTIER.find((c) => m <= c.max) || CATEGORIES_CHANTIER[CATEGORIES_CHANTIER.length - 1];
}

// Libellé court d'une catégorie : « Or », ou la tranche si le nom n'est pas
// encore choisi.
export const nomCategorie = (c) => c?.nom || (c?.tranche ? `Chantier de ${c.tranche}` : "");

// HT d'un montant TTC, arrondi au centime.
export const ht = (ttc) => Math.round((ttc / (1 + TVA_JETONS)) * 100) / 100;

// Ce qu'une entreprise peut acheter selon son offre (Start : à l'unité
// seulement).
export function tarifJetons(palier = "start") {
  return {
    prixTtc: PRIX_JETON_TTC,
    packs: palier === "start" ? [] : PACKS_JETONS,
    packsReserves: palier === "start"
  };
}

// Achat demandé → { quantite, prixTtc (total TTC), pack } ou une erreur.
export function achatJetons({ palier = "start", pack, quantite } = {}) {
  if (pack !== undefined && pack !== null && pack !== "") {
    const p = PACKS_JETONS.find((x) => x.quantite === Number(pack));
    if (!p) return { erreur: "Ce pack n'existe pas." };
    if (palier === "start") return { erreur: "Les packs sont réservés aux offres Pro et Business." };
    return { quantite: p.quantite, prixTtc: p.prixTtc, pack: true };
  }
  const n = Math.floor(Number(quantite));
  if (!Number.isFinite(n) || n < 1 || n > UNITE_MAX) return { erreur: `Choisissez de 1 à ${UNITE_MAX} jetons à l'unité.` };
  return { quantite: n, prixTtc: n * PRIX_JETON_TTC, pack: false };
}
