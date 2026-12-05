import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { hashPassword } from "./password-hash.js";
import { randomChars, makeTemporaryPassword } from "./secure-random.js";
import { finValidite } from "./devis-liste.js";

// Accès de signature d'un devis (maquette CLI-07), le même quel que soit le
// côté qui envoie : le site (PATCH /api/quotes action "send") ou l'app Koji
// Pro (POST /api/quotes/envoi-app). Lot A1 du 1er déc. 2026 : avant, l'app
// fabriquait un lien mort (koji-signature.vercel.app/auth/login) et gardait
// le mot de passe en clair dans quotes.access_password.
//
// Le modèle unique :
// - identifiant « Koji-XXXXXX », gardé d'un envoi à l'autre ;
// - mot de passe provisoire « Koji-XXXX-XXXX », nouveau à chaque envoi,
//   dont seule l'empreinte scrypt est enregistrée (web_extras) ;
// - jeton de signature (web_extras.signatureToken), gardé d'un envoi à
//   l'autre ;
// - lien = PUBLIC_SIGNATURE_BASE_URL (sinon l'origine de la requête)
//   + /signature/login?signatureToken=…&identifier=… ;
// - accès valable 30 jours.
// Le mot de passe en clair ne vit que le temps de l'envoi : il part dans
// l'e-mail et dans la réponse de l'API, jamais en base, ni dans les
// brouillons d'envoi (mailOutbox / smsOutbox), ni dans les notifications.

export const ACCES_SIGNATURE_JOURS = 30;
const JOUR_MS = 24 * 60 * 60 * 1000;

/**
 * Fin de l'accès de signature (lot B, audit n° 45) : la fin de validité du
 * devis (« un lien vaut 30 jours, comme le devis » : la validité choisie,
 * 15 à 90 jours), comptée depuis l'envoi. Sans validité connue : 30 jours.
 */
export function finAccesSignature({ now = new Date().toISOString(), validityDays } = {}) {
  const jours = Number(validityDays);
  if (!Number.isFinite(jours) || jours <= 0) return new Date(Date.parse(now) + ACCES_SIGNATURE_JOURS * JOUR_MS).toISOString();
  const fin = finValidite({ sentAt: now, validityDays: jours });
  return `${fin}T23:59:59.000Z`;
}
const ALPHABET_IDENTIFIANT = "ABCDEFGHIJKLMNPQRSTUVWXYZ0123456789";

export function makeSignatureIdentifier() {
  return `Koji-${randomChars(6, ALPHABET_IDENTIFIANT)}`;
}

export function jetonSignature() {
  return `sig-${Date.now()}-${randomBytes(12).toString("hex")}`;
}

export function origineDeRequete(request) {
  try {
    return new URL(request?.url || "").origin;
  } catch {
    return "";
  }
}

/** Lien de connexion (page /signature/login) et lien direct de la page du devis. */
export function liensSignature({ origin = "", signatureToken, identifier = "", env = process.env }) {
  // Lot B (audit n° 4) : jamais l'ancien domaine (kojibuild.com) ni une
  // origine inconnue ; getkoji.io par défaut, sauf en local ou sur un aperçu.
  const origineSure = /^https:\/\/([a-z0-9-]+\.)*getkoji\.io$|^http:\/\/localhost(:\d+)?$|^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(String(origin || "")) ? origin : "https://getkoji.io";
  const base = String(env.PUBLIC_SIGNATURE_BASE_URL || origineSure).replace(/\/$/, "");
  const chemin = env.PUBLIC_SIGNATURE_LOGIN_PATH || "/signature/login";
  const url = new URL(`${base}${chemin.startsWith("/") ? chemin : `/${chemin}`}`);
  url.searchParams.set("signatureToken", signatureToken);
  if (identifier) url.searchParams.set("identifier", identifier);
  return { signatureUrl: url.toString(), localSignatureUrl: `${origin}/signature/${signatureToken}` };
}

/**
 * Crée (ou renouvelle) l'accès de signature d'un devis.
 * `quote` : le devis lu (mapQuote) ou ses web_extras — seuls
 * `signatureToken` et `signatureAccessIdentifier` sont lus, et repris s'ils
 * existent. Renvoie :
 * - `champs` : à fusionner tels quels dans le devis (mapQuote) ou dans
 *   web_extras (mêmes noms des deux côtés), sans mot de passe en clair ;
 * - `access` : l'accès enregistré (signatureClientAccess) ;
 * - `password` : le mot de passe en clair, pour l'envoi seulement.
 */
