import { distanceKm } from "./geo.js";
import { buildWebUser } from "./user-profile.js";
import { normaliserPrefs } from "./compte-pro.js";
import { paireBloquee } from "./blocages.js";
import { alerteAccepte } from "./radar-filtres.js";
import { accesRadar, dateOuverture } from "./radar-ouverture.js";
import { estPionnier } from "./pionniers.js";

// Diffusion d'un chantier publié (cahier des charges 3.2/4.3, maquette
// PRO-04 « nouveau chantier dans votre zone ») : seulement aux comptes
// Koji Pro, dans leur zone de travail et leurs métiers — la même règle que
// la liste du Radar (app/api/marketplace/offres). Avant le lot C (2 déc.),
// l'e-mail partait à tous les comptes de la table users, particuliers
// compris, sans filtre.
//
// Règles pures, testées dans tests/unit/radar-diffusion.test.js.

/** Zone de travail d'un profil Koji Pro, ou null. */
export function zoneDe(business = {}) {
  return Number.isFinite(Number(business.zoneLat)) && Number.isFinite(Number(business.zoneLon)) && business.zoneLat !== "" && business.zoneLat != null
    ? { lat: Number(business.zoneLat), lon: Number(business.zoneLon), radiusKm: Math.max(1, Number(business.zoneRadiusKm) || 20) }
    : null;
}

/** Le chantier est-il dans la zone et les métiers de l'entreprise ? Sans
 *  zone ou sans métiers renseignés, ce critère ne filtre pas. */
export function correspondZoneMetier(offer = {}, zone = null, professions = []) {
  if (professions.length > 0 && offer.metier) {
    const metier = String(offer.metier).toLowerCase();
    const ok = professions.some((p) => {
      const prof = String(p || "").toLowerCase();
      return prof && (metier.includes(prof) || prof.includes(metier));
    });
    if (!ok) return false;
  }
  if (zone && Number.isFinite(offer.lat) && Number.isFinite(offer.lon)) {
    if (distanceKm(zone.lat, zone.lon, offer.lat, offer.lon) > zone.radiusKm) return false;
  }
  return true;
}

/** Un compte de la table users est-il un compte Koji Pro ? */
export function estCompteKojiPro(row = {}) {
  if (row.is_pro !== true) return false;
  if (row.account_type === "particulier") return false;
  return buildWebUser({ id: row.id, email: row.email || "", profile: row }).accountType !== "particulier";
}

/**
 * Les entreprises à prévenir d'un nouveau chantier, d'après les lignes de
 * la table users : comptes Koji Pro, dans la zone et le métier, sans
 * blocage avec le client. { id, email, email: bool (réglage e-mail) }.
 */
export function entreprisesAPrevenir(rows = [], offre = {}, db = {}, { ouverture = dateOuverture(), maintenant = new Date().toISOString() } = {}) {
  const out = [];
  for (const row of rows || []) {
    if (!row?.id || !estCompteKojiPro(row)) continue;
    const w = buildWebUser({ id: row.id, email: row.email || "", profile: row });
    // Avant l'ouverture publique : seuls les pionniers sont prévenus.
    if (!accesRadar({ ouverture, maintenant, pionnier: estPionnier(db.pionniers || [], row.id), admin: w.isAdmin }).acces) continue;
    const professions = Array.isArray(w.professions) ? w.professions : [];
    if (!correspondZoneMetier(offre, zoneDe(w.business || {}), professions)) continue;
    if (offre.userId && paireBloquee(db, offre.userId, row.id)) continue;
    // « Me prévenir » du Radar (filtres enregistrés : distance, métiers).
    if (!alerteAccepte(offre, db.radarAlertes?.[row.id], zoneDe(w.business || {}))) continue;
    out.push({ id: row.id, email: String(row.email || "").trim(), parEmail: normaliserPrefs(db.comptePrefs?.[row.id]?.notifications).evenements.chantier_zone.email });
  }
  return out;
}
