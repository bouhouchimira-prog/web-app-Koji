// Formules, prix et modules : note d'ABL « Formules, modules, jetons et
// pionniers », v3 du 2 décembre 2026 (parties 2 et 3). Prix affichés TTC
// (TVA 20 %), HT en petit dessous. Source unique de l'affichage : site
// (app/entreprise/SiteParts.jsx, tarifs/TarifsPage.jsx), page Tarifs de l'app
// (components/PricingPlans.jsx). Le back-office en garde une copie
// (admin/lib/bo/tarifs.ts). Sans dépendance, importable partout.
//
// Les montants facturés viennent des prix Stripe (lib/stripe.js) : ils
// doivent être créés avec les mêmes montants TTC.

export const TVA = 0.2;
export const ht = (ttc) => Math.round((ttc / (1 + TVA)) * 100) / 100;
export const euros = (n) => `${new Intl.NumberFormat("fr-FR", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(n)} €`;

// Prix publics TTC. Annuel = 10 mois payés pour 12.
export const PRIX = {
  start: { mois: 0, an: 0 },
  pro: { mois: 39, an: 390 },
  business: { mois: 89, an: 890 }
};

// Prix pionniers TTC, bloqués 24 mois (programme pionniers, lot 3).
export const PRIX_PIONNIER = {
  pro: { mois: 29, an: 290 },
  business: { mois: 69, an: 690 }
};

export const ESSAI_PRO_JOURS = 30;

// Limites de Start (lot 2 pour leur application côté serveur).
export const LIMITES_START = { devisEnvoyesMois: 1, facturesMois: 1, chantiersActifs: 3 };

// Tableau de la partie 2. [libellé, Start, Pro, Business] ; true = inclus,
// false = non inclus, texte = limite affichée telle quelle.
export const TABLEAU_FORMULES = [
  ["Préparer des devis", "Illimité", "Illimité", "Illimité"],
  ["Envoyer des devis", "1 par mois + ceux en réponse au Radar", "Illimité", "Illimité"],
  ["Devis en réponse à la KojiPage", "Comptent dans la limite", "Illimités", "Illimités"],
  ["Factures (acompte compris)", "1 par mois", "Illimitées", "Illimitées"],
  ["Avenants", false, true, true],
  ["Chantiers actifs", "3", "Illimités", "Illimités"],
  ["Fournitures, bibliothèque, Mes prix, dépenses", false, true, true],
  ["Réseau pro", "Vitrine : voit les offres, ne postule pas", true, true],
  ["Équipe, pointage, vue compagnon, stock", false, "En module", true],
  ["Comptes", "1", "1", "5 bureau, compagnons inclus"],
  ["KojiPage, Radar, messages traduits, hors ligne", true, true, true],
  ["Achat de jetons", "À l'unité", "Unité et packs", "Unité et packs"],
  ["Mention « Réalisé avec Koji » sur les PDF", "Oui", "Retirable", "Retirable"],
  ["Essai", `Pro gratuit ${ESSAI_PRO_JOURS} jours`, false, false]
];

// Modules à la carte (partie 3), TTC par mois. Mensuels, sans engagement,
// sans remise pionnier.
export const MODULES = {
  start: [
    { id: "devis", nom: "Devis illimités", contenu: "Envoi illimité, avenants, versions, relances", ttc: 15 },
    { id: "facturation", nom: "Facturation", contenu: "Factures illimitées (acomptes, situations, avoirs), relances, facture électronique", ttc: 15 },
    { id: "achats", nom: "Achats", contenu: "Fournitures, bons de commande, bibliothèque, Mes prix", ttc: 10 },
    { id: "gestion", nom: "Gestion", contenu: "Dépenses par chantier, marge, export pour le comptable", ttc: 10 }
  ],
  pro: [
    { id: "equipe", nom: "Équipe", contenu: "Planning par compagnon, pointage, vue compagnon, jusqu'à 3 compagnons", ttc: 29 },
    { id: "stock", nom: "Stock", contenu: "Stock léger", ttc: 10 },
    { id: "compte-bureau", nom: "Compte bureau", contenu: "Un compte bureau de plus (aussi en Business au-delà de 5)", ttc: 12 }
  ]
};

// Plafond : dès que formule + modules atteignent le prix de la formule
// supérieure, Koji propose celle-ci. Renvoie la formule à proposer ou null.
export function plafondModules(formule, idsModules = []) {
  const suivante = formule === "start" ? "pro" : formule === "pro" ? "business" : null;
  if (!suivante) return null;
  const total = PRIX[formule].mois + (MODULES[formule] || []).filter((m) => idsModules.includes(m.id)).reduce((s, m) => s + m.ttc, 0);
  return total >= PRIX[suivante].mois ? { formule: suivante, total, prix: PRIX[suivante].mois } : null;
}

// Cartes des offres (site et app).
export const CARTES = [
  {
    id: "start",
    nom: "Start",
    pour: "Pour l'artisan qui démarre ou veut essayer",
    points: ["1 devis envoyé et 1 facture par mois", "3 chantiers actifs", "Votre KojiPage et le Radar des chantiers", "Réseau pro en vitrine", `Pro gratuit ${ESSAI_PRO_JOURS} jours à l'inscription`],
    cta: "Créer mon compte gratuit"
  },
  {
    id: "pro",
    nom: "Pro",
    badge: "Conseillé",
    pour: "Pour l'artisan qui devise et facture chaque semaine",
    points: ["Devis et factures illimités", "Avenants, facture électronique", "Fournitures, bibliothèque, Mes prix, dépenses", "Réseau pro", "Packs de jetons", "Mention Koji retirable des PDF"],
    cta: "Essayer Pro"
  },
  {
    id: "business",
    nom: "Business",
    pour: "Pour l'entreprise avec une équipe",
    points: ["Tout Pro", "Équipe, pointage, vue compagnon", "Stock", "5 comptes bureau, compagnons inclus"],
    cta: "Essayer Business"
  }
];
