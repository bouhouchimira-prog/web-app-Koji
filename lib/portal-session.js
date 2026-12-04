import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readSessionCookie } from "./session-cookies";

// The particulier client portal has no Supabase Auth account of its own (see
// app/api/auth/client-portal-login), so unlike the pro/company side there was
// no token at all to verify — routes just trusted a userId or email the
// browser sent. This issues a signed, expiring token at login (HMAC'd with
// the service role key, already a private secret set everywhere the app
// runs) so those routes can verify who's actually asking instead of trusting
// whatever id the request claims.
//
// Révocation (audit du 1er déc. 2026, n° 29, lot E) : le jeton était sans
// état, valable 30 jours, et rien ne pouvait l'annuler. Il porte maintenant
// la version de session du compte (`sessionVersion`, champ du compte dans
// lib/particulier-users.js) et un identifiant de session :
// - déconnexion : cet identifiant est ajouté à `sessionsRevoquees` ;
// - changement ou réinitialisation du mot de passe, « partout », suspension :
//   la version du compte augmente, tous les jetons plus anciens tombent.
// Les jetons d'avant le lot E (3 morceaux) valent la version 0 : ils restent
// valables jusqu'à la première révocation du compte (pas de déconnexion de
// masse à la mise en ligne).
// Un secret dérivé, propre aux sessions du portail, signe les nouveaux
// jetons : un jeton d'un autre type (signature, ouvrier) ne passe plus pour
// une session de portail.
// Lus à chaque appel (pas au chargement du module) : la clé de service peut
// être posée après l'import (tests, scripts).
const secret = () => process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const secretPortail = () => createHmac("sha256", secret()).update("koji-portal-session-v2").digest();
export const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days, matches signature-access link lifetime
const MAX_SESSIONS_REVOQUEES = 50;

