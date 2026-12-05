import { randomInt } from "node:crypto";
import { makeToken } from "./db";
import { fixText } from "./text";
import { sendClientAccessEmail } from "./mailer";
import { hashPassword } from "./password-hash";
import { makeTemporaryPassword } from "./secure-random";
import { MOT_DE_PASSE_NON_CONSERVE } from "./acces-signature.js";

// Shared by the signing flow (app/api/signatures/[token]/route.js, triggered
// automatically when a client signs) and the manual "create access" action
// (app/api/client-portal-info/route.js POST, for a quote that was signed
// without an email/phone — see lib/client-portal-access.js's ensureClientPortalAccess
// callers for why that can happen: both signerEmail and signerPhone are
// optional on the public signature form).

export function normalizeEmail(value = "") {
  return String(value || "").trim().toLowerCase();
}

export function normalizePhone(value = "") {
  return String(value || "").replace(/\D/g, "");
}

function uniqueList(values = []) {
  return [...new Set(values.filter(Boolean))];
}

export function makePortalIdentifier() {
  return `Koji-CH${randomInt(1000, 10000)}`;
}

// Brouillons d'envoi (journal mailOutbox / smsOutbox) : le mot de passe
// provisoire n'y est jamais écrit (lot A1) ; il part seulement dans l'e-mail
// (sendClientAccessEmail) et dans la réponse de l'API.
function queueClientAccessMessages(db, { user, quote, loginUrl, portalUrl, deliveryTarget, now, existingAccount = false }) {
  const name = fixText(user.name || quote.client || "Client");
  const identifier = user.portalIdentifier || deliveryTarget.email || user.email;
  // Nouveau compte avec e-mail : entrée par code, sans mot de passe (n° 43).
  const parCode = !existingAccount && Boolean(deliveryTarget.email);
  const accessText = existingAccount
    ? `Identifiant : ${identifier}\nUtilisez votre mot de passe habituel (ou la connexion Google / « Mot de passe oublié »).`
    : parCode
      ? `Sans mot de passe : demandez un code reçu à ${deliveryTarget.email} (« Retrouver mon projet »).`
      : `Identifiant : ${identifier}\nMot de passe provisoire : ${MOT_DE_PASSE_NON_CONSERVE}`;
  const accessHtml = existingAccount
    ? `<strong>Identifiant :</strong> ${identifier}<br/>Utilisez votre mot de passe habituel, la connexion Google ou « Mot de passe oublié ».`
    : parCode
      ? `Sans mot de passe : demandez un code reçu à ${deliveryTarget.email} (« Retrouver mon projet »).`
      : `<strong>Identifiant :</strong> ${identifier}<br/><strong>Mot de passe provisoire :</strong> ${MOT_DE_PASSE_NON_CONSERVE}`;
  const text = [
    `Bonjour ${name},`,
    `Votre devis ${quote.quoteNumber} est signé.`,
    "Votre espace Koji Client est prêt pour suivre l'avancement de vos travaux.",
    accessText,
    `Connexion : ${loginUrl}`,
    `Espace particulier : ${portalUrl}`
  ].join("\n");

  if (deliveryTarget.email) {
    db.mailOutbox.unshift({
      id: `mail-client-${Date.now()}`,
      to: deliveryTarget.email,
      type: "client-access",
      accountType: "particulier",
      subject: "Votre espace Koji Client — Suivi de chantier",
      text,
      html: `<p>Bonjour ${name},</p><p>Votre devis <strong>${quote.quoteNumber}</strong> est signé. Merci pour votre confiance.</p><p>Votre espace Koji Client est prêt pour suivre l'avancement de vos travaux.</p><p>${accessHtml}</p><p><a href="${loginUrl}">Accéder à mon espace</a></p>`,
      quoteId: quote.id,
      projectId: quote.projectId || "",
      createdAt: now
    });
  }

  if (deliveryTarget.phone) {
    db.smsOutbox.unshift({
      id: `sms-client-${Date.now()}`,
      to: deliveryTarget.phone,
      type: "client-access",
      text: `Koji: votre devis ${quote.quoteNumber} est signé. ${accessText.replace("\n", " ")} Connexion : ${loginUrl}`,
      quoteId: quote.id,
      projectId: quote.projectId || "",
      createdAt: now
    });
  }
}

