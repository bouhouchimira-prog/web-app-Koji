// Accès au Radar avant l'ouverture publique (programme pionniers, note v3
// et propositions d'Imed). Pur, sans accès réseau.
//
// La date d'ouverture publique est réglée par la variable d'environnement
// RADAR_OUVERTURE_PUBLIQUE (« 2027-01-15 », minuit heure de Paris, ou une
// date ISO complète). Sans date, ou une fois la date passée, le Radar est
// ouvert à tous les comptes Koji Pro, comme avant.
//
// Avant la date, seuls les pionniers actifs (et l'administrateur) voient
// les nouveaux chantiers, ouvrent leur fiche, se positionnent et reçoivent
// l'alerte « nouveau chantier ». Les autres entreprises gardent tout ce
// qu'elles ont déjà : leurs positions en cours, leurs fils, leurs rendez-vous.
// Une fois ouvert, aucune priorité de classement pour les pionniers.

const JOUR = /^\d{4}-\d{2}-\d{2}$/;

// Minuit à Paris pour un jour « AAAA-MM-JJ » (heure d'hiver ou d'été).
function minuitParis(jour) {
  const utc = new Date(`${jour}T00:00:00Z`);
  const heure = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" }).format(utc));
  return new Date(utc.getTime() - heure * 3600000).toISOString();
}

/** Date d'ouverture publique en ISO, ou "" (pas de date : Radar ouvert). */
export function dateOuverture(valeur = process.env.RADAR_OUVERTURE_PUBLIQUE) {
  const v = String(valeur || "").trim();
  if (!v) return "";
  if (JOUR.test(v)) return minuitParis(v);
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? new Date(t).toISOString() : "";
}

/** Le Radar est-il ouvert à toutes les entreprises ? */
export const radarOuvert = (ouverture = "", maintenant = new Date().toISOString()) =>
  !ouverture || String(maintenant) >= String(ouverture);

/**
 * Accès d'une entreprise au Radar.
 * { ouvert: ouvert à tous, acces: peut voir et prendre de nouveaux
 *   chantiers, anticipe: accès pionnier avant l'ouverture, le: date ISO ou "" }
 */
export function accesRadar({ ouverture = "", maintenant = new Date().toISOString(), pionnier = false, admin = false } = {}) {
  const ouvert = radarOuvert(ouverture, maintenant);
  const acces = ouvert || Boolean(pionnier) || Boolean(admin);
  return { ouvert, acces, anticipe: !ouvert && acces, le: ouvert ? "" : ouverture };
}

/** « 15 janvier 2027 » */
export const jourOuverture = (iso) =>
  iso ? new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" }).format(new Date(iso)) : "";

/** Refus d'une action sur un nouveau chantier avant l'ouverture. */
export const messageAvantOuverture = (iso) =>
  `Le Radar ouvre à toutes les entreprises le ${jourOuverture(iso)}. D'ici là, il est réservé aux pionniers Koji.`;
