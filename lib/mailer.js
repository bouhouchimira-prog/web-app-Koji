import nodemailer from "nodemailer";
import { configNoreply } from "./mail-expediteur";
import { ADRESSES_MODERATION, SITE_BACK_OFFICE } from "./moderation";
import { lienDirectSignature } from "./acces-signature.js";

let transporter = null;

function buildTransporter() {
  if (transporter) return transporter;
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) return null;
  const secure = port === 465;
  transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    requireTLS: !secure,
    auth: { user, pass },
  });
  return transporter;
}

const FROM = process.env.SMTP_FROM || `Koji <${process.env.SMTP_USER || "noreply@getkoji.io"}>`;

// E-mails de compte depuis noreply@getkoji.io (lib/mail-expediteur.js).
let transporterNoreply = null;

function buildNoreplyTransporter() {
  if (transporterNoreply) return transporterNoreply;
  const conf = configNoreply();
  if (!conf) return null;
  const secure = conf.port === 465;
  transporterNoreply = nodemailer.createTransport({
    host: conf.host,
    port: conf.port,
    secure,
    requireTLS: !secure,
    auth: { user: conf.user, pass: conf.pass },
  });
  return transporterNoreply;
}

// Lien getkoji.io dans chaque email envoye (1er oct, demande d'Amira) —
// ajoute systematiquement a la fin du texte brut et comme pied de page HTML,
// quel que soit l'email (interne ou destine a un utilisateur).
const SITE_URL = "https://getkoji.io";
const FOOTER_TEXT = `\n\n—\nKoji — ${SITE_URL}`;
const FOOTER_HTML = `<table width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px"><tr><td style="padding:18px 36px;border-top:1px solid #e5e7eb;text-align:center">
  <a href="${SITE_URL}" style="color:#8890a8;text-decoration:none;font-size:12px;font-family:Inter,Arial,sans-serif">${SITE_URL.replace("https://", "")}</a>
</td></tr></table>`;

function appendFooterHtml(html) {
  if (typeof html !== "string" || !html) return html;
  if (html.includes("</body>")) return html.replace("</body>", `${FOOTER_HTML}</body>`);
  return `${html}${FOOTER_HTML}`;
}

async function sendMailVerbose({ to, subject, text, html, replyTo, attachments, compte = false }) {
  const finalText = typeof text === "string" && text ? `${text}${FOOTER_TEXT}` : text;
  const finalHtml = appendFooterHtml(html);

  // E-mail de compte : d'abord noreply@ ; en cas d'échec (mot de passe
  // changé, boîte indisponible…), repli sur l'expéditeur habituel pour que
  // l'e-mail parte quand même.
  if (compte) {
    const tn = buildNoreplyTransporter();
    if (tn) {
      try {
        const info = await tn.sendMail({ from: configNoreply().from, to, subject, text: finalText, html: finalHtml, replyTo: replyTo || undefined, attachments: attachments || undefined });
        console.log("[mailer] envoyé (noreply):", info.messageId, "→", to);
        return { ok: true, error: null };
      } catch (err) {
        console.error("[mailer] noreply en échec, repli sur SMTP_USER:", err.message);
        transporterNoreply = null;
      }
    }
  }

  const t = buildTransporter();
  if (!t) {
    console.warn("[mailer] SMTP non configuré — variables SMTP_HOST/SMTP_USER/SMTP_PASS manquantes");
    return { ok: false, error: "SMTP non configuré (SMTP_HOST/SMTP_USER/SMTP_PASS manquants)" };
  }
  try {
    const info = await t.sendMail({ from: FROM, to, subject, text: finalText, html: finalHtml, replyTo: replyTo || undefined, attachments: attachments || undefined });
    console.log("[mailer] envoyé:", info.messageId, "→", to);
    return { ok: true, error: null };
  } catch (err) {
    console.error("[mailer] erreur envoi:", err.message, "| SMTP:", process.env.SMTP_HOST, process.env.SMTP_USER);
    transporter = null;
    return { ok: false, error: err.message };
  }
}