// Genere (ou regenere) l'acces particulier directement depuis la page
// "Clients" (12 oct, demande d'Amira) — independant de tout devis,
// contrairement a ensureClientPortalAccess ci-dessous qui ne se declenche
// qu'a la signature. Reutilise le meme systeme de compte (db.users,
// accountType "particulier", espace /client existant) : l'artisan ajoute un
// client, un identifiant + mot de passe sont generes immediatement pour
// qu'il puisse les transmettre, et clientAccess.projectIds se remplit plus
// tard des que des devis sont crees pour ce contact (voir
// app/api/quotes/route.js).
// Revue du 1er déc. 2026 (faille critique) : une entreprise ne peut créer
// ou régénérer des accès QUE pour un compte qu'elle a elle-même créé depuis
// ce contact et que le client n'a jamais utilisé. Jamais le mot de passe
// d'un compte existant du particulier (urgence, inscription, autre
// entreprise), jamais un compte d'entreprise.
export const MESSAGE_COMPTE_EXISTANT = "Ce client a déjà son propre compte Koji : il se connecte avec ses identifiants, ou utilise « Mot de passe oublié ».";

/** Peut-on (re)donner des accès à ce compte depuis ce contact ? */
export function accesRegenerable(existing, contact) {
  if (!existing) return true;
  return (existing.accountType || "entreprise") === "particulier"
    && existing.creeParContactId === contact.id
    && !existing.lastLoginAt
    && !existing.supabaseUserId;
}

export async function createOrResetClientPortalAccount(db, contact, request) {
  const email = normalizeEmail(contact.email);
  const phoneDigits = normalizePhone(contact.phone);
  if (!email && !phoneDigits) return null;

  const now = new Date().toISOString();
  const syntheticEmail = email || `client-${phoneDigits}@koji.local`;
  const existing = contact.linkedUserId ? db.users.find((u) => u.id === contact.linkedUserId) : null;
  if (!accesRegenerable(existing, contact)) return { erreur: MESSAGE_COMPTE_EXISTANT };
  // Nouveau compte : jamais sur une adresse déjà prise par un autre compte.
  if (!existing && db.users.some((u) => normalizeEmail(u.email) === syntheticEmail)) return { erreur: MESSAGE_COMPTE_EXISTANT };

  const password = makeTemporaryPassword();
  const { salt: passwordSalt, hash: passwordHash } = hashPassword(password);
  const name = fixText(contact.companyName || [contact.firstName, contact.lastName].filter(Boolean).join(" ") || "Client Koji");

  const user = {
    ...(existing || {}),
    id: existing?.id || makeToken("client"),
    email: existing?.email || syntheticEmail,
    password: undefined,
    passwordHash,
    passwordSalt,
    portalIdentifier: existing?.portalIdentifier || makePortalIdentifier(),
    name,
    accountType: "particulier",
    isActive: true,
    activationToken: existing?.activationToken || "",
    activationExpiresAt: existing?.activationExpiresAt || "",
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    lastLoginAt: existing?.lastLoginAt || "",
    businessInfoComplete: existing?.businessInfoComplete || false,
    profileComplete: true,
    business: existing?.business || {},
    personal: { ...(existing?.personal || {}), phone: contact.phone || existing?.personal?.phone || "" },
    professions: existing?.professions || [],
    clientAccess: existing?.clientAccess || { quoteIds: [], projectIds: [], lastQuoteId: "", lastProjectId: "", updatedAt: now },
    creeParContactId: existing?.creeParContactId || contact.id
  };

  const userIndex = db.users.findIndex((u) => u.id === user.id);
  if (userIndex === -1) db.users.push(user);
  else db.users[userIndex] = user;

  const origin = new URL(request.url).origin;
  return {
    userId: user.id,
    portalIdentifier: user.portalIdentifier,
    password,
    loginUrl: `${origin}/login?type=particulier`,
    portalUrl: `${origin}/client`
  };
}

