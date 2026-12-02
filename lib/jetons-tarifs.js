// Prix des jetons du Radar et catégories de chantier : note d'ABL « Jetons,
// formules et pionniers », v2 du 10 novembre 2026 (parties 3 et 4).
// Source unique : serveur (achat Stripe, coût d'un chantier), page Tarifs du
// site, page Tarifs de l'app, recharge. Sans dépendance, importable partout.
//
// - Un seul jeton, un seul solde : 6 € HT à l'unité, quelle que soit l'offre.
// - Packs réservés à Pro et Business : 10 = 55 €, 30 = 150 €, 100 = 450 € HT.
// - Aucun jeton inclus dans les abonnements ; validité 12 mois ; jamais de
//   remboursement en argent.
// - Le nombre de jetons d'un chantier dépend de sa catégorie, fixée par le
//   prix recommandé Koji (TTC).

export const TVA_JETONS = 0.2;
export const PRIX_JETON_HT = 6;
export const VALIDITE_JETONS_MOIS = 12;
export const UNITE_MAX = 99;

export const PACKS_JETONS = [
  { quantite: 10, prixHt: 55 },
  { quantite: 30, prixHt: 150 },
  { quantite: 100, prixHt: 450 }
];

// `max` : montant TTC jusqu'auquel la catégorie s'applique (compris) ;
// Bronze s'arrête juste sous 2 000 €. Le nom au-delà de 60 000 € n'est pas
// encore choisi (note v2, « Encore ouvert ») : `nom` vide.
export const CATEGORIES_CHANTIER = [
  { id: "bronze", nom: "Bronze", tranche: "moins de 2 000 €", max: 1999.99, jetons: 2 },
  { id: "argent", nom: "Argent", tranche: "2 000 à 5 000 €", max: 5000, jetons: 3 },
  { id: "or", nom: "Or", tranche: "5 000 à 10 000 €", max: 10000, jetons: 6 },
  { id: "platine", nom: "Platine", tranche: "10 000 à 25 000 €", max: 25000, jetons: 10 },
  { id: "diamant", nom: "Diamant", tranche: "25 000 à 60 000 €", max: 60000, jetons: 15 },
  { id: "plus-60k", nom: "", tranche: "plus de 60 000 €", max: Infinity, jetons: 25 }
];

// Sans prix recommandé : catégorie Argent (3 jetons, comme l'ancien barème
// du milieu).
const PAR_DEFAUT = CATEGORIES_CHANTIER[1];

export function categorieChantier(ttc) {
  const m = Number(ttc) || 0;
  if (m <= 0) return PAR_DEFAUT;
  return CATEGORIES_CHANTIER.find((c) => m <= c.max) || CATEGORIES_CHANTIER[CATEGORIES_CHANTIER.length - 1];
}

// Libellé court d'une catégorie : « Or », ou la tranche si le nom n'est pas
// encore choisi.
export const nomCategorie = (c) => c?.nom || (c?.tranche ? `Chantier de ${c.tranche}` : "");

// Ce qu'une entreprise peut acheter selon son offre (Start : à l'unité
// seulement).
export function tarifJetons(palier = "start") {
  return {
    prixHt: PRIX_JETON_HT,
    packs: palier === "start" ? [] : PACKS_JETONS,
    packsReserves: palier === "start"
  };
}

// Achat demandé → { quantite, prixHt (total HT), pack } ou une erreur.
export function achatJetons({ palier = "start", pack, quantite } = {}) {
  if (pack !== undefined && pack !== null && pack !== "") {
    const p = PACKS_JETONS.find((x) => x.quantite === Number(pack));
    if (!p) return { erreur: "Ce pack n'existe pas." };
    if (palier === "start") return { erreur: "Les packs sont réservés aux offres Pro et Business." };
    return { quantite: p.quantite, prixHt: p.prixHt, pack: true };
  }
  const n = Math.floor(Number(quantite));
  if (!Number.isFinite(n) || n < 1 || n > UNITE_MAX) return { erreur: `Choisissez de 1 à ${UNITE_MAX} jetons à l'unité.` };
  return { quantite: n, prixHt: n * PRIX_JETON_HT, pack: false };
}

export const ttc = (ht) => Math.round(ht * (1 + TVA_JETONS) * 100) / 100;
