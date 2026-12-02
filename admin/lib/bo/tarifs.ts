// Prix et offres (maquette PRO-24.10) : les règles en vigueur dans koji-web,
// recopiées ici pour l'affichage (le back-office est une application
// séparée). Sources : lib/offres.js (formules, prix TTC, modules) et
// lib/jetons-tarifs.js (jeton, packs, catégories) — note d'ABL v3 du
// 2 décembre ; lib/plan.js (POSITION_LIMITS). Toute modification de ces
// règles se fait dans koji-web, puis ici. Prix TTC, TVA 20 %.
export const OFFRES_KOJI = [
  { plan: 'start', label: 'Start', comptes: 1, packs: false, positions: 2, pionnier: null, inclus: '1 devis envoyé et 1 facture par mois, 3 chantiers actifs, KojiPage, Radar, Réseau pro en vitrine' },
  { plan: 'pro', label: 'Pro', comptes: 1, packs: true, positions: 5, pionnier: { mois: 29, an: 290 }, inclus: 'Devis et factures illimités, avenants, fournitures, bibliothèque, Mes prix, dépenses, Réseau pro' },
  { plan: 'business', label: 'Business', comptes: 5, packs: true, positions: 15, pionnier: { mois: 69, an: 690 }, inclus: 'Tout Pro, équipe, pointage, vue compagnon, stock, 5 comptes bureau' }
] as const

// Prix publics TTC attendus dans Stripe (pour repérer un écart).
export const PRIX_PUBLICS: Record<string, { mois: number; an: number }> = {
  start: { mois: 0, an: 0 },
  pro: { mois: 39, an: 390 },
  business: { mois: 89, an: 890 }
}

export const MODULES_KOJI = [
  { formule: 'Start', nom: 'Devis illimités', ttc: 15 },
  { formule: 'Start', nom: 'Facturation', ttc: 15 },
  { formule: 'Start', nom: 'Achats', ttc: 10 },
  { formule: 'Start', nom: 'Gestion', ttc: 10 },
  { formule: 'Pro', nom: 'Équipe', ttc: 29 },
  { formule: 'Pro', nom: 'Stock', ttc: 10 },
  { formule: 'Pro', nom: 'Compte bureau', ttc: 12 }
]

// Un seul jeton, aucun inclus dans les abonnements, valable 12 mois.
export const PRIX_JETON_TTC = 7
export const PACKS_JETONS = [
  { quantite: 10, prixTtc: 65 },
  { quantite: 30, prixTtc: 180 },
  { quantite: 100, prixTtc: 540 }
]

// Nombre de jetons d'un chantier du Radar selon sa catégorie (prix
// recommandé Koji TTC). Le nom au-delà de 60 000 € n'est pas encore choisi.
export const BAREME_JETONS = [
  { tranche: 'Bronze · 300 – 2 000 €', jetons: 1 },
  { tranche: 'Argent · 2 000 – 5 000 €', jetons: 3 },
  { tranche: 'Or · 5 000 – 10 000 €', jetons: 6 },
  { tranche: 'Platine · 10 000 – 25 000 €', jetons: 10 },
  { tranche: 'Diamant · 25 000 – 60 000 €', jetons: 15 },
  { tranche: 'plus de 60 000 € (nom à choisir)', jetons: 25 },
  { tranche: 'sans prix recommandé (Argent)', jetons: 3 }
]
