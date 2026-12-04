// Filtres du Radar des chantiers (maquette PRO-04, audit du 1er déc.,
// messagerie ligne 35) : distance, métier, prix (à vos prix, d'après votre
// bibliothèque) ; « Me prévenir » enregistre la distance et les métiers
// pour l'alerte « Un nouveau chantier dans votre zone » (lib/radar-diffusion.js).
// Les chantiers complets quittent déjà la liste (sauf vos positions).
// Règles pures, sans module Node : utilisées aussi dans le navigateur.
// Testées dans tests/unit/lot-g2-messagerie.test.js.
import { distanceKm } from "./geo.js";

export const DISTANCES = [5, 10, 20, 50];

const nombre = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Métiers présents dans la liste, triés, sans doublon. */
export function metiersDesOffres(offres = []) {
  const vus = new Map();
  for (const o of offres) {
    const m = String(o?.metier || "").trim();
    if (m && !vus.has(m.toLowerCase())) vus.set(m.toLowerCase(), m);
  }
  return [...vus.values()].sort((a, b) => a.localeCompare(b, "fr"));
}

/** Filtres actifs (pour le compteur « Filtres · 2 »). */
export function nombreFiltres(f = {}) {
  return [nombre(f.distanceMax), String(f.metier || "").trim(), nombre(f.prixMin), nombre(f.prixMax)].filter(Boolean).length;
}

/**
 * Applique les filtres. Un chantier sans distance connue ou sans prix
 * calculé reste visible (on préfère montrer un chantier légitime).
 */
export function filtrerOffresRadar(offres = [], f = {}) {
  const dmax = nombre(f.distanceMax);
  const metier = String(f.metier || "").trim().toLowerCase();
  const pmin = nombre(f.prixMin);
  const pmax = nombre(f.prixMax);
  return (offres || []).filter((o) => {
    if (dmax && o.distanceKm != null && Number(o.distanceKm) > dmax) return false;
    if (metier && String(o.metier || "").trim().toLowerCase() !== metier) return false;
    const ttc = Number(o.prixRecommande?.ttc) || 0;
    if (ttc && pmin && ttc < pmin) return false;
    if (ttc && pmax && ttc > pmax) return false;
    return true;
  });
}

/** « Me prévenir » : ce qui est gardé (distance et métiers), ou null. */
export function normaliserAlerte(a = null) {
  if (!a || typeof a !== "object") return null;
  const distanceMax = nombre(a.distanceMax) ? Math.min(200, Math.round(nombre(a.distanceMax))) : 0;
  const metiers = (Array.isArray(a.metiers) ? a.metiers : a.metier ? [a.metier] : [])
    .map((m) => String(m || "").trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, 10);
  if (!distanceMax && !metiers.length) return null;
  return { distanceMax, metiers };
}

/**
 * Le nouveau chantier passe-t-il l'alerte de l'entreprise ? Sans alerte,
 * oui (seules la zone et les métiers du profil comptent).
 */
export function alerteAccepte(offre = {}, alerte = null, zone = null) {
  const a = normaliserAlerte(alerte);
  if (!a) return true;
  if (a.metiers.length && offre.metier) {
    const metier = String(offre.metier).toLowerCase();
    if (!a.metiers.some((m) => metier.includes(m.toLowerCase()) || m.toLowerCase().includes(metier))) return false;
  }
  if (a.distanceMax && zone && Number.isFinite(offre.lat) && Number.isFinite(offre.lon)) {
    if (distanceKm(zone.lat, zone.lon, offre.lat, offre.lon) > a.distanceMax) return false;
  }
  return true;
}
