import { lienConnexion } from "./liens-connexion";
import { lienConnexionAvecRetour } from "./retour-connexion";

export function readStoredUser() {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem("koji-user");
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function readStoredUserId() {
  return readStoredUser()?.id || null;
}

// The session itself now lives in an HttpOnly cookie (see
// lib/session-cookies.js), sent automatically by the browser on every
// same-origin request — no Authorization header needed here. "koji-user" in
// localStorage is display-only profile data (name/email/id/...), never a
// token, so a script running on the page has nothing live to steal from it.

// Access tokens expire after ~1h; ask the server to refresh the session from
// the refresh-token cookie. Returns true if the refresh succeeded.
async function refreshSession() {
  try {
    const response = await fetch("/api/auth/refresh", { method: "POST" });
    return response.ok;
  } catch {
    return false;
  }
}

function forceRelogin() {
  if (typeof window === "undefined") return;
  const user = readStoredUser();
  window.localStorage.removeItem("koji-user");
  fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  // « /login » seul renvoyait vers « / » (audit du 1er déc., n° 32).
  // Particulier : retour à la page en cours après la connexion (lot E).
  window.location.assign(user?.accountType === "particulier"
    ? lienConnexionAvecRetour(window.location.pathname + window.location.search)
    : lienConnexion(user?.accountType));
}

// Connexion, inscription, code, mot de passe oublié… : un 401 y veut dire
// « identifiants refusés », jamais « session expirée ». Avant, un mauvais mot
// de passe avec un ancien koji-user en mémoire déclenchait forceRelogin : la
// personne se retrouvait sur « / » sans message (audit n° 33).
// /api/auth/profile et /api/auth/change-password ne sont pas concernées :
// ce sont des routes Pro sous session, qui gardent le rafraîchissement.
const ROUTES_CONNEXION = /^\/api\/auth\/(login|signup|particulier-login|particulier-signup|particulier-code|forgot-password|set-password|resend-activation|activate|client-portal-login|signature-login|google\/[a-z-]+)(?=[/?]|$)/;

export function estRouteConnexion(path) {
  return ROUTES_CONNEXION.test(String(path || ""));
}

// Que faire d'une réponse refusée, selon le compte gardé dans le navigateur.
// - "rien" : pas de compte, ou pas une session expirée ;
// - "verifier-particulier" : un particulier (Koji) ; la session Pro ne le
//   concerne pas, on vérifie la sienne avant de toucher à quoi que ce soit
//   (audit n° 32 : un appel Pro refusé effaçait sa session) ;
// - "rafraichir" : session entreprise, rafraîchie par /api/auth/refresh.
export function suiteRefus(user, status, data) {
  if (!user?.id || !looksLikeExpiredToken(status, data)) return "rien";
  return user.accountType === "particulier" ? "verifier-particulier" : "rafraichir";
}

// La session du particulier (koji_portal_session) est-elle encore bonne ?
// Hors ligne ou erreur serveur : on la garde.
async function sessionParticulierValide() {
  try {
    const response = await fetch("/api/client/profile", { cache: "no-store" });
    return response.status !== 401;
  } catch {
    return true;
  }
}

// Supabase surfaces an expired token as a query error (e.g. "JWT expired",
// often via routes that just forward error.message with a 500/400), not
// necessarily as an HTTP 401 — so status alone isn't a reliable signal.
function looksLikeExpiredToken(status, data) {
  if (status === 401) return true;
  const message = String(data?.error || data?.message || "").toLowerCase();
  return message.includes("jwt expired") || message.includes("invalid jwt") || message.includes("pgrst301");
}

// Retries a request once after refreshing the session when the Supabase token
// has expired. This module (apiGet/apiSend) is only used by the company/pro
// side — the particulier and worker portals talk to their own routes with
// plain fetch (see app/client/** and app/worker/page.jsx) — so any logged-in
// session found here is an entreprise one, refreshable via /api/auth/refresh.
export async function fetchWithAuthRetry(makeRequest) {
  let response = await makeRequest();
  const user = readStoredUser();
  if (!response.ok && user?.id) {
    let data = null;
    try { data = await response.clone().json(); } catch { /* non-JSON body */ }
    const suite = suiteRefus(user, response.status, data);
    if (suite === "verifier-particulier") {
      if (!(await sessionParticulierValide())) forceRelogin();
    } else if (suite === "rafraichir") {
      const refreshed = await refreshSession();
      if (refreshed) {
        response = await makeRequest();
      } else {
        forceRelogin();
      }
    }
  }
  return response;
}

function withUserQuery(path) {
  const userId = readStoredUserId();
  if (!userId) return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}userId=${encodeURIComponent(userId)}`;
}

function withUserPayload(payload = {}) {
  const userId = readStoredUserId();
  if (!userId || payload.userId) return payload;
  return { ...payload, userId };
}

export async function apiGet(path) {
  const response = await fetchWithAuthRetry(() =>
    fetch(withUserQuery(path), { cache: "no-store" })
  );
  if (!response.ok) throw new Error(`Erreur API ${response.status}`);
  return response.json();
}

export async function apiSend(path, payload, method = "POST") {
  const envoyer = () =>
    fetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(withUserPayload(payload))
    });
  // Routes de connexion : la réponse telle quelle, avec son message d'erreur.
  const response = estRouteConnexion(path) ? await envoyer() : await fetchWithAuthRetry(envoyer);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || `Erreur API ${response.status}`);
    error.upgradeRequired = Boolean(data.upgradeRequired);
    // Radar (PRO-04) : « solde » et jetons manquants.
    if (data.code) error.code = data.code;
    if (data.manque != null) error.manque = data.manque;
    // Limite de Start (note v3, lot 2) : l'écran de blocage s'ouvre partout,
    // quel que soit l'écran qui a fait l'appel (components/Shell.jsx).
    if (data.blocage && typeof window !== "undefined") {
      error.blocage = data.blocage;
      window.dispatchEvent(new CustomEvent("koji:blocage", { detail: data.blocage }));
    }
    throw error;
  }
  return data;
}
