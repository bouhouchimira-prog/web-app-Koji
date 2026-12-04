import { badRequest, ok } from "../../../../lib/http";
import { getAuth, getVerifiedUserId } from "../../../../lib/server-auth";
import { fixText } from "../../../../lib/text";
import { sendQuoteToClientEmail } from "../../../../lib/mailer";
import { nomFichierDevis } from "../../../../lib/devis-envoi";
import { devisCompte, premierEnvoi } from "../../../../lib/droits";
import { refusDocument } from "../../../../lib/droits-serveur";
import { pdfDevisServeur } from "../../../../lib/devis-pdf-serveur";
import { creerAccesSignature, origineDeRequete } from "../../../../lib/acces-signature";
import { figerVersion } from "../../../../lib/devis-fige.js";
import { cgvPourEnvoi } from "../../../../lib/compte-serveur";
import { readDb, writeDb } from "../../../../lib/db";
import { mapQuote } from "../../../../lib/quote-mapping";
import { notifDevisEnvoye } from "../../../../lib/notifications-particulier";
import { notifierParticuliersDuDevis } from "../../../../lib/notifications-particulier-serveur";
import { getSupabaseAdmin } from "../../../../lib/supabase";

// Envoyer le devis depuis l'app Koji Pro (maquette PRO-03.2). Les devis de
// l'app rangent leurs lignes dans quote_rooms / quote_tasks (pas dans
// `items` comme le site) ; sans PDF de l'app, le serveur fait celui du site.
//
// Accès de signature (lot A1, 1er déc. 2026) : exactement celui d'un devis
// envoyé du site (lib/acces-signature.js) — identifiant Koji-XXXXXX, mot de
// passe provisoire dont seule l'empreinte est enregistrée, jeton, lien
// /signature/login, 30 jours. L'app n'envoie ni lien ni mot de passe : le
// serveur les crée ici, les met dans l'e-mail et les rend une seule fois
// dans la réponse (pour le SMS ouvert sur le téléphone de l'artisan). Les
// anciennes colonnes de l'app (access_password en clair, metadata.signature_url
// qui menait à une page vide) sont vidées au passage.
// Le devis passe « Envoyé », e-mail ou non.
const PDF_MAX = 8 * 1024 * 1024;
const emailValide = (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || "").trim()) ? String(v).trim() : "");