export async function ensureClientPortalAccess(db, quote, body, request, now) {
  const signedEmail = normalizeEmail(body.signerEmail || quote.signerEmail || quote.clientEmail);
  const signedPhone = fixText(body.signerPhone || quote.clientPhone || "");
  const signedPhoneDigits = normalizePhone(signedPhone);
  if (!signedEmail && !signedPhoneDigits) return null;

  const syntheticEmail = signedEmail || `client-${signedPhoneDigits}@koji.local`;
  const userIndex = db.users.findIndex((candidate) => {
    const candidateType = candidate.accountType || "entreprise";
    const candidatePhone = normalizePhone(candidate.phone || candidate.personal?.phone);
    return candidateType === "particulier" && (
      normalizeEmail(candidate.email) === syntheticEmail ||
      (signedEmail && normalizeEmail(candidate.email) === signedEmail) ||
      (signedPhoneDigits && candidatePhone === signedPhoneDigits)
    );
  });

  const existing = userIndex === -1 ? null : db.users[userIndex];
  // Only a newly created account receives new credentials. Attaching a quote
  // to an existing account must never reset its password or reactivate it.
  // Audit 1, n° 43 (CLI-07 « Signé », « sans mot de passe ») : un client
  // joignable par e-mail entre avec un code reçu à cette adresse
  // (« Retrouver mon projet »), Google ou Apple ; aucun mot de passe n'est
  // fabriqué ni envoyé. Seul un client connu par téléphone garde un mot de
  // passe provisoire, puisqu'aucun code ne peut lui parvenir (audit n° 8).
  const password = existing || signedEmail ? "" : makeTemporaryPassword();
  const { salt: passwordSalt, hash: passwordHash } = existing
    ? { salt: existing.passwordSalt, hash: existing.passwordHash }
    : password ? hashPassword(password) : { salt: undefined, hash: undefined };
  const clientAccess = {
    ...(existing?.clientAccess || {}),
    quoteIds: uniqueList([...(existing?.clientAccess?.quoteIds || []), quote.id]),
    projectIds: uniqueList([...(existing?.clientAccess?.projectIds || []), quote.projectId || ""]),
    lastQuoteId: quote.id,
    lastProjectId: quote.projectId || "",
    updatedAt: now
  };

  const user = {
    ...(existing || {}),
    id: existing?.id || makeToken("client"),
    email: existing?.email || syntheticEmail,
    ...(existing ? {} : password ? { password: undefined, passwordHash, passwordSalt } : { password: undefined }),
    portalIdentifier: existing?.portalIdentifier || makePortalIdentifier(),
    name: existing?.name || fixText(body.signerName || quote.signerName || quote.client || "Client Koji"),
    accountType: "particulier",
    isActive: existing?.isActive ?? true,
    activationToken: existing?.activationToken || "",
    activationExpiresAt: existing?.activationExpiresAt || "",
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    lastLoginAt: existing?.lastLoginAt || "",
    businessInfoComplete: existing?.businessInfoComplete || false,
    profileComplete: existing?.profileComplete ?? true,
    business: existing?.business || {},
    personal: {
      ...(existing?.personal || {}),
      phone: existing?.personal?.phone || existing?.phone || signedPhone || "",
      sourceQuoteId: quote.id
    },
    professions: existing?.professions || [],
    clientAccess
  };

  if (userIndex === -1) db.users.push(user);
  else db.users[userIndex] = user;

  const origin = new URL(request.url).origin;
  const loginUrl = `${origin}/login?type=particulier`;
  const portalUrl = `${origin}/client`;
  const deliveryTarget = { email: signedEmail, phone: signedPhoneDigits ? signedPhone : "" };
  const existingAccount = Boolean(existing);
  queueClientAccessMessages(db, { user, quote, loginUrl, portalUrl, deliveryTarget, now, existingAccount });
  if (signedEmail) {
    await sendClientAccessEmail({
      email: signedEmail,
      identifier: user.portalIdentifier,
      password,
      loginUrl,
      quoteNumber: quote.quoteNumber,
      existingAccount
    });
  }

  return {
    userId: user.id,
    identifier: signedEmail || signedPhone,
    portalIdentifier: user.portalIdentifier,
    password,
    email: signedEmail,
    phone: signedPhone,
    loginUrl,
    portalUrl,
    sentByEmail: Boolean(signedEmail),
    sentBySms: Boolean(signedPhoneDigits),
    existingAccount
  };
}