function clientAccessHtml({ identifier, password, loginUrl, quoteNumber, existingAccount = false, email = "" }) {
  // Nouveau compte sans mot de passe (audit 1, n° 43) : entrée par un code
  // reçu à cette adresse, Google ou Apple.
  const parCode = !existingAccount && !password;
  const intro = existingAccount
    ? `Un nouveau chantier (devis ${escapeHtml(quoteNumber)}) est visible dans votre espace. Connectez-vous avec vos identifiants habituels, Google ou « Mot de passe oublié » :`
    : parCode
      ? `Suivez l'avancement de votre chantier (devis ${escapeHtml(quoteNumber)}) sans mot de passe : sur la page de connexion, saisissez ${email ? `<strong>${escapeHtml(email)}</strong>` : "votre adresse e-mail"} et recevez un code. Google et Apple marchent aussi avec la même adresse.`
      : `Suivez l'avancement de votre chantier (devis ${escapeHtml(quoteNumber)}) avec ces identifiants :`;
  const passwordRow = existingAccount || parCode
    ? ""
    : `<tr><td style="color:#4a5568;font-size:13px">Mot de passe provisoire</td><td style="font-weight:700;color:#0a1538">${escapeHtml(password)}</td></tr>`;
  return `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:Inter,Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:white;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.08)">
        <tr><td style="background:#0a1538;padding:28px 36px;text-align:center">
          <span style="font-size:28px;font-weight:800;color:#f5c842;letter-spacing:2px">KOJI</span>
        </td></tr>
        <tr><td style="padding:36px 36px 20px">
          <h1 style="margin:0 0 12px;font-size:22px;color:#0a1538">Votre espace Koji Client</h1>
          <p style="margin:0 0 20px;color:#4a5568;line-height:1.6">
            ${intro}
          </p>
          ${parCode ? "" : `<table width="100%" cellpadding="8" cellspacing="0" style="background:#f4f6fb;border-radius:10px;margin-bottom:24px">
            <tr><td style="color:#4a5568;font-size:13px">Identifiant</td><td style="font-weight:700;color:#0a1538">${escapeHtml(identifier)}</td></tr>
            ${passwordRow}
          </table>`}
          <a href="${escapeHtml(loginUrl)}" style="display:inline-block;background:#0a1538;color:white;text-decoration:none;padding:14px 32px;border-radius:10px;font-weight:700;font-size:15px">
            Accéder à mon espace
          </a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export function texteAccesClient({ email, identifier, password, loginUrl, existingAccount = false }) {
  if (existingAccount) return `Un nouveau chantier est visible dans votre espace Koji Client — Identifiant : ${identifier}. Utilisez vos identifiants habituels, Google ou « Mot de passe oublié ». Connexion : ${loginUrl}`;
  if (!password) return `Votre espace Koji Client est prêt, sans mot de passe : sur la page de connexion, saisissez ${email || "votre adresse e-mail"} et recevez un code (Google et Apple marchent aussi avec la même adresse). Connexion : ${loginUrl}`;
  return `Votre espace Koji Client — Identifiant : ${identifier}, mot de passe provisoire : ${password}. Connexion : ${loginUrl}`;
}

export async function sendClientAccessEmail({ email, identifier, password, loginUrl, quoteNumber, existingAccount = false }) {
  return sendMailVerbose({
    to: email,
    subject: "Votre espace Koji Client — Suivi de chantier",
    text: texteAccesClient({ email, identifier, password, loginUrl, existingAccount }),
    html: clientAccessHtml({ identifier, password, loginUrl, quoteNumber, existingAccount, email })
  });
}

// Contenu de l'e-mail « devis à signer » (audit 5, n° 60 et 62 ; audit 1,
// n° 11 et 40) :
// - le message de l'entreprise est échappé (jamais de HTML injecté) ;
// - le nom de l'entreprise et la date limite de signature sont dits ;
// - le mot de passe est dit « provisoire » ;
// - le bouton est un lien direct à usage unique (lib/acces-signature.js),
//   sauf pour la copie envoyée à l'entreprise (lienDirect: false), qui ne
//   doit pas consommer le lien du client.
const dateLongueParis = (iso) => {
  const t = Date.parse(iso || "");
  return Number.isFinite(t)
    ? new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" }).format(new Date(t))
    : "";
};

export function contenuEmailDevis({
  message, quoteNumber, signatureUrl, identifier, password, includeSignatureLink, includeCredentials,
  entreprise = "", jusquau = "", lienDirect = true, env = process.env
}) {
  const lien = includeSignatureLink && signatureUrl
    ? (lienDirect ? lienDirectSignature(signatureUrl, password, env) : signatureUrl)
    : "";
  const avant = dateLongueParis(jusquau);
  const nomEntreprise = String(entreprise || "").trim();
  const entete = [
    nomEntreprise ? `Devis ${quoteNumber || ""} de ${nomEntreprise}`.replace(/\s+/g, " ") : "",
    lien && avant ? `À consulter et signer avant le ${avant}.` : ""
  ].filter(Boolean);

  const textLines = [message || `Votre devis ${quoteNumber || ""} est prêt.`];
  if (entete.length) textLines.push("", ...entete);
  if (lien) textLines.push(`Lien de signature : ${lien}`);
  if (includeCredentials && identifier) textLines.push(`Identifiant : ${identifier}`, `Mot de passe provisoire : ${password || ""}`);

  const messageHtml = String(message || "").split("\n").map((line) => `<p style="margin:0 0 10px;color:#1E2430;line-height:1.6">${escapeHtml(line) || "&nbsp;"}</p>`).join("");
  const enteteHtml = entete.length
    ? `<p style="margin:16px 0 0;color:#4a5568;font-size:13px;line-height:1.6">${entete.map(escapeHtml).join("<br/>")}</p>`
    : "";
  const linkBlock = lien
    ? `<a href="${escapeHtml(lien)}" style="display:inline-block;background:#16233F;color:white;text-decoration:none;padding:14px 32px;border-radius:10px;font-weight:700;font-size:15px;margin-top:12px">Consulter et signer le devis</a>`
    : "";
  const credsBlock = includeCredentials && identifier
    ? `<table width="100%" cellpadding="8" cellspacing="0" style="background:#f4f6fb;border-radius:10px;margin:16px 0">
        <tr><td style="color:#4a5568;font-size:13px">Identifiant</td><td style="font-weight:700;color:#0a1538">${escapeHtml(identifier)}</td></tr>
        <tr><td style="color:#4a5568;font-size:13px">Mot de passe provisoire</td><td style="font-weight:700;color:#0a1538">${escapeHtml(password)}</td></tr>
      </table>${lien ? `<p style="margin:0 0 8px;color:#4a5568;font-size:12px;line-height:1.5">Le bouton ouvre le devis une fois sans rien saisir ; ensuite, utilisez l'identifiant et le mot de passe ci-dessus.</p>` : ""}`
    : "";
  const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:Inter,Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:white;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.08)">
        <tr><td style="background:#0a1538;padding:28px 36px;text-align:center">
          <span style="font-size:28px;font-weight:800;color:#f5c842;letter-spacing:2px">KOJI</span>
        </td></tr>
        <tr><td style="padding:36px 36px 20px">
          ${messageHtml}
          ${enteteHtml}
          ${credsBlock}
          ${linkBlock}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  return { text: textLines.join("\n"), html };
}

export async function sendQuoteToClientEmail({
  to, subject, message, quoteNumber, pdfBuffer, pdfFilename,
  signatureUrl, identifier, password, includePdf, includeSignatureLink, includeCredentials, replyTo, extraPdfs = [],
  entreprise = "", jusquau = "", lienDirect = true
}) {
  const { text, html } = contenuEmailDevis({ message, quoteNumber, signatureUrl, identifier, password, includeSignatureLink, includeCredentials, entreprise, jusquau, lienDirect });
  const pieces = [
    ...(includePdf && pdfBuffer ? [{ filename: pdfFilename || `devis-${quoteNumber || ""}.pdf`, content: pdfBuffer, contentType: "application/pdf" }] : []),
    // CGV de l'entreprise (PRO-15.2), jointes quand elle en a déposé.
    ...extraPdfs.filter((p) => p?.buffer).map((p) => ({ filename: p.filename, content: Buffer.from(p.buffer), contentType: "application/pdf" }))
  ];
  const attachments = pieces.length ? pieces : undefined;
  return sendMailVerbose({
    to,
    subject: subject || `Votre devis ${quoteNumber || ""}`,
    text,
    html,
    // Les réponses du client vont à l'entreprise (PRO-03.2).
    replyTo,
    attachments
  });
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

// Relance de facture impayée (PRO-06.2), texte rédigé par l'entreprise et
// facture jointe ; les réponses du client vont à l'entreprise (replyTo).
export async function sendInvoiceReminderEmail({ to, subject, message, replyTo, pdfBuffer, pdfFilename, extraPdfs = [] }) {
  const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:Inter,Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:white;border-radius:2px;overflow:hidden">
        <tr><td style="padding:32px 36px">
          ${String(message || "").split("\n").map((line) => `<p style="margin:0 0 10px;color:#171B1E;line-height:1.6">${escapeHtml(line) || "&nbsp;"}</p>`).join("")}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  return sendMailVerbose({
    to,
    subject,
    text: message,
    html,
    replyTo,
    attachments: pdfBuffer || extraPdfs.length
      ? [
          ...(pdfBuffer ? [{ filename: pdfFilename, content: pdfBuffer, contentType: "application/pdf" }] : []),
          ...extraPdfs.map((p) => ({ filename: p.filename, content: Buffer.from(p.buffer), contentType: "application/pdf" }))
        ]
      : undefined
  });
}

// Message de l'entreprise au client (dossier de fin de chantier PRO-02.5 avec
// pièces jointes, demande d'avis PRO-02.6) ; les réponses vont à l'entreprise.
export async function sendClientMessageEmail({ to, subject, message, replyTo, attachments }) {
  const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:Inter,Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:white;border-radius:2px;overflow:hidden">
        <tr><td style="padding:32px 36px">
          ${String(message || "").split("\n").map((line) => `<p style="margin:0 0 10px;color:#171B1E;line-height:1.6">${escapeHtml(line) || "&nbsp;"}</p>`).join("")}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  return sendMailVerbose({ to, subject, text: message, html, replyTo, attachments });
}

// Boîtes du service client (12 nov, décision d'Amira) : Koji (particuliers)
// → contact@getkoji.io, Koji Pro (entreprises et leurs ouvriers) →
// entreprise@getkoji.io. Réclamations, signalements, demandes de suppression
// et formulaire de contact du site entreprise arrivent dans la bonne boîte.
export const SUPPORT_INBOX_PARTICULIER = "contact@getkoji.io";
export const SUPPORT_INBOX_ENTREPRISE = "entreprise@getkoji.io";

// Type de compte inconnu → contact@ (l'adresse générale de l'éditeur).
export function supportInboxFor({ accountType, sessionKind } = {}) {
  const kind = String(accountType || sessionKind || "").toLowerCase();
  if (["entreprise", "ouvrier", "worker"].includes(kind)) return SUPPORT_INBOX_ENTREPRISE;
  return SUPPORT_INBOX_PARTICULIER;
}

export async function sendTechnicalReportEmail({ message, accountType, sessionKind, page, userId, name, email, company }) {
  const who = [name, company].filter(Boolean).join(" — ") || "Nom inconnu";
  const text = [
    `Nouveau signalement (${sessionKind || accountType || "compte inconnu"})`,
    `De: ${who}`,
    `Email: ${email || "inconnu"}`,
    `Identifiant compte: ${userId || "?"}`,
    `Page d'origine: ${page || "?"}`,
    "",
    message
  ].join("\n");
  return sendMailVerbose({
    to: supportInboxFor({ accountType, sessionKind }),
    replyTo: email || undefined,
    subject: `[Koji] Signalement technique — ${name || company || accountType || sessionKind || "compte"}`,
    text,
    html: `<pre style="font-family:Inter,Arial,sans-serif;white-space:pre-wrap">${text.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]))}</pre>`
  });
}