export function creerAccesSignature({ quote = {}, email = "", phone = "", origin = "", now = new Date().toISOString(), expiresAt = "", validityDays, nouveauJeton = false, env = process.env } = {}) {
  // Nouvelle version (PRO-03.6) : nouveau jeton, donc nouveau lien ; l'ancien
  // lien et les sessions ouvertes avec lui ne mènent plus à rien.
  const signatureToken = (!nouveauJeton && quote.signatureToken) || jetonSignature();
  if (!expiresAt && validityDays != null) expiresAt = finAccesSignature({ now, validityDays });
  const identifier = quote.signatureAccessIdentifier || makeSignatureIdentifier();
  const password = makeTemporaryPassword();
  const { salt, hash } = hashPassword(password);
  const liens = liensSignature({ origin, signatureToken, identifier, env });
  const cle = cleLienDirect({ signatureToken, password, env });
  const access = {
    id: `sign-access-${Date.now()}-${randomBytes(12).toString("hex")}`,
    identifier,
    email: String(email || ""),
    phone: String(phone || ""),
    loginUrl: liens.signatureUrl,
    localSignatureUrl: liens.localSignatureUrl,
    expiresAt: expiresAt || new Date(Date.parse(now) + ACCES_SIGNATURE_JOURS * JOUR_MS).toISOString(),
    createdAt: now,
    status: "active",
    // Lien direct à usage unique (audit 1, n° 11 et 40) : seule l'empreinte
    // de la clé est gardée ; la clé elle-même n'existe que dans l'e-mail.
    ...(cle ? { lienDirectEmpreinte: empreinteCle(cle) } : {})
  };
  return {
    password,
    access,
    champs: {
      signatureToken,
      signatureUrl: liens.signatureUrl,
      localSignatureUrl: liens.localSignatureUrl,
      signatureClientAccess: access,
      signatureAccessIdentifier: identifier,
      signatureAccessPassword: "",
      signatureAccessPasswordHash: hash,
      signatureAccessPasswordSalt: salt,
      signatureAccessCreatedAt: now
    }
  };
}

// ── Lien direct à usage unique (audit 1, n° 11 et 40 ; audit 5, n° 47) ─────
//
// « Les liens reçus vous connectent directement » (CLI-05, CLI-07) : le
// bouton de l'e-mail du devis ouvre le devis une fois, sans saisir
// l'identifiant ni le mot de passe. La clé est dérivée du jeton du devis et
// du mot de passe provisoire de cet envoi (HMAC avec le secret du serveur) :
// - le serveur ne la garde pas, seulement son empreinte (signatureClientAccess),
//   et l'e-mail peut la fabriquer sans rien écrire (lib/mailer.js) ;
// - un nouvel envoi, un nouveau lien ou une nouvelle version changent le mot
//   de passe, donc la clé : l'ancien lien direct ne marche plus ;
// - la première ouverture la consomme ; ensuite l'identifiant et le mot de
//   passe du même e-mail restent valables.
// Le lien n'expose rien de plus que l'e-mail, qui contient déjà l'identifiant
// et le mot de passe.

const secretLienDirect = (env = process.env) => String(env.SIGNATURE_LIEN_SECRET || env.SUPABASE_SERVICE_ROLE_KEY || "");

export function cleLienDirect({ signatureToken, password, env = process.env } = {}) {
  const secret = secretLienDirect(env);
  if (!secret || !signatureToken || !password) return "";
  return createHmac("sha256", secret).update(`lien-direct:${signatureToken}:${password}`).digest("base64url");
}

export function empreinteCle(cle) {
  return createHash("sha256").update(String(cle || "")).digest("hex");
}

/**
 * Lien de l'e-mail avec sa clé directe, à partir du lien de connexion
 * (/signature/login?signatureToken=…&identifier=…) et du mot de passe de cet
 * envoi. Sans mot de passe ou sans secret : le lien de connexion tel quel.
 */
export function lienDirectSignature(signatureUrl, password, env = process.env) {
  if (!signatureUrl || !password) return signatureUrl || "";
  let url;
  try {
    url = new URL(signatureUrl);
  } catch {
    return signatureUrl;
  }
  const cle = cleLienDirect({ signatureToken: url.searchParams.get("signatureToken") || "", password, env });
  if (!cle) return signatureUrl;
  url.searchParams.set("cle", cle);
  return url.toString();
}

