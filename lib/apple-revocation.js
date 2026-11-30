import { createPrivateKey, sign } from "node:crypto";

// Révocation de « Se connecter avec Apple » à la suppression d'un compte
// (exigence d'Apple liée à la règle 5.1.1(v), revue du 30 nov. 2026).
// L'app envoie, avec sa demande de suppression, un code d'autorisation Apple
// tout juste obtenu (la fenêtre Apple s'affiche une dernière fois) ; le
// serveur l'échange contre un jeton auprès d'Apple, puis révoque ce jeton.
// Rien n'est stocké. Configuration (Vercel) : APPLE_TEAM_ID,
// APPLE_SIGNIN_KEY_ID et APPLE_SIGNIN_PRIVATE_KEY (clé .p8 « Sign in with
// Apple » du compte développeur, contenu PEM, retours à la ligne permis en \n).

export const IDENTIFIANTS_APPS = ["com.koji.client", "com.koji.pro"];
const APPLE = "https://appleid.apple.com";
const b64url = (buf) => Buffer.from(buf).toString("base64url");

export function configurationApple(env = process.env) {
  const cle = String(env.APPLE_SIGNIN_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
  if (!env.APPLE_TEAM_ID || !env.APPLE_SIGNIN_KEY_ID || !cle) return null;
  return { teamId: env.APPLE_TEAM_ID, keyId: env.APPLE_SIGNIN_KEY_ID, cle };
}

/** client_secret attendu par Apple : un JWT ES256 signé avec la clé .p8. */
export function secretClientApple({ teamId, keyId, cle }, clientId, maintenantS = Math.floor(Date.now() / 1000)) {
  const entete = b64url(JSON.stringify({ alg: "ES256", kid: keyId }));
  const corps = b64url(JSON.stringify({ iss: teamId, iat: maintenantS, exp: maintenantS + 300, aud: APPLE, sub: clientId }));
  const signature = sign("sha256", Buffer.from(`${entete}.${corps}`), { key: createPrivateKey(cle), dsaEncoding: "ieee-p1363" });
  return `${entete}.${corps}.${b64url(signature)}`;
}

/**
 * Échange le code contre un jeton, puis le révoque. Renvoie
 * { statut: "revoque" | "non_configure" | "refuse" | "echec", detail? }.
 * Ne lève jamais : la demande de suppression reste enregistrée quoi qu'il arrive.
 */
export async function revoquerApple({ code, clientId }, { env = process.env, fetchImpl = fetch } = {}) {
  if (!code || !IDENTIFIANTS_APPS.includes(clientId)) return { statut: "refuse", detail: "code ou app inconnue" };
  const conf = configurationApple(env);
  if (!conf) return { statut: "non_configure", detail: "clé Sign in with Apple absente du serveur" };
  try {
    const secret = secretClientApple(conf, clientId);
    const formulaire = (champs) => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(champs).toString() });
    const jeton = await fetchImpl(`${APPLE}/auth/token`, formulaire({ client_id: clientId, client_secret: secret, code, grant_type: "authorization_code" }));
    const donnees = await jeton.json().catch(() => ({}));
    const aRevoquer = donnees.refresh_token || donnees.access_token;
    if (!jeton.ok || !aRevoquer) return { statut: "echec", detail: `jeton : ${donnees.error || jeton.status}` };
    const revoque = await fetchImpl(`${APPLE}/auth/revoke`, formulaire({
      client_id: clientId,
      client_secret: secret,
      token: aRevoquer,
      token_type_hint: donnees.refresh_token ? "refresh_token" : "access_token"
    }));
    return revoque.ok ? { statut: "revoque" } : { statut: "echec", detail: `révocation : ${revoque.status}` };
  } catch (error) {
    return { statut: "echec", detail: String(error?.message || error).slice(0, 200) };
  }
}