// Signaler / Bloquer dans les apps (App Store, règle 1.2) : aux adresses de
// modération (décision du 20 nov. 2026), avec le lien de la page du
// back-office où le traiter. L'app promet un examen sous 24 heures.
export async function sendModerationEmail({ nature, reportId, message, accountType, sessionKind, page, userId, name, email, company }) {
  const who = [name, company].filter(Boolean).join(" — ") || "Nom inconnu";
  const titre = nature === "blocage" ? "Blocage d'un utilisateur" : "Signalement de contenu";
  const lien = `${SITE_BACK_OFFICE}/dashboard/signalements/${encodeURIComponent(reportId)}`;
  const text = [
    `${titre} (${sessionKind || accountType || "compte inconnu"}) — à examiner sous 24 heures`,
    `De: ${who}`,
    `Email: ${email || "inconnu"}`,
    `Identifiant compte: ${userId || "?"}`,
    `Écran: ${page || "?"}`,
    "",
    message,
    "",
    `Traiter dans le back-office : ${lien}`
  ].join("\n");
  return sendMailVerbose({
    to: ADRESSES_MODERATION,
    replyTo: email || undefined,
    subject: `[Koji] ${titre} — ${name || company || accountType || sessionKind || "compte"}`,
    text,
    html: `<pre style="font-family:Inter,Arial,sans-serif;white-space:pre-wrap">${text.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]))}</pre>`
  });
}