/**
 * La clé reçue ouvre-t-elle cet accès ? { ok: true } ou { ok: false, motif }
 * avec motif « invalide », « utilise » ou « inactif ». L'expiration est
 * vérifiée à part (signatureAccessExpired), comme pour le mot de passe.
 */
export function verifierLienDirect(access, cle) {
  const attendue = String(access?.lienDirectEmpreinte || "");
  if (!attendue || !cle) return { ok: false, motif: "invalide" };
  const recue = empreinteCle(cle);
  if (recue.length !== attendue.length || !timingSafeEqual(Buffer.from(recue), Buffer.from(attendue))) return { ok: false, motif: "invalide" };
  if (access.status && access.status !== "active") return { ok: false, motif: "inactif" };
  if (access.lienDirectUtiliseLe) return { ok: false, motif: "utilise" };
  return { ok: true };
}

export const MESSAGES_LIEN_DIRECT = {
  invalide: "Ce lien ne fonctionne plus. Saisissez l'identifiant et le mot de passe reçus dans le dernier e-mail.",
  utilise: "Ce lien a déjà servi une fois. Saisissez l'identifiant et le mot de passe reçus dans le même e-mail.",
  inactif: "Ce lien ne fonctionne plus. Demandez un nouveau lien ci-dessous."
};

// ── Mots de passe jamais conservés ─────────────────────────────────────────

// Forme des mots de passe provisoires de Koji (lib/secure-random.js), pour
// le devis comme pour l'espace Koji Client. Les identifiants (Koji-AB12CD,
// Koji-CH1234) n'ont pas cette forme et restent lisibles.
const FORME_MOT_DE_PASSE = /Koji-[A-Z0-9]{4}-[A-Z0-9]{4}/g;
export const MOT_DE_PASSE_NON_CONSERVE = "envoyé au client, non conservé par Koji";

export function masquerMotsDePasse(texte) {
  return typeof texte === "string" ? texte.replace(FORME_MOT_DE_PASSE, "••••") : texte;
}

/** Un accès (signature ou espace client) tel qu'il peut être enregistré : sans mot de passe. */
export function sansMotDePasse(acces) {
  if (!acces || typeof acces !== "object") return acces || null;
  const { password: _ignore, ...reste } = acces;
  return reste;
}

/**
 * Brouillons d'envoi (journal mailOutbox / smsOutbox, lu par l'historique
 * des échanges du chantier et l'export RGPD) de l'accès de signature : le
 * mot de passe n'y figure pas.
 */
export function messagesAccesSignature({ quote = {}, access = {}, now = new Date().toISOString(), fixText = (v) => String(v || "") }) {
  const nom = fixText(quote.client || "Client");
  const numero = quote.quoteNumber || "";
  const { identifier = "", loginUrl = "", email = "", phone = "" } = access;
  const lignes = [
    `Bonjour ${nom},`,
    `Votre devis ${numero} est prêt à être consulté et signé sur Koji Signature.`,
    `Identifiant : ${identifier}`,
    `Mot de passe provisoire : ${MOT_DE_PASSE_NON_CONSERVE}`,
    `Lien de connexion : ${loginUrl}`,
    "Après signature, vos accès Koji Client seront envoyés pour suivre le chantier."
  ];
  const mail = email
    ? {
      id: `mail-signature-${quote.id}-${Date.now()}`,
      to: email,
      type: "quote-signature-access",
      subject: `Votre devis ${numero} à signer`,
      text: lignes.join("\n"),
      html: `<p>Bonjour ${nom},</p><p>Votre devis <strong>${numero}</strong> est prêt à être consulté et signé sur Koji Signature.</p><p><strong>Identifiant :</strong> ${identifier}<br/><strong>Mot de passe provisoire :</strong> ${MOT_DE_PASSE_NON_CONSERVE}</p><p><a href="${loginUrl}">Ouvrir Koji Signature</a></p><p>Après signature, vos accès Koji Client seront envoyés pour suivre le chantier.</p>`,
      quoteId: quote.id,
      projectId: quote.projectId || "",
      createdAt: now
    }
    : null;
  const sms = String(phone || "").replace(/\D/g, "")
    ? {
      id: `sms-signature-${quote.id}-${Date.now()}`,
      to: phone,
      type: "quote-signature-access",
      text: `Koji Signature: devis ${numero}. Identifiant: ${identifier}. Mot de passe: ${MOT_DE_PASSE_NON_CONSERVE}. Connexion: ${loginUrl}`,
      quoteId: quote.id,
      projectId: quote.projectId || "",
      createdAt: now
    }
    : null;
  return { mail, sms };
}

