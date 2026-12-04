// Prix et offres (maquette PRO-24.10) : les règles en vigueur dans koji-web,
// recopiées ici pour l'affichage (le back-office est une application
// séparée). Sources : lib/offres.js (formules, prix TTC, documents) et
// lib/jetons-tarifs.js (jeton, packs, catégories) — note d'ABL v3 revue par
// les propositions d'Imed (4 déc.) ; lib/plan.js (POSITION_LIMITS). Toute
// modification de ces règles se fait dans koji-web, puis ici. Prix TTC.
export const OFFRES_KOJI = [
  { plan: 'start', label: 'Start', comptes: 1, packs: false, positions: 2, pionnier: null, inclus: 'Chantiers trouvés sur Koji sans limite, 3 documents perso par mois (devis, facture ou avenant), KojiPage, Radar, Réseau pro visible' },
  { plan: 'standard', label: 'Standard', comptes: 1, packs: false, positions: 2, pionnier: null, inclus: 'Tout Start, 8 documents perso par mois, au mois seulement' },
  { plan: 'pro', label: 'Pro', comptes: 1, packs: true, positions: 5, pionnier: { mois: 29, an: 290 }, inclus: 'Tous les outils sans limite, fournitures, bibliothèque, Mes prix, dépenses, Réseau pro' },
  { plan: 'business', label: 'Business', comptes: 5, packs: true, positions: 15, pionnier: { mois: 69, an: 690 }, inclus: 'Tout Pro, équipe, pointage, vue compagnon, stock, 5 comptes bureau' }
] as const

// Prix publics TTC attendus dans Stripe (pour repérer un écart). Standard :
// pas d'annuel.
export const PRIX_PUBLICS: Record<string, { mois: number; an: number | null }> = {
  start: { mois: 0, an: 0 },
  standard: { mois: 15, an: null },
  pro: { mois: 39, an: 390 },
  business: { mois: 89, an: 890 }
}

// Un seul jeton, aucun inclus dans les abonnements. Un jeton acheté n'expire
// jamais ; seuls les jetons offerts ont une date limite.
export const PRIX_JETON_TTC = 7
export const PACKS_JETONS = [
  { quantite: 10, prixTtc: 65 },
  { quantite: 30, prixTtc: 180 },
  { quantite: 100, prixTtc: 540 }
]

// Nombre de jetons d'un chantier du Radar selon sa catégorie (prix
// recommandé Koji TTC). Au-delà de 60 000 € : enchère de 48 h.
export const BAREME_JETONS = [
  { tranche: 'Bronze · 300 – 2 000 €', jetons: 1, enchere: false },
  { tranche: 'Argent · 2 000 – 5 000 €', jetons: 3, enchere: false },
  { tranche: 'Or · 5 000 – 25 000 €', jetons: 8, enchere: false },
  { tranche: 'Diamant · 25 000 – 60 000 €', jetons: 15, enchere: false },
  { tranche: 'Enchère · plus de 60 000 €', jetons: 25, enchere: true },
  { tranche: 'sans prix recommandé (Argent)', jetons: 3, enchere: false }
]