// Demande du formulaire public « Contact et démonstration » (SITE-06,
// getkoji.io/entreprise/contact) — formulaire du site entreprise, donc boîte
// Koji Pro ; même format que le signalement technique ci-dessus ;
// « Répondre » écrit directement à la personne quand elle a laissé un e-mail.
export async function sendContactRequestEmail({ objet, nom, entreprise, coordonnees, message }) {
  const replyTo = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(coordonnees || "") ? coordonnees : undefined;
  const text = [
    `Nouvelle demande depuis le site : ${objet}`,
    `Nom : ${nom}`,
    `Entreprise : ${entreprise || "non précisée"}`,
    `Téléphone ou e-mail : ${coordonnees}`,
    "",
    message || "(pas de message)"
  ].join("\n");
  return sendMailVerbose({
    to: SUPPORT_INBOX_ENTREPRISE,
    replyTo,
    subject: `[Koji] ${objet} — ${nom}${entreprise ? ` (${entreprise})` : ""}`,
    text,
    html: `<pre style="font-family:Inter,Arial,sans-serif;white-space:pre-wrap">${text.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]))}</pre>`
  });
}

// Demande de suppression de compte (RGPD art. 17, 30 septembre) — traitee
// manuellement plutot qu'une suppression automatique instantanee : les
// devis/factures doivent rester consultables plusieurs annees (obligations
// comptables) et les donnees sont partagees avec l'app mobile (memes tables
// Supabase). Meme structure que sendTechnicalReportEmail ci-dessus.
export async function sendDeletionRequestEmail({ accountType, sessionKind, reason, userId, name, email, company }) {
  const who = [name, company].filter(Boolean).join(" — ") || "Nom inconnu";
  const text = [
    `Nouvelle demande de suppression de compte (${sessionKind || accountType || "compte inconnu"})`,
    `De: ${who}`,
    `Email: ${email || "inconnu"}`,
    `Identifiant compte: ${userId || "?"}`,
    "",
    reason ? `Precision de la personne: ${reason}` : "(aucune precision donnee)",
    "",
    "Rappel: ne pas supprimer les devis/factures deja emis avant d'avoir verifie le delai de conservation comptable legal."
  ].join("\n");
  return sendMailVerbose({
    to: supportInboxFor({ accountType, sessionKind }),
    replyTo: email || undefined,
    subject: `[Koji] Demande de suppression de compte — ${name || company || accountType || sessionKind || "compte"}`,
    text,
    html: `<pre style="font-family:Inter,Arial,sans-serif;white-space:pre-wrap">${text.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]))}</pre>`
  });
}

