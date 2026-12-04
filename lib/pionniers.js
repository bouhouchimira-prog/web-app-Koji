// Programme pionniers (note v3 revue par les propositions d'Imed, 4 déc.,
// points 9 à 11). Pur, sans accès réseau.
//
// - 150 places au total, dont 30 au plus en Business.
// - Un seul compteur affiché (« Il reste 47 places ») ; le quota de 10 par
//   métier et par département est vérifié à l'inscription : complet, le
//   pionnier peut s'inscrire au prix normal.
// - Pro 29 € TTC, Business 69 € TTC (290 € / 690 € par an), prix bloqué
//   24 mois ; jetons au prix public.
// - Jetons de bienvenue : 10 en mensuel, 30 en annuel (au lieu des 10
//   offerts à tout passage en Pro).
// - Aucune condition d'activité. Résiliation libre : le statut est perdu
//   et la place revient au compteur.
// - Badge Pionnier sur la KojiPage ; aucune priorité de classement dans le
//   Radar.

export const PLACES_PIONNIERS = 150;
export const PLACES_BUSINESS_MAX = 30;
export const QUOTA_METIER_DEPARTEMENT = 10;
export const DUREE_PIONNIER_MOIS = 24;

// Jetons offerts : à tout passage en Pro ou Business, et aux pionniers
// (plus en annuel). Les jetons offerts ont une date limite ; les jetons
// achetés n'en ont pas.
export const JETONS_PASSAGE_PRO = { quantite: 10, jours: 60 };
export const JETONS_PIONNIER = { month: { quantite: 10, jours: 60 }, year: { quantite: 30, jours: 90 } };

export const actifs = (pionniers = []) => pionniers.filter((p) => p.statut === "actif");
export const placesRestantes = (pionniers = []) => Math.max(0, PLACES_PIONNIERS - actifs(pionniers).length);

const sansAccents = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

// Département d'un code postal français : « 93 », « 2A », « 2B », « 974 ».
export function departementDe(codePostal = "") {
  const cp = String(codePostal || "").replace(/\s/g, "");
  if (!/^\d{5}$/.test(cp)) return "";
  if (cp.startsWith("97") || cp.startsWith("98")) return cp.slice(0, 3);
  if (cp.startsWith("20")) return Number(cp.slice(0, 3)) < 202 ? "2A" : "2B";
  return cp.slice(0, 2);
}

// Métier principal déclaré par l'entreprise (le premier).
export const metierDe = (professions = []) => sansAccents((Array.isArray(professions) ? professions : [])[0] || "");

// Peut-on devenir pionnier ? { ok } ou { ok: false, raison, message }.
export function eligibilitePionnier({ pionniers = [], userId = "", formule = "pro", metier = "", departement = "" } = {}) {
  const a = actifs(pionniers);
  if (a.some((p) => p.userId === userId)) return { ok: false, raison: "deja", message: "Vous êtes déjà pionnier." };
  if (pionniers.some((p) => p.userId === userId && p.statut === "perdu")) {
    return { ok: false, raison: "perdu", message: "Le statut pionnier se perd à la résiliation : vous pouvez vous abonner au prix normal." };
  }
  if (a.length >= PLACES_PIONNIERS) return { ok: false, raison: "complet", message: "Les 150 places pionniers sont prises." };
  if (formule === "business" && a.filter((p) => p.formule === "business").length >= PLACES_BUSINESS_MAX) {
    return { ok: false, raison: "business", message: `Les ${PLACES_BUSINESS_MAX} places pionniers Business sont prises : vous pouvez prendre Pro au prix pionnier, ou Business au prix normal.` };
  }
  if (!metier || !departement) {
    return { ok: false, raison: "profil", message: "Indiquez votre métier et le code postal de votre entreprise dans votre profil pour réserver une place pionnier." };
  }
  if (a.filter((p) => p.metier === metier && p.departement === departement).length >= QUOTA_METIER_DEPARTEMENT) {
    return { ok: false, raison: "quota", message: `Les ${QUOTA_METIER_DEPARTEMENT} places pionniers de votre métier dans votre département sont prises : vous pouvez vous inscrire au prix normal.` };
  }
  return { ok: true };
}

// Fiche d'un nouveau pionnier.
export function nouveauPionnier({ userId, formule, interval, metier, departement, maintenant = new Date().toISOString() }) {
  const fin = new Date(maintenant);
  fin.setUTCMonth(fin.getUTCMonth() + DUREE_PIONNIER_MOIS);
  return { userId, formule, interval, metier, departement, depuis: maintenant, prixBloqueJusquA: fin.toISOString(), statut: "actif" };
}

export const estPionnier = (pionniers = [], userId = "") => actifs(pionniers).some((p) => p.userId === userId);

// Jetons offerts à l'activation d'un abonnement payant : une seule fois par
// compte. Pionnier : 10 en mensuel, 30 en annuel ; sinon 10 en passant à
// Pro ou Business. Renvoie l'achat offert à ajouter, ou null.
export function jetonsActivation({ achats = [], userId, formule, interval = "month", pionnier = false, maintenant = new Date().toISOString() }) {
  if (formule !== "pro" && formule !== "business") return null;
  if (achats.some((a) => a.userId === userId && (a.offert === "activation" || a.offert === "pionnier"))) return null;
  const regle = pionnier ? JETONS_PIONNIER[interval === "year" ? "year" : "month"] : JETONS_PASSAGE_PRO;
  const expire = new Date(new Date(maintenant).getTime() + regle.jours * 86400000).toISOString();
  return { id: `offert-${pionnier ? "pionnier" : "activation"}-${userId}`, userId, quantite: regle.quantite, montantTtc: 0, offert: pionnier ? "pionnier" : "activation", expireLe: expire, le: maintenant };
}
