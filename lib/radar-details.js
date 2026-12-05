import { normaliserDonnees, texteChamp } from "./radar-chat-engine";
import { fixText } from "./text";

// Ce que l'assistant a recueilli, tel que les entreprises le lisent sur la
// fiche du Radar (audit A1, lot D, 2 déc. 2026) : le résumé détaillé, les
// pièces, les dimensions, les infos pratiques, les fournitures, avec les
// corrections faites par le client au récapitulatif. Jamais l'identité ni
// l'adresse exacte du client avant la visite, jamais de prix Koji.

// Champs du récapitulatif, dans l'ordre d'affichage (web, app, fiche
// entreprise). `lignes` : champ sur plusieurs lignes.
export const CHAMPS_PROJET = [
  { cle: "intro", libelle: "Description", lignes: 4 },
  { cle: "cadragePrecisions", libelle: "Précisions sur les travaux", lignes: 3 },
  { cle: "travauxDetail", libelle: "Travaux", lignes: 3 },
  { cle: "travauxPrecisions", libelle: "Mesures et quantités", lignes: 2 },
  { cle: "cotes", libelle: "Dimensions" },
  { cle: "disposition", libelle: "Disposition" },
  { cle: "etat", libelle: "État actuel de la pièce", lignes: 2 },
  { cle: "etatGeneral", libelle: "État général", lignes: 2 },
  { cle: "equipements", libelle: "Équipements souhaités", lignes: 2 },
  { cle: "style", libelle: "Style / gamme" },
  { cle: "fournitures", libelle: "Fournitures" },
  { cle: "photoPropositions", libelle: "Travaux choisis d'après les photos", lignes: 2 },
  { cle: "etage", libelle: "Étage" },
  { cle: "ascenseur", libelle: "Ascenseur" },
  { cle: "acces", libelle: "Accès" },
  { cle: "stationnement", libelle: "Stationnement" },
  { cle: "logementOccupe", libelle: "Logement pendant les travaux" },
  { cle: "nettoyage", libelle: "Nettoyage de fin de chantier" }
];

const MASQUE = "[masqué]";
const TELEPHONE = /(?:\+33\s?|0033\s?|\b0)[1-9](?:[\s.-]?\d{2}){4}\b/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// Numéro + type de voie (« 12 bis rue … », « 3, avenue … ») jusqu'à la
// virgule ou la fin de phrase.
const VOIE = /\b\d{1,4}\s*(?:bis|ter)?\s*,?\s*(?:rue|avenue|av\.|bd|boulevard|chemin|allée|allee|impasse|place|route|quai|cours|square|résidence|residence|lotissement|villa|passage|sentier|voie)\b[^,.;\n]*/gi;

const echapper = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Retire téléphone, e-mail, numéro et rue, et le nom du client. */
export function masquerIdentite(texte, { nomClient = "" } = {}) {
  let t = String(texte || "").replace(EMAIL, MASQUE).replace(TELEPHONE, MASQUE).replace(VOIE, MASQUE);
  const mots = String(nomClient || "").split(/[\s@._-]+/).map((m) => m.trim()).filter((m) => m.length >= 3);
  for (const mot of mots) t = t.replace(new RegExp(`(?<![\\p{L}])${echapper(mot)}(?![\\p{L}])`, "giu"), MASQUE);
  return t;
}

/**
 * Bloc `details` stocké sur l'offre publiée, à partir des réponses relues
 * par le client (ou, à défaut, du brouillon). Borné et nettoyé.
 */
export function detailsPourEntreprises(reponses = {}, { nomClient = "" } = {}) {
  const d = normaliserDonnees(reponses && typeof reponses === "object" ? reponses : {});
  const net = (v, max = 1000) => fixText(masquerIdentite(texteChamp(v), { nomClient })).trim().slice(0, max);
  const champs = [];
  for (const { cle, libelle } of CHAMPS_PROJET) {
    if (cle === "intro") continue;
    const valeur = net(d[cle], cle === "travauxDetail" || cle === "cadragePrecisions" ? 3000 : 1000);
    if (valeur) champs.push({ cle, libelle, valeur });
  }
  const pieces = (d.rooms || []).map((r) => ({
    label: net(r.label, 120),
    summary: net(r.summary, 1000),
    metiers: (r.metiers || []).map((m) => net(m, 60)).filter(Boolean)
  })).filter((r) => r.label || r.summary);
  const complements = (d.complements || []).map((c) => ({ item: net(c.item, 200), precision: net(c.precision, 500) })).filter((c) => c.item);
  const resume = net(d.intro, 4000);
  if (!resume && !champs.length && !pieces.length && !complements.length) return null;
  return { resume, pieces, complements, champs };
}

/** Les mêmes détails relus à l'affichage (offres anciennes : null). */
export function detailsAffiches(offre = {}) {
  const d = offre.details;
  if (!d || typeof d !== "object") return null;
  return {
    resume: texteChamp(d.resume),
    pieces: Array.isArray(d.pieces) ? d.pieces.filter((p) => p && typeof p === "object").map((p) => ({ label: texteChamp(p.label), summary: texteChamp(p.summary), metiers: Array.isArray(p.metiers) ? p.metiers.map(texteChamp).filter(Boolean) : [] })) : [],
    complements: Array.isArray(d.complements) ? d.complements.filter((c) => c && typeof c === "object").map((c) => ({ item: texteChamp(c.item), precision: texteChamp(c.precision) })) : [],
    champs: Array.isArray(d.champs) ? d.champs.filter((c) => c && c.libelle && c.valeur).map((c) => ({ cle: texteChamp(c.cle), libelle: texteChamp(c.libelle), valeur: texteChamp(c.valeur) })) : []
  };
}
