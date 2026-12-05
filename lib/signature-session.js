import { createHmac, timingSafeEqual } from "node:crypto";
import { readSessionCookie } from "./session-cookies";

// Short-lived, quote-bound session issued only after the signature identifier
// and password have been verified by /api/auth/signature-login. The public
// signatureToken in the URL locates the quote; it is not an authorization by
// itself anymore.
// Lu à chaque appel (pas au chargement du module) : la clé peut être posée
// après l'import (tests, démarrage).
const secret = () => process.env.SUPABASE_SERVICE_ROLE_KEY || "";
// Session courte (audit n° 63) : 2 h au plus, jamais au-delà de l'accès.
export const DEFAULT_TTL_MS = 2 * 60 * 60 * 1000;

function sign(payload) {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function issueSignatureToken(signatureToken, ttlMs = DEFAULT_TTL_MS) {
  if (!secret() || !signatureToken || !Number.isFinite(Number(ttlMs)) || Number(ttlMs) <= 0) return "";
  const expiresAt = Date.now() + Number(ttlMs);
  const payload = `${signatureToken}.${expiresAt}`;
  return Buffer.from(`${payload}.${sign(payload)}`).toString("base64url");
}

export function verifySignatureToken(token, expectedSignatureToken) {
  if (!secret() || !token || !expectedSignatureToken) return "";
  try {
    const decoded = Buffer.from(String(token), "base64url").toString("utf8");
    const parts = decoded.split(".");
    if (parts.length !== 3) return "";
    const [signatureToken, expiresAtRaw, signature] = parts;
    if (signatureToken !== expectedSignatureToken) return "";
    const expected = sign(`${signatureToken}.${expiresAtRaw}`);
    const signatureBuf = Buffer.from(signature);
    const expectedBuf = Buffer.from(expected);
    if (signatureBuf.length !== expectedBuf.length || !timingSafeEqual(signatureBuf, expectedBuf)) return "";
    if (!Number.isFinite(Number(expiresAtRaw)) || Date.now() > Number(expiresAtRaw)) return "";
    return signatureToken;
  } catch {
    return "";
  }
}

export function getVerifiedSignatureToken(request, expectedSignatureToken) {
  return verifySignatureToken(readSessionCookie(request, "signature"), expectedSignatureToken);
}

const jourParis = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date(ms));

/**
 * Devis signé, pas encore rétracté, dont le délai de rétractation court
 * encore (lot B, audit n° 39) : le particulier garde l'accès par le lien pour
 * se rétracter, même après la fin de l'accès de signature.
 */
export function ouvertPourRetractation(quote, now = Date.now()) {
  if (!quote || quote.retracteLe || quote.signatureStatus !== "Signe" || !quote.retractationJusquau) return false;
  if (["Annule", "Annulee", "Refuse", "Archive"].includes(quote.status)) return false;
  return String(quote.retractationJusquau).slice(0, 10) >= jourParis(Number(now) || Date.parse(now));
}

/**
 * Devis envoyé, pas signé, dont la validité est dépassée (lot B, audit
 * n° 45) : il ne se signe plus, ni par le lien ni dans Koji Client.
 * `finValidite` : le dernier jour de validité (lib/devis-liste.js).
 */
export function validiteDepassee(quote, finValidite, now = Date.now()) {
  if (!quote || quote.signatureStatus === "Signe" || !finValidite) return false;
  return finValidite < jourParis(Number(now) || Date.parse(now));
}

export const MESSAGE_VALIDITE_DEPASSEE = "La validité de ce devis est dépassée : il ne peut plus être signé. Demandez une nouvelle version à l'entreprise.";

export function signatureAccessExpired(quote, now = Date.now()) {
  if (ouvertPourRetractation(quote, now)) return false;
  const access = quote?.signatureClientAccess || {};
  if (access.status && access.status !== "active") return true;
  const expiresAt = new Date(access.expiresAt || "").getTime();
  return Number.isFinite(expiresAt) && expiresAt <= (Number(now) || Date.parse(now));
}

// Accès par le lien prolongé jusqu'à la fin du délai de rétractation (lot B,
// audit n° 39) : le particulier peut revenir se rétracter.
export function accesProlonge(acces, retractationJusquau) {
  if (!acces || typeof acces !== "object" || !retractationJusquau) return acces || null;
  const fin = `${String(retractationJusquau).slice(0, 10)}T23:59:59.000Z`;
  const actuel = Date.parse(acces.expiresAt || "");
  return Number.isFinite(actuel) && actuel >= Date.parse(fin) ? acces : { ...acces, expiresAt: fin, prolongePourRetractation: true };
}