// Alerte a TOUTES les entreprises inscrites a chaque nouvelle offre Radar
// des Chantiers publiee (1er oct, demande d'Amira) — sans filtrage par
// metier (choix explicite d'Amira). Distinct de sendExpertiseAlertEmail
// ci-dessous, qui reste l'alerte interne a l'administrateur uniquement.
export async function sendNewOfferEmailToEntreprises({ emails, metier, description, offreId, marketplaceUrl }) {
  const text = [
    "Nouvelle offre disponible sur le Marketplace Koji",
    `Métier : ${metier || "non précisé"}`,
    `Chantier : ${description || "(sans description)"}`,
    `Voir l'offre : ${marketplaceUrl}`
  ].join("\n");
  const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:Inter,Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px">
    <tr><td align="center">
      <table width="520" cellpadding="0" cellspacing="0" style="background:white;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.08)">
        <tr><td style="background:#0a1538;padding:28px 36px;text-align:center">
          <span style="font-size:26px;font-weight:800;color:#f5c842;letter-spacing:2px">KOJI</span>
        </td></tr>
        <tr><td style="padding:36px 36px 20px">
          <h1 style="margin:0 0 12px;font-size:20px;color:#0a1538">Nouvelle offre sur le Marketplace</h1>
          <p style="margin:0 0 4px;color:#4a5568;font-size:13px;text-transform:uppercase;letter-spacing:.03em;font-weight:700">${(metier || "Non précisé").replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]))}</p>
          <p style="margin:0 0 24px;color:#4a5568;line-height:1.6">${(description || "").replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]))}</p>
          <a href="${marketplaceUrl}" style="display:inline-block;background:#0a1538;color:white;text-decoration:none;padding:14px 32px;border-radius:10px;font-weight:700;font-size:15px">
            Voir l'offre
          </a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  const list = Array.isArray(emails) ? emails.filter(Boolean) : [];
  const results = await Promise.allSettled(
    list.map((to) => sendMailVerbose({ to, subject: `[Koji] Nouvelle offre — ${metier || "Marketplace"}`, text, html }))
  );
  return { sent: results.filter((r) => r.status === "fulfilled" && r.value?.ok).length, total: list.length };
}

