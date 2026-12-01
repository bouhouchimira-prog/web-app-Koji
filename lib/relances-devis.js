import { aRelancer, messageRelance } from "./devis-liste.js";

// Relance automatique des devis envoyés sans réponse (maquette PRO-03.3,
// audit du 1er déc. 2026 n° 12 ; lot B) : à J+7 après l'envoi ou la
// dernière relance, par e-mail, avec le lien de signature. Désactivée tant
// que l'entreprise ne l'a pas activée ; deux relances automatiques au plus
// par version envoyée. Règles pures, testées dans tests/unit.

export const RELANCES_AUTO_MAX = 2;

export const reglageRelancesDevis = (db, userId) => Boolean(db.relancesDevisAuto?.[userId]?.actif);

export function changerReglageRelancesDevis(db, userId, actif) {
  db.relancesDevisAuto = db.relancesDevisAuto || {};
  db.relancesDevisAuto[userId] = { actif: Boolean(actif), majLe: new Date().toISOString() };
  return db.relancesDevisAuto[userId];
}

/** Le devis (mapQuote) doit-il être relancé automatiquement aujourd'hui ? */
export function relanceAutoDue(q = {}, aujourdhui) {
  if (!aRelancer(q, aujourdhui)) return false;
  if (!q.clientEmail || !q.signatureToken || !q.signatureAccessIdentifier) return false;
  const auto = (q.relances || []).filter((r) => r?.auto && String(r.le || "") >= String(q.sentAt || "")).length;
  return auto < RELANCES_AUTO_MAX;
}

/** E-mail de relance : le message de la relance manuelle, le lien et l'identifiant. */
export function messageRelanceAuto(q = {}, { entreprise = "", lien = "" } = {}) {
  return {
    subject: `Votre devis ${q.quoteNumber || ""}`.trim(),
    message: [
      messageRelance(q, { entreprise }),
      "",
      `Consulter et signer le devis : ${lien}`,
      `Identifiant : ${q.signatureAccessIdentifier} (mot de passe reçu avec le premier envoi ; sinon, « Recevoir un nouveau lien » sur la page).`
    ].join("\n")
  };
}