// PDF du devis tel que /api/quotes/[id]/documents le fabrique, ou null.
async function pdfDuSite(request, id, token) {
  try {
    const origine = new URL(request.url).origin;
    const reponse = await fetch(`${origine}/api/quotes/${encodeURIComponent(id)}/documents?type=quote&format=pdf`, {
      headers: { authorization: `Bearer ${token}` }
    });
    if (!reponse.ok) return null;
    const pdf = Buffer.from(await reponse.arrayBuffer());
    return pdf.length > 4 && pdf.subarray(0, 4).toString("latin1") === "%PDF" ? pdf : null;
  } catch {
    return null;
  }
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const auth = getAuth(request, body);
  if (!auth) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const userId = await getVerifiedUserId(request, body);
  if (!userId) return badRequest("Session expirée. Reconnectez-vous.", 401);

  const id = String(body.quoteId || "").trim();
  if (!id) return badRequest("Devis manquant.");
  const { data: row, error } = await auth.supabase
    .from("quotes")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return badRequest("Devis introuvable.", 500);
  if (!row) return badRequest("Devis introuvable.", 404);

  const extras = row.web_extras || {};
  // Lot B (audit n° 9) : un devis signé (ou rétracté) ne se renvoie plus,
  // sans contournement ; toute modification passe par un avenant.
  if (extras.signatureStatus === "Signe" || extras.signatureStatus === "Retracte" || extras.retracteLe || ["Signe", "accepte"].includes(row.status)) {
    return badRequest("Ce devis est signé : il ne se renvoie plus. Toute modification passe par un avenant.", 409);
  }

  const { data: profil } = await auth.supabase.from("users").select("email, business_info").eq("id", userId).maybeSingle();
  // Limite de documents de Start et Standard (propositions d'Imed) : un
  // devis compte à son premier envoi ; un renvoi et une réponse au Radar ne
  // comptent pas.
  const devisCourant = { id, sentAt: extras.sentAt, premierEnvoiLe: extras.premierEnvoiLe, chantierOffreId: extras.chantierOffreId, internalOnly: extras.internalOnly };
  if (!premierEnvoi(devisCourant)) {
    const refus = await refusDocument(userId, { sans: { devis: id }, koji: !devisCompte(devisCourant) });
    if (refus) return refus;
  }

  // eslint-disable-next-line no-unused-vars
  const { signature_url: _lienMort, ...metadata } = row.metadata || {};
  const client = metadata.client || {};
  const adresse = emailValide(body.to || client.email);
  const telephone = fixText(String(body.telephone || client.phone || "")).trim();
  const kojiClient = body.kojiClient !== false;
  const numero = metadata.quoteNumber || row.reference || "";
  const envoyerEmail = body.envoyerEmail === true;

  // Contrôles avant toute écriture.
  let pdfApp = null;
  if (envoyerEmail) {
    if (!adresse) return badRequest("E-mail du client manquant.");
    const pdf = Buffer.from(String(body.pdfBase64 || ""), "base64");
    if (pdf.length > PDF_MAX) return badRequest("PDF trop lourd.");
    pdfApp = pdf.length > 4 && pdf.subarray(0, 4).toString("latin1") === "%PDF" ? pdf : null;
  }

  const now = new Date().toISOString();
  // Même identifiant, nouveau mot de passe ; nouvelle version = nouveau
  // jeton, donc nouveau lien (PRO-03.6, lot B) : les accès envoyés avant ne
  // marchent plus. Accès jusqu'à la fin de validité du devis.
  const { access, password, champs } = creerAccesSignature({
    quote: extras,
    email: adresse.toLowerCase(),
    phone: telephone,
    origin: origineDeRequete(request),
    now,
    validityDays: Number(metadata.validity) || 30,
    nouveauJeton: Boolean(extras.sentAt)
  });

  const versions = Number.parseInt(extras.versionNumber || "001", 10) || 1;
  // Instantané de la version envoyée (PRO-03.6), comme les devis du site :
  // les lignes viennent de l'app (quote_tasks), les montants aussi.
  const numeroVersion = String(extras.sentAt ? versions + 1 : versions).padStart(3, "0");
  const lignes = (Array.isArray(body.lignes) ? body.lignes : []).slice(0, 500).map((l) => ({
    id: String(l?.id || "").slice(0, 120),
    label: fixText(String(l?.label || "Ligne")).slice(0, 300),
    room: fixText(String(l?.room || "")).slice(0, 120),
    quantity: Number(l?.quantity) || 0,
    unit: String(l?.unit || "").slice(0, 20),
    totalHt: Math.round((Number(l?.totalHt) || 0) * 100) / 100
  }));
  const instantane = { number: numeroVersion, sentAt: now, totalHt: Number(body.totalHt) || 0, totalTtc: Number(body.totalTtc) || 0, lines: lignes };
  const versionsEnvoyees = [...(Array.isArray(extras.versions) ? extras.versions : []).filter((v) => v.number !== numeroVersion), instantane].slice(-10);
  // Version envoyée figée (lot B, lib/devis-fige.js) : lignes de l'app lues
  // dans quote_rooms / quote_tasks, totaux et conditions de la ligne.
  const versionFigee = await figerVersion(getSupabaseAdmin(), { ...row, metadata, web_extras: { ...extras, versionNumber: numeroVersion } }, { numero: numeroVersion, now });
  // L'accès est enregistré AVANT l'e-mail : le client ne reçoit jamais un
  // mot de passe que Koji ne connaît pas.
  const { error: majErreur } = await auth.supabase
    .from("quotes")
    .update({
      status: "Envoye",
      access_password: null,
      metadata: { ...metadata, client: { ...client, ...(adresse ? { email: adresse } : {}), ...(telephone ? { phone: telephone } : {}) } },
      web_extras: {
        ...extras,
        ...champs,
        premierEnvoiLe: extras.premierEnvoiLe || extras.sentAt || now,
        sentAt: now,
        viewedAt: "",
        signatureStatus: "En attente",
        signatureProvider: "koji-signature",
        envoi: { kojiClient, email: envoyerEmail, sms: body.sms === true },
        versionNumber: numeroVersion,
        versionEnvoyee: versionFigee,
        brouillonEcarte: null,
        ...(lignes.length ? { versions: versionsEnvoyees } : {})
      },
      updated_at: now
    })
    .eq("id", id)
    .eq("user_id", userId);
  if (majErreur) return badRequest("Le devis n'a pas pu être marqué envoyé.", 500);

  let emailSent = null;
  let emailError = "";
  if (envoyerEmail) {
    // Sans PDF de l'app, le serveur joint celui du site, le même que
    // l'aperçu de l'app et que l'envoi depuis le site (route des documents :
    // chantier, coordonnées masquées d'une demande Radar ; audit 5, n° 7).
    const pdfJoint = pdfApp || await pdfDuSite(request, id, auth.token) || await pdfDevisServeur(row).catch(() => null);
    const replyTo = emailValide(metadata.company?.email) || emailValide(profil?.email) || undefined;
    // CGV jointes, comme depuis le site (audit n° 6).
    const cgv = await cgvPourEnvoi(auth.supabase, userId).catch(() => null);
    const resultat = await sendQuoteToClientEmail({
      extraPdfs: cgv ? [cgv] : [],
      to: adresse,
      subject: fixText(body.subject || `Devis ${numero}`),
      message: fixText(body.message || ""),
      quoteNumber: numero,
      pdfBuffer: pdfJoint,
      pdfFilename: nomFichierDevis(numero, client.name),
      signatureUrl: access.loginUrl,
      identifier: access.identifier,
      password,
      includePdf: Boolean(pdfJoint),
      includeSignatureLink: kojiClient,
      includeCredentials: kojiClient,
      entreprise: fixText(metadata.company?.name || ""),
      jusquau: access.expiresAt,
      replyTo
    }).catch((err) => ({ ok: false, error: err.message }));
    emailSent = Boolean(resultat?.ok);
    emailError = resultat?.ok ? "" : resultat?.error || "L'e-mail n'est pas parti.";
  }

  // Koji Client (audit n° 8) : le particulier qui a un compte voit le devis
  // à signer, ou la nouvelle version, dans ses notifications.
  try {
    const { data: envoye } = await auth.supabase.from("quotes").select("*").eq("id", id).maybeSingle();
    if (envoye) {
      const db = await readDb();
      const devis = mapQuote(envoye);
      const ajoutees = await notifierParticuliersDuDevis(db, devis, notifDevisEnvoye(devis, { nouvelleVersion: Boolean(extras.sentAt) }), {
        remplace: (n) => n.quoteId === devis.id && String(n.type || "").startsWith("devis."),
        maintenant: now
      });
      if (ajoutees) await writeDb(db).catch(() => null);
    }
  } catch {
    // La notification ne bloque jamais l'envoi.
  }

  return ok({
    ok: true,
    sentAt: now,
    emailSent,
    emailError,
    // Pour le SMS ouvert sur le téléphone de l'artisan : seule fois où le
    // mot de passe est lisible, il n'est enregistré nulle part.
    signature: kojiClient
      ? { lien: access.loginUrl, identifiant: access.identifier, motDePasse: password }
      : null
  });
}
