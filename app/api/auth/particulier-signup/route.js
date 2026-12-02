import { badRequest, ok } from "../../../../lib/http";
import { addHistory, makeToken, readDb, writeDb } from "../../../../lib/db";
import { hashPassword } from "../../../../lib/password-hash";
import { makePortalIdentifier, normalizeEmail } from "../../../../lib/client-portal-access";
import { sendParticulierVerificationEmail } from "../../../../lib/mailer";
import { fixText } from "../../../../lib/text";
import { checkRateLimit, recordFailedAttempt } from "../../../../lib/rate-limit";
import { CODE_COMPTE_NON_ACTIVE, attendActivation } from "../../../../lib/activation-particulier";
import { renvoyerLienActivationParticulier } from "../../../../lib/activation-particulier-serveur";
import { erreurMotDePasse } from "../../../../lib/password-rules";
import { CODE_CONSENTEMENT_REQUIS, MESSAGE_CONSENTEMENT_REQUIS, consentementDonne, enregistrerConsentement } from "../../../../lib/consentement-inscription";

const ACTIVATION_TTL_MS = 48 * 60 * 60 * 1000; // 48h, matches the signature-link convention elsewhere

// Seul endpoint de ce repo appele en cross-origin depuis un navigateur : la
// landing marketing koji-landing-particulier.vercel.app (repo separe) veut
// creer le compte particulier directement depuis son propre formulaire,
// plutot que de rediriger vers /signup. Sans ces en-tetes, le navigateur
// bloque la requete avant meme qu'elle n'atteigne ce handler (erreur CORS,
// pas une erreur applicative) — restreint a cette seule origine et ce seul
// endpoint, pas un CORS global sur /api/*.
// L'adresse vercel.app reste autorisee le temps du passage a getkoji.io.
const LANDING_ORIGINS = new Set([
  "https://particulier.getkoji.io",
  "https://koji-landing-particulier.vercel.app"
]);

// Access-Control-Allow-Origin n'accepte qu'une origine : on renvoie celle de
// la requete quand elle est dans la liste.
function withCors(response, request) {
  const origin = request.headers.get("origin");
  if (LANDING_ORIGINS.has(origin)) {
    response.headers.set("Access-Control-Allow-Origin", origin);
    response.headers.set("Vary", "Origin");
  }
  response.headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  response.headers.set("Access-Control-Allow-Headers", "Content-Type");
  return response;
}

export async function OPTIONS(request) {
  return withCors(ok({}), request);
}

// Self-service signup for a "Koji" (particulier) account — the entry point
// for Radar des Chantiers. Distinct from /api/auth/signup, which only ever
// creates Supabase Auth accounts (entreprise side, shared with the mobile
// app): a particulier logging in goes through /api/auth/particulier-login,
// which checks db.users for accountType "particulier" with a
// portalIdentifier/passwordHash — a Supabase Auth account would never match
// that lookup, so signing up as "particulier" through the old route silently
// created an account nobody could ever log into. This creates the account in
// the same shape ensureClientPortalAccess already produces when a company
// signs a devis, so both paths log in identically afterward.
//
// The account starts inactive (isActive: false) until the e-mail link is
// clicked — reuses /api/auth/activate as-is, which already looks up
// db.users by activationToken regardless of account type.
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const email = normalizeEmail(body.email || "");
  const password = String(body.password || "");
  const name = fixText(body.name || "") || email.split("@")[0] || "Particulier";

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return withCors(badRequest("Adresse e-mail invalide."), request);
  // Trois règles du mot de passe partout (audit n° 15).
  const regle = erreurMotDePasse(password, email);
  if (regle) return withCors(badRequest(regle), request);
  // Accord explicite aux conditions et à la confidentialité (audit n° 13).
  if (!consentementDonne(body)) {
    return withCors(ok({ error: MESSAGE_CONSENTEMENT_REQUIS, code: CODE_CONSENTEMENT_REQUIS }, 400), request);
  }

  const db = await readDb();
  const existing = db.users.find((u) => u.accountType === "particulier" && normalizeEmail(u.email) === email);
  // Compte jamais activé (audit du 1er déc., n° 16) : avant, cette réponse
  // bloquait la personne pour de bon. On renvoie le lien d'activation (même
  // limite d'envoi que /api/auth/resend-activation), sans toucher au mot de
  // passe enregistré : le remplacer laisserait n'importe qui fixer le mot de
  // passe d'un compte que le titulaire de l'adresse activera ensuite.
  if (existing && attendActivation(existing)) {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin;
    const limite = await checkRateLimit("resend-activation", email);
    if (limite.allowed) {
      await recordFailedAttempt("resend-activation", email);
      try {
        await renvoyerLienActivationParticulier(email, appUrl);
      } catch (error) {
        console.warn(`particulier-signup : lien d'activation non renvoyé (${error.message})`);
      }
    }
    return withCors(ok({
      error: "Un compte existe déjà avec cet e-mail mais n'est pas encore activé. Nous venons de renvoyer le lien d'activation. Mot de passe perdu ? Utilisez « Mot de passe oublié ».",
      code: CODE_COMPTE_NON_ACTIVE
    }, 409), request);
  }
  if (existing) return withCors(badRequest("Un compte particulier existe déjà avec cet e-mail.", 409), request);

  const { salt: passwordSalt, hash: passwordHash } = hashPassword(password);
  const now = new Date().toISOString();
  const activationToken = makeToken("activate");
  const user = {
    id: makeToken("client"),
    email,
    name,
    passwordHash,
    passwordSalt,
    portalIdentifier: makePortalIdentifier(),
    accountType: "particulier",
    isActive: false,
    activationToken,
    activationExpiresAt: new Date(Date.now() + ACTIVATION_TTL_MS).toISOString(),
    createdAt: now,
    updatedAt: now,
    personal: {},
    clientAccess: { quoteIds: [], projectIds: [] }
  };

  enregistrerConsentement(user, { moyen: "formulaire", maintenant: now });
  db.users.push(user);
  addHistory(db, {
    userId: "",
    type: "particulier.signup",
    label: `Nouveau compte Koji (particulier) : ${email}`,
    entityId: user.id,
    entityType: "user",
    meta: { email }
  });
  await writeDb(db);

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin;
  const activationUrl = `${appUrl}/activate?token=${activationToken}&type=particulier`;
  const mailResult = await sendParticulierVerificationEmail({ email, name, activationUrl });

  return withCors(ok(
    {
      activationRequired: true,
      emailSent: mailResult.ok,
      // En production, ne jamais exposer un lien d'activation direct si l'e-mail
      // n'a pas pu partir : cela contournerait la verification de l'adresse.
      directActivationUrl: process.env.NODE_ENV === "production"
        ? undefined
        : (mailResult.ok ? undefined : activationUrl),
      message: "Compte créé. Vérifiez votre boîte mail pour activer votre compte."
    },
    201
  ), request);
}
