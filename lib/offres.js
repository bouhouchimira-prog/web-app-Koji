// Formules et prix : note d'ABL v3 du 2 décembre 2026, revue par les
// propositions d'Imed (« Formules et jetons : mes suggestions », appliquées
// le 4 décembre à la demande de la responsable technique). Prix affichés
// TTC (TVA 20 %), HT en petit dessous. Source unique de l'affichage : site
// (app/entreprise/SiteParts.jsx, tarifs/TarifsPage.jsx), page Tarifs de l'app
// (components/PricingPlans.jsx). Le back-office en garde une copie
// (admin/lib/bo/tarifs.ts). Sans dépendance, importable partout.
//
// - Quatre formules : Start (0 €), Standard (15 €/mois), Pro, Business.
// - Les formules servent à gérer ses propres clients ; les chantiers trouvés
//   sur Koji (Radar) n'ont aucune limite, quelle que soit la formule.
// - Plus de modules à la carte : Équipe, pointage, stock, comptes = Business.
//
// Les montants facturés viennent des prix Stripe (lib/stripe.js) : ils
// doivent être créés avec les mêmes montants TTC.

export const TVA = 0.2;
export const ht = (ttc) => Math.round((ttc / (1 + TVA)) * 100) / 100;
export const euros = (n) => `${new Intl.NumberFormat("fr-FR", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(n)} €`;

// Prix publics TTC. Annuel = 10 mois payés pour 12. Standard : mensuel
// seulement (pas d'annuel dans la proposition).
export const PRIX = {
  start: { mois: 0, an: 0 },
  standard: { mois: 15, an: null },
  pro: { mois: 39, an: 390 },
  business: { mois: 89, an: 890 }
};

// Prix pionniers TTC, bloqués 24 mois (programme pionniers). Standard : à
// définir, pas de prix pionnier pour l'instant.
export const PRIX_PIONNIER = {
  pro: { mois: 29, an: 290 },
  business: { mois: 69, an: 690 }
};

export const ESSAI_PRO_JOURS = 30;

// Documents perso par mois (devis envoyé, facture émise ou avenant, un seul
// compteur) ; ceux d'un chantier trouvé sur Koji ne comptent pas.
export const DOCUMENTS_MOIS = { start: 3, standard: 8 };

// Tableau des formules. [libellé, Start, Standard, Pro, Business] ; true =
// inclus, false = non inclus, texte = limite affichée telle quelle.
export const TABLEAU_FORMULES = [
  ["Chantiers trouvés sur Koji (Radar)", "Sans limite", "Sans limite", "Sans limite", "Sans limite"],
  ["Préparer des devis", "Illimité", "Illimité", "Illimité", "Illimité"],
  ["Documents pour vos propres clients : devis, facture ou avenant", `${DOCUMENTS_MOIS.start} par mois`, `${DOCUMENTS_MOIS.standard} par mois`, "Illimités", "Illimités"],
  ["Fournitures, bibliothèque, Mes prix, dépenses", false, false, true, true],
  ["Réseau pro", "Visible", "Visible", true, true],
  ["Équipe, pointage, vue compagnon, stock", false, false, false, true],
  ["Comptes", "1", "1", "1", "5 bureau, compagnons inclus"],
  ["KojiPage, Radar, messages traduits, hors ligne", true, true, true, true],
  ["Achat de jetons", "À l'unité", "À l'unité", "Unité et packs", "Unité et packs"],
  ["Mention « Réalisé avec Koji » sur les PDF", "Oui", "Oui", "Retirable", "Retirable"],
  ["Essai", `Pro gratuit ${ESSAI_PRO_JOURS} jours`, false, false, false]
];

// Cartes des offres (site et app).
export const CARTES = [
  {
    id: "start",
    nom: "Start",
    pour: "Pour l'artisan qui démarre ou prend ses chantiers sur Koji",
    points: ["Chantiers trouvés sur Koji sans limite", `${DOCUMENTS_MOIS.start} documents par mois pour vos clients`, "Votre KojiPage et le Radar des chantiers", "Réseau pro visible", `Pro gratuit ${ESSAI_PRO_JOURS} jours à l'inscription`],
    cta: "Créer mon compte gratuit"
  },
  {
    id: "standard",
    nom: "Standard",
    pour: "Pour l'artisan qui fait quelques chantiers par mois",
    points: ["Tout Start", `${DOCUMENTS_MOIS.standard} documents par mois pour vos clients (devis, facture ou avenant)`, "Sans engagement"],
    cta: "Passer en Standard"
  },
  {
    id: "pro",
    nom: "Pro",
    badge: "Conseillé",
    pour: "Pour l'artisan qui devise et facture chaque semaine",
    points: ["Tous les outils sans limite", "Fournitures, bibliothèque, Mes prix, dépenses", "Réseau pro", "Packs de jetons", "10 jetons offerts en passant à Pro", "Mention Koji retirable des PDF"],
    cta: "Essayer Pro"
  },
  {
    id: "business",
    nom: "Business",
    pour: "Pour l'entreprise avec une équipe",
    points: ["Tout Pro", "Équipe, pointage, vue compagnon", "Stock", "5 comptes bureau, compagnons inclus", "Un solde de jetons partagé"],
    cta: "Essayer Business"
  }
];
