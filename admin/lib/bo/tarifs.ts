// Prix et offres (maquette PRO-24.10) : les règles en vigueur dans koji-web,
// recopiées ici pour l'affichage (le back-office est une application
// séparée). Sources : lib/jetons-tarifs.js (prix du jeton, packs, catégories
// de chantier — note d'ABL v2 du 10 novembre), lib/plan.js (POSITION_LIMITS,
// START_POSITION_LIMIT), app/entreprise/SiteParts.jsx (comptes, devis IA de
// Start). Toute modification de ces règles se fait dans koji-web, puis ici.
export const OFFRES_KOJI = [
  { plan: 'start', label: 'Start', comptes: 1, packs: false, positions: 2, inclus: "5 devis avec l'IA par mois, chantiers, page Koji, Radar avec jetons" },
  { plan: 'pro', label: 'Pro', comptes: 1, packs: true, positions: 5, inclus: 'Tout Start, factures, facture électronique, fournitures et bibliothèque, réseau pro' },
  { plan: 'business', label: 'Business', comptes: 5, packs: true, positions: 15, inclus: 'Tout Pro, dépenses par chantier, équipe, planning et heures' }
] as const

// Un seul jeton, aucun inclus dans les abonnements, valable 12 mois.
export const PRIX_JETON_HT = 6
export const PACKS_JETONS = [
  { quantite: 10, prixHt: 55 },
  { quantite: 30, prixHt: 150 },
  { quantite: 100, prixHt: 450 }
]

// Nombre de jetons d'un chantier du Radar selon sa catégorie (prix
// recommandé Koji TTC). Le nom au-delà de 60 000 € n'est pas encore choisi.
export const BAREME_JETONS = [
  { tranche: 'Bronze · moins de 2 000 €', jetons: 2 },
  { tranche: 'Argent · 2 000 – 5 000 €', jetons: 3 },
  { tranche: 'Or · 5 000 – 10 000 €', jetons: 6 },
  { tranche: 'Platine · 10 000 – 25 000 €', jetons: 10 },
  { tranche: 'Diamant · 25 000 – 60 000 €', jetons: 15 },
  { tranche: 'plus de 60 000 € (nom à choisir)', jetons: 25 },
  { tranche: 'sans prix recommandé (Argent)', jetons: 3 }
]
