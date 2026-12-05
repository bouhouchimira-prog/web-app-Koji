import { avenantExpire } from "./avenant-signature.js";
import { numeroCourt } from "./avenant-koji.js";

// Avenants dans Koji Client, site et app Koji (audit 5, n° 57 ; maquette
// PRO-05). Le client voit les avenants envoyés pour un devis qui lui
// appartient : à signer, signé, refusé ou expiré, avec le PDF. « Signer »
// ouvre la page de signature existante (/signature/avenant/<jeton>,
// app/api/avenants/signature/[token]) : même écran, mêmes preuves, même
// exemplaire (lib/avenant-signature.js). Le jeton est celui du lien déjà
// envoyé par e-mail à ce client.
// Règles pures, testées dans tests/unit/avenants-client.test.js.

const euro = (n) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(Number(n) || 0).replace(/[  ]/g, " ");
const ecart = (n) => `${Number(n) < 0 ? "−" : "+"} ${euro(Math.abs(Number(n) || 0))}`;
const jour = (iso) => {
  const d = new Date(`${String(iso || "").slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d) : "";
};

const VISIBLES = new Set(["Envoye", "Signe", "Refuse"]);

/** État vu par le client : a_signer | signe | refuse | expire. */
export function etatAvenantClient(a = {}, now = new Date().toISOString()) {
  if (a.status === "Signe") return "signe";
  if (a.status === "Refuse") return "refuse";
  if (avenantExpire(a, now)) return "expire";
  return "a_signer";
}

/** Une ligne de la liste « Avenants » de Koji Client. */
export function avenantPourClient(a = {}, { quoteId = "", now = new Date().toISOString() } = {}) {
  const etat = etatAvenantClient(a, now);
  const numero = numeroCourt(a.numero) || "";
  const montant = `${ecart(a.totalHtDelta)} HT`;
  const detail = {
    a_signer: `${montant} · à signer${a.signatureExpiresAt ? ` avant le ${jour(a.signatureExpiresAt)}` : ""}`,
    signe: `${montant} · signé${a.signedAt ? ` le ${jour(a.signedAt)}` : ""}${a.signerName ? ` par ${a.signerName}` : ""}`,
    refuse: `${montant} · refusé`,
    expire: `${montant} · lien expiré, demandez à l'entreprise de vous le renvoyer`
  }[etat];
  const jeton = String(a.signatureToken || "");
  return {
    id: String(a.id || ""),
    numero,
    titre: `Avenant ${numero}`.trim(),
    etat,
    detail,
    motif: String(a.motif || a.message || "").trim().slice(0, 200),
    // La page de signature montre aussi un avenant signé (lecture).
    lienSignature: jeton && (etat === "a_signer" || etat === "signe") ? `/signature/avenant/${encodeURIComponent(jeton)}` : "",
    pdf: `/api/client/chantier/${encodeURIComponent(quoteId || a.quoteId || "")}/avenants/${encodeURIComponent(String(a.id || ""))}/pdf`,
    envoyeLe: a.sentAt || ""
  };
}

/** Avenants envoyés d'un devis (les brouillons et les archivés restent chez l'entreprise). */
export function avenantsDuDevisPourClient(avenants = [], quote = {}, { now = new Date().toISOString() } = {}) {
  return (Array.isArray(avenants) ? avenants : [])
    .filter((a) => a && a.quoteId === quote.id && (!quote.userId || a.userId === quote.userId) && VISIBLES.has(a.status))
    .sort((x, y) => String(x.sentAt || x.createdAt || "").localeCompare(String(y.sentAt || y.createdAt || "")))
    .map((a) => avenantPourClient(a, { quoteId: quote.id, now }));
}

/** L'avenant demandé, s'il est visible par le client de ce devis. */
export function avenantDuClient(avenants = [], quote = {}, avenantId = "") {
  const id = String(avenantId || "");
  return (Array.isArray(avenants) ? avenants : []).find((a) => a && a.id === id && a.quoteId === quote.id && (!quote.userId || a.userId === quote.userId) && VISIBLES.has(a.status)) || null;
}