function signLegacy(payload) {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

function signV2(payload) {
  return createHmac("sha256", secretPortail()).update(payload).digest("base64url");
}

function egal(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Version de session d'un compte particulier (0 tant qu'aucune révocation). */
export function versionSessionPortail(user) {
  const v = Number(user?.sessionVersion);
  return Number.isInteger(v) && v > 0 ? v : 0;
}

// issuePortalToken(userId) ; issuePortalToken(userId, ttlMs) (ancienne
// forme) ; issuePortalToken(userId, { version, ttlMs }).
export function issuePortalToken(userId, options = {}) {
  if (!secret() || !userId || String(userId).includes(".")) return "";
  const opts = typeof options === "number" ? { ttlMs: options } : options || {};
  const ttlMs = Number.isFinite(opts.ttlMs) ? opts.ttlMs : DEFAULT_TTL_MS;
  const version = Number.isInteger(opts.version) && opts.version > 0 ? opts.version : 0;
  const sid = randomBytes(9).toString("base64url");
  const expiresAt = Date.now() + ttlMs;
  const payload = `${userId}.${expiresAt}.${version}.${sid}`;
  return Buffer.from(`${payload}.${signV2(payload)}`).toString("base64url");
}

/** Jeton de session pour ce compte, à la version courante du compte. */
export function jetonPortailPour(user, ttlMs) {
  return issuePortalToken(user?.id, { version: versionSessionPortail(user), ttlMs });
}

/**
 * Lit un jeton (signature et échéance seulement, sans le compte) :
 * { userId, expiresAt, version, sid } ou null.
 */
export function lirePortalToken(token, maintenant = Date.now()) {
  if (!secret() || !token) return null;
  try {
    const decoded = Buffer.from(String(token), "base64url").toString("utf8");
    const parts = decoded.split(".");
    let lu = null;
    if (parts.length === 3) {
      const [userId, expiresAtRaw, signature] = parts;
      if (!egal(signature, signLegacy(`${userId}.${expiresAtRaw}`))) return null;
      lu = { userId, expiresAt: Number(expiresAtRaw), version: 0, sid: "" };
    } else if (parts.length === 5) {
      const [userId, expiresAtRaw, versionRaw, sid, signature] = parts;
      if (!egal(signature, signV2(`${userId}.${expiresAtRaw}.${versionRaw}.${sid}`))) return null;
      const version = Number(versionRaw);
      if (!Number.isInteger(version) || version < 0) return null;
      lu = { userId, expiresAt: Number(expiresAtRaw), version, sid };
    } else {
      return null;
    }
    if (!lu.userId || !Number.isFinite(lu.expiresAt) || maintenant > lu.expiresAt) return null;
    return lu;
  } catch {
    return null;
  }
}

// Signature et échéance seulement : ne dit pas si la session a été révoquée.
// Les routes passent par getVerifiedPortalUserId (asynchrone, ci-dessous).
export function verifyPortalToken(token) {
  return lirePortalToken(token)?.userId || "";
}

/**
 * Règle pure : cette session (jeton lu) est-elle encore valable pour ce
 * compte ? Compte inconnu : la route répond elle-même « introuvable ».
 */
export function sessionPortailValide(lu, user) {
  if (!lu) return false;
  if (!user) return true;
  if (user.suspendu) return false;
  // >= : une instance du serveur qui a lu le compte un peu avant une
  // révocation accepte le jeton neuf émis juste après.
  if (lu.version < versionSessionPortail(user)) return false;
  if (lu.sid && Array.isArray(user.sessionsRevoquees) && user.sessionsRevoquees.some((s) => s?.sid === lu.sid)) return false;
  return true;
}

/** Ferme toutes les sessions du compte (mot de passe changé, suspension, « partout »). */
export function revoquerSessionsPortail(user) {
  if (!user) return user;
  user.sessionVersion = versionSessionPortail(user) + 1;
  // Les identifiants gardés ne servent plus : la version suffit.
  delete user.sessionsRevoquees;
  return user;
}

/**
 * Ferme une seule session (déconnexion de cet appareil). Un ancien jeton
 * sans identifiant ne peut être visé seul : toutes les sessions tombent.
 */
export function revoquerSessionPortail(user, lu, maintenant = Date.now()) {
  if (!user || !lu) return user;
  if (!lu.sid) return revoquerSessionsPortail(user);
  const gardees = (Array.isArray(user.sessionsRevoquees) ? user.sessionsRevoquees : [])
    .filter((s) => s && s.sid && Number(s.exp) > maintenant && s.sid !== lu.sid);
  gardees.push({ sid: lu.sid, exp: lu.expiresAt });
  user.sessionsRevoquees = gardees.slice(-MAX_SESSIONS_REVOQUEES);
  return user;
}

// Cookie first (see lib/session-cookies.js), then the Authorization header
// (the Koji app). Les replis par le corps et par l'URL (?portalToken=) sont
// retirés (lot E) : un jeton dans une URL finit dans les journaux.
export function getPortalToken(request) {
  const cookie = readSessionCookie(request, "portal");
  if (cookie) return cookie;
  const header = request.headers.get("authorization") || "";
  if (header.toLowerCase().startsWith("bearer ")) {
    const token = header.slice(7).trim();
    if (token) return token;
  }
  return "";
}

// Comptes lus pour le contrôle de révocation : gardés 10 secondes par
// instance du serveur (une révocation faite sur une autre instance s'y
// applique au plus tard 10 s après). Le stockage des comptes est lu à
// la demande, pour garder ce module léger et testable.
const CACHE_MS = 10_000;
let cacheComptes = null;

async function lireComptesParDefaut() {
  if (cacheComptes && Date.now() - cacheComptes.le < CACHE_MS) return cacheComptes.users;
  const { readUsersSafe } = await import("./particulier-users.js");
  let { users, available } = await readUsersSafe();
  if (!available) {
    // Table des comptes absente : les comptes vivent dans le bloc partagé.
    const { readDb } = await import("./db.js");
    users = (await readDb()).users || [];
  }
  cacheComptes = { le: Date.now(), users };
  return users;
}

/** À appeler après une révocation faite sur cette instance. */
export function oublierComptesSession() {
  cacheComptes = null;
}

/**
 * Identifiant du particulier connecté, ou "" : jeton signé, pas expiré, et
 * pas révoqué (version du compte, déconnexion, suspension).
 * `lireComptes` : pour les tests.
 */
export async function getVerifiedPortalUserId(request, _body = null, { lireComptes = lireComptesParDefaut } = {}) {
  const lu = lirePortalToken(getPortalToken(request));
  if (!lu) return "";
  let users;
  try {
    users = await lireComptes();
  } catch {
    // Stockage illisible : la route échouera de toute façon en le lisant.
    return lu.userId;
  }
  const user = (users || []).find((u) => u && u.id === lu.userId);
  return sessionPortailValide(lu, user) ? lu.userId : "";
}

// Session prolongée à l'usage (audit du 1er déc., n° 30) : au plus une fois
// par jour, un jeton neuf de 30 jours remplace celui du navigateur, et
// l'ancien est révoqué (il ne peut plus servir s'il a fui).
export const PROLONGATION_APRES_MS = 24 * 60 * 60 * 1000;

/** Ce jeton lu a-t-il plus d'un jour (et faut-il le remplacer) ? */
export function sessionAProlonger(lu, maintenant = Date.now()) {
  if (!lu || !Number.isFinite(lu.expiresAt)) return false;
  return lu.expiresAt - Number(maintenant) < DEFAULT_TTL_MS - PROLONGATION_APRES_MS;
}

/** Session lue dans la requête (déconnexion) : { userId, sid, … } ou null. */
export function sessionPortailDeLaRequete(request) {
  return lirePortalToken(getPortalToken(request));
}