// Alerte a Amira a chaque expertise IA publiee (garde-fou beta, cahier des
// charges / decisions du 4 septembre) — lien vers le devis interne, encore
// corrigeable tant qu'aucune entreprise ne s'est positionnee sur l'offre.
export async function sendExpertiseAlertEmail({ to, offreId, expertiseId, description, devisUrl }) {
  const text = [
    "Nouvelle expertise Radar des Chantiers publiee",
    `Chantier: ${description || "(sans description)"}`,
    `Offre: ${offreId}`,
    `Devis interne (corrigeable tant qu'aucune entreprise ne s'est positionnee): ${devisUrl}`
  ].join("\n");
  return sendMailVerbose({
    to,
    subject: "[Koji] Expertise publiee",
    text,
    html: `<pre style="font-family:Inter,Arial,sans-serif;white-space:pre-wrap">${text.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]))}</pre>`
  });
}

// Compte "Koji" (particulier / Radar des Chantiers) — validation d'e-mail
// avant premiere connexion, via le meme /api/auth/activate deja utilise
// (generique sur db.users, pas specifique a un type de compte).
// Verification d'email pour les comptes entreprise (16 oct, demande
// d'Amira suite a un signup teste sans email reçu) — meme gabarit que
// sendParticulierVerificationEmail, texte adapte au compte Koji Pro.
export async function sendEntrepriseVerificationEmail({ email, name, activationUrl }) {
  const text = [
    `Bonjour ${name || ""},`,
    "Bienvenue sur Koji Pro !",
    "Confirmez votre e-mail pour activer votre compte entreprise et accéder à votre espace koji :",
    activationUrl
  ].join("\n");
  return sendMailVerbose({
    compte: true,
    to: email,
    subject: "Confirmez votre compte Koji Pro",
    text,
    html: `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:Inter,Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px">
    <tr><td align="center">
      <table width="480" cellpadding="0" cellspacing="0" style="background:white;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.08)">
        <tr><td style="background:linear-gradient(135deg,#1d74ff,#6a2fd0);padding:28px 36px;text-align:center">
          <span style="font-size:26px;font-weight:800;color:white;letter-spacing:2px">KOJI PRO</span>
        </td></tr>
        <tr><td style="padding:36px 36px 32px">
          <h1 style="margin:0 0 12px;font-size:20px;color:#0a1538">Bienvenue sur Koji Pro${name ? ", " + name : ""} !</h1>
          <p style="margin:0 0 24px;color:#4a5568;line-height:1.6">
            Confirmez votre e-mail pour activer votre compte entreprise et commencer à créer vos devis, suivre vos chantiers et facturer vos clients.
          </p>
          <a href="${activationUrl}" style="display:inline-block;background:#0a1538;color:white;text-decoration:none;padding:14px 32px;border-radius:10px;font-weight:700;font-size:15px">
            Confirmer mon e-mail
          </a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
  });
}

// Reinitialisation de mot de passe (16 oct, demande d'Amira apres le bug de
// l'email d'activation) — meme constat : app/api/auth/forgot-password
// s'appuyait sur supabase.auth.resetPasswordForEmail(), le meme mecanisme
// Supabase peu fiable que l'ancien email d'activation. Remplace par un email
// maison via le SMTP Hostinger, pour les comptes entreprise comme
// particulier (voir app/api/auth/forgot-password/route.js).
export async function sendPasswordResetEmail({ email, name, resetUrl }) {
  const text = [
    `Bonjour ${name || ""},`,
    "Vous avez demandé à réinitialiser votre mot de passe Koji.",
    "Cliquez sur ce lien pour choisir un nouveau mot de passe (valable 30 minutes) :",
    resetUrl,
    "Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail."
  ].join("\n");
  return sendMailVerbose({
    compte: true,
    to: email,
    subject: "Réinitialisez votre mot de passe Koji",
    text,
    html: `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:Inter,Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px">
    <tr><td align="center">
      <table width="480" cellpadding="0" cellspacing="0" style="background:white;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.08)">
        <tr><td style="background:linear-gradient(135deg,#1d74ff,#6a2fd0);padding:28px 36px;text-align:center">
          <span style="font-size:26px;font-weight:800;color:white;letter-spacing:2px">KOJI</span>
        </td></tr>
        <tr><td style="padding:36px 36px 32px">
          <h1 style="margin:0 0 12px;font-size:20px;color:#0a1538">Réinitialisez votre mot de passe</h1>
          <p style="margin:0 0 24px;color:#4a5568;line-height:1.6">
            Cliquez sur le bouton ci-dessous pour choisir un nouveau mot de passe. Ce lien est valable 30 minutes.
          </p>
          <a href="${resetUrl}" style="display:inline-block;background:#0a1538;color:white;text-decoration:none;padding:14px 32px;border-radius:10px;font-weight:700;font-size:15px">
            Choisir un nouveau mot de passe
          </a>
          <p style="margin:24px 0 0;color:#9ca3af;font-size:12.5px;line-height:1.6">
            Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail — votre mot de passe actuel reste inchangé.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
  });
}

