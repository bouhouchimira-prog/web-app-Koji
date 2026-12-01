// « Recevoir un nouveau lien » (maquette CLI-07, lien non valide) : le
// particulier donne l'e-mail qu'il a donné à l'entreprise ; si un devis
// l'attend encore, de nouveaux accès de signature partent à CETTE adresse.
// La page répond toujours la même chose, qu'un devis existe ou non.
//
// Règles pures (aucun envoi ici) :
// - seulement un devis envoyé, pas encore signé ni écarté, encore valable
//   (validité du devis, 30 jours par défaut, comme le lien) ;
// - seulement à l'e-mail inscrit sur le devis ;
// - au plus un nouvel envoi par devis toutes les 10 minutes, 3 devis par
//   demande ;
// - le nouvel accès ne dure pas plus longtemps que la validité du devis.

import { estASigner } from "./projets-client.js";
import { finValidite } from "./devis-liste.js";

export const ACCES_JOURS = 30;
export const ECART_RENVOI_MS = 10 * 60 * 1000;
export const DEVIS_PAR_DEMANDE = 3;

const jourParis = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date(iso));

/** Adresse e-mail normalisée, ou "" si elle n'a pas la forme d'une adresse. */
export function emailNormalise(valeur) {
  const e = String(valeur || "").trim().toLowerCase();
  return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : "";
}

/**
 * Le devis peut-il recevoir un nouveau lien maintenant ?
 * `q.ancienEnvoiApp` : devis envoyé depuis l'app Koji Pro avant le lot A1
 * (1er déc. 2026), sans jeton de signature ; le nouvel accès le crée.
 */
export function devisRenvoyable(q = {}, email, maintenant = new Date().toISOString()) {
  if (!email || emailNormalise(q.clientEmail) !== email) return false;
  if ((!q.signatureToken && q.ancienEnvoiApp !== true) || q.archived || q.deletedAt) return false;
  if (enDelaiDeRetractation(q, maintenant)) {
    // Signé, délai en cours (lot B) : un nouveau lien pour pouvoir se rétracter.
  } else {
    if (!estASigner(q)) return false;
    const fin = finValidite(q);
    if (fin && fin < jourParis(maintenant)) return false;
  }
  const dernier = Date.parse(q.nouveauLienEnvoyeLe || "");
  if (Number.isFinite(dernier) && Date.parse(maintenant) - dernier < ECART_RENVOI_MS) return false;
  return true;
}

/** Les devis à qui renvoyer un lien, du plus récent au plus ancien. */
export function devisPourNouveauLien(devis = [], email, maintenant = new Date().toISOString()) {
  return devis
    .filter((q) => devisRenvoyable(q, email, maintenant))
    .sort((a, b) => String(b.sentAt || "").localeCompare(String(a.sentAt || "")))
    .slice(0, DEVIS_PAR_DEMANDE);
}

/** Devis signé (pas rétracté) dont le délai de rétractation n'est pas fini. */
export function enDelaiDeRetractation(q = {}, maintenant = new Date().toISOString()) {
  if (q.retracteLe || q.signatureStatus !== "Signe" || !q.retractationJusquau) return false;
  if (["Annule", "Annulee", "Refuse", "Archive"].includes(q.status)) return false;
  return String(q.retractationJusquau).slice(0, 10) >= jourParis(maintenant);
}

/**
 * Fin du nouvel accès (lot B, audit n° 39 et 45) : la fin de validité du
 * devis (sans plafond de 30 jours : un devis valable 60 jours se signe 60
 * jours) ; pour un devis signé, la fin du délai de rétractation. 30 jours si
 * rien n'est connu.
 */
export function finNouvelAcces(q = {}, maintenant = new Date().toISOString()) {
  if (enDelaiDeRetractation(q, maintenant)) return `${String(q.retractationJusquau).slice(0, 10)}T23:59:59.000Z`;
  const fin = finValidite(q);
  if (fin) return `${fin}T23:59:59.000Z`;
  return new Date(Date.parse(maintenant) + ACCES_JOURS * 86400000).toISOString();
}

export const MESSAGE_NOUVEAU_LIEN =
  "Si un devis vous attend à cette adresse, un nouveau lien vient de partir par e-mail. Pensez à regarder les indésirables.";