/**
 * Données déjà enregistrées avec un mot de passe en clair (état partagé
 * koji_web_state) : brouillons d'envoi et notifications « accès client ».
 * Appelée à chaque lecture (lib/db.js) ; la prochaine écriture enregistre
 * la version nettoyée. Renvoie le nombre d'éléments nettoyés.
 */
export function purgerMotsDePasseClairs(db) {
  let n = 0;
  for (const liste of [db?.mailOutbox, db?.smsOutbox]) {
    for (const m of Array.isArray(liste) ? liste : []) {
      if (!m || typeof m !== "object") continue;
      for (const champ of ["text", "html", "body"]) {
        const avant = m[champ];
        // Accès Koji Ouvrier (lot B) : le mot de passe pouvait être choisi
        // librement, sans la forme Koji-XXXX-XXXX.
        const ouvrier = m.type === "worker.credentials" && typeof avant === "string"
          ? avant.replace(/(Mot de passe provisoire\s*:\s*)(?!\s*envoyé au client)[^\n]*/i, `$1${MOT_DE_PASSE_NON_CONSERVE}`)
          : avant;
        const apres = masquerMotsDePasse(ouvrier);
        if (apres !== avant) {
          m[champ] = apres;
          n += 1;
        }
      }
    }
  }
  for (const notif of Array.isArray(db?.notifications) ? db.notifications : []) {
    if (notif?.meta && typeof notif.meta === "object" && notif.meta.password) {
      delete notif.meta.password;
      n += 1;
    }
  }
  return n;
}

// ── Anciens devis envoyés depuis l'app Koji Pro ───────────────────────────

function egalConstant(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

const ECARTES = new Set(["Annule", "Archive", "Refuse"]);

/**
 * Ancien accès d'un devis de l'app (colonnes quotes.access_code /
 * access_password, en clair) : accepté une seule fois par
 * /api/auth/signature-login, qui le convertit aussitôt au modèle du site.
 * Jamais pour un devis déjà passé au modèle du site, ni pour un devis
 * annulé, archivé ou refusé.
 */
export function ancienAccesAppValide(row, identifier, password) {
  if (!row || typeof row !== "object") return false;
  const extras = row.web_extras || {};
  if (extras.signatureAccessIdentifier) return false;
  if (ECARTES.has(row.status) || extras.archivedAt) return false;
  const code = String(row.access_code || "").trim();
  const motDePasse = String(row.access_password || "").trim();
  const saisi = String(password || "").trim();
  if (!code || !motDePasse || !saisi) return false;
  if (code.toUpperCase() !== String(identifier || "").trim().toUpperCase()) return false;
  return egalConstant(motDePasse, saisi);
}

/**
 * web_extras d'un ancien devis de l'app converti au modèle du site : même
 * identifiant (celui que le client a déjà), empreinte du mot de passe saisi,
 * jeton et lien de signature. La colonne access_password est à vider dans la
 * même écriture.
 */
export function extrasApresMigrationApp(row, { password, origin = "", now = new Date().toISOString(), expiresAt = "", env = process.env }) {
  const extras = row.web_extras || {};
  const client = row.metadata?.client || {};
  const identifier = String(row.access_code || "").trim();
  const signatureToken = extras.signatureToken || jetonSignature();
  const { salt, hash } = hashPassword(String(password || "").trim());
  const liens = liensSignature({ origin, signatureToken, identifier, env });
  const access = {
    id: `sign-access-${Date.now()}-${randomBytes(12).toString("hex")}`,
    identifier,
    email: String(client.email || "").trim().toLowerCase(),
    phone: String(client.phone || ""),
    loginUrl: liens.signatureUrl,
    localSignatureUrl: liens.localSignatureUrl,
    expiresAt: expiresAt || new Date(Date.parse(now) + ACCES_SIGNATURE_JOURS * JOUR_MS).toISOString(),
    createdAt: now,
    status: "active",
    migreDepuisApp: true
  };
  return {
    ...extras,
    signatureToken,
    signatureUrl: liens.signatureUrl,
    localSignatureUrl: liens.localSignatureUrl,
    signatureClientAccess: access,
    signatureAccessIdentifier: identifier,
    signatureAccessPassword: "",
    signatureAccessPasswordHash: hash,
    signatureAccessPasswordSalt: salt,
    signatureAccessCreatedAt: now,
    signatureProvider: extras.signatureProvider || "koji-signature"
  };
}