// « Retrouver mon projet » (maquette CLI-05) : code à usage unique, valable
// 10 minutes, envoyé depuis noreply@ ; une réponse arrive au service client
// des particuliers (contact@getkoji.io).
export async function sendParticulierLoginCodeEmail({ email, name, code }) {
  const text = [
    `Bonjour${name ? ` ${name}` : ""},`,
    `Votre code pour retrouver votre projet sur Koji : ${code}`,
    "Il est valable 10 minutes et ne sert qu'une fois.",
    "Si vous n'avez rien demandé, ignorez cet e-mail : personne ne peut ouvrir votre compte sans ce code."
  ].join("\n");
  return sendMailVerbose({
    compte: true,
    to: email,
    replyTo: SUPPORT_INBOX_PARTICULIER,
    subject: `${code} · votre code Koji`,
    text,
    html: `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#F8F6F1;font-family:'DM Sans',Arial,sans-serif;color:#101529">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px">
    <tr><td align="center">
      <table width="480" cellpadding="0" cellspacing="0" style="background:#FFFFFF;border:1px solid #E6E2DA">
        <tr><td style="background:#101529;padding:22px 32px">
          <span style="font-size:18px;font-weight:700;color:#E7D8C5;letter-spacing:4px">KOJI</span>
        </td></tr>
        <tr><td style="padding:32px 32px 28px">
          <h1 style="margin:0 0 12px;font-family:'Shippori Mincho',Georgia,serif;font-size:22px;font-weight:600;color:#101529">Retrouver mon projet</h1>
          <p style="margin:0 0 20px;line-height:1.6">Voici votre code. Il est valable 10 minutes et ne sert qu'une fois.</p>
          <p style="margin:0 0 20px;font-size:32px;font-weight:700;letter-spacing:10px;color:#101529;background:#E7D8C5;padding:14px 18px;text-align:center">${code}</p>
          <p style="margin:0;color:#6B6A66;font-size:13px;line-height:1.6">Si vous n'avez rien demandé, ignorez cet e-mail : personne ne peut ouvrir votre compte sans ce code.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
  });
}

export async function sendParticulierVerificationEmail({ email, name, activationUrl }) {
  const text = [
    `Bonjour ${name || ""},`,
    "Bienvenue sur Koji !",
    "Confirmez votre e-mail pour activer votre compte et accéder à Radar des Chantiers :",
    activationUrl
  ].join("\n");
  return sendMailVerbose({
    compte: true,
    to: email,
    subject: "Confirmez votre compte Koji",
    text,
    html: `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:Inter,Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px">
    <tr><td align="center">
      <table width="480" cellpadding="0" cellspacing="0" style="background:white;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.08)">
        <tr><td style="background:linear-gradient(135deg,#1d74ff,#6a2fd0);padding:28px 36px;text-align:center">
          <span style="font-size:26px;font-weight:800;color:white;letter-spacing:2px">KOJI</span>
        </td></tr>
        <tr><td style="padding:36px 36px 32px">
          <h1 style="margin:0 0 12px;font-size:20px;color:#0a1538">Bienvenue sur Koji${name ? ", " + name : ""} !</h1>
          <p style="margin:0 0 24px;color:#4a5568;line-height:1.6">
            Confirmez votre e-mail pour activer votre compte et publier vos premières offres sur Radar des Chantiers.
          </p>
          <a href="${activationUrl}" style="display:inline-block;background:#0a1538;color:white;text-decoration:none;padding:14px 32px;border-radius:10px;font-weight:700;font-size:15px">
            Confirmer mon e-mail
          </a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
  });
}

// « Par e-mail aussi » (maquette CLI-06) : une notification du particulier,
// envoyée seulement s'il l'a activé dans Paramètres › Notifications. Contenu
// préparé par lib/notifications-particulier-envoi.js ; depuis noreply@, une
// réponse arrive au service client des particuliers (contact@getkoji.io).
export async function sendParticulierNotificationEmail({ to, subject, text, html }) {
  return sendMailVerbose({ compte: true, to, replyTo: SUPPORT_INBOX_PARTICULIER, subject, text, html });
}
