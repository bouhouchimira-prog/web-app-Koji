import { badRequest, ok } from "../../../../lib/http";
import { getAuth, getVerifiedUserId } from "../../../../lib/server-auth";
import { fixText } from "../../../../lib/text";
import { sendClientMessageEmail } from "../../../../lib/mailer";
import { nomFichierDevis } from "../../../../lib/devis-envoi";
import { acompteAPartirDu, consentementsSurPlace, finRetractation } from "../../../../lib/signature-lieu";
import { estTauxReduit } from "../../../../lib/tva";
import { pdfDevisServeur } from "../../../../lib/devis-pdf-serveur";
import { addHistory, readDb, writeDb } from "../../../../lib/db";
import { mapQuote } from "../../../../lib/quote-mapping";
import { ensureChantierForQuote, generateTasksForSignedQuote } from "../../../../lib/quote-projects";
import { createPaiementEcheancesForQuote } from "../../../../lib/chantier-paiements";
import { recordEstimationAccuracy } from "../../../../lib/estimation-accuracy";
import { preuveDeRequete } from "../../../../lib/signature-devis";
import { figerVersion } from "../../../../lib/devis-fige.js";
import { conserverExemplaire } from "../../../../lib/exemplaire-signe.js";
import { getSupabaseAdmin } from "../../../../lib/supabase";
import { notifDevisSigne } from "../../../../lib/notifications-particulier";
import { notifierParticuliersDuDevis } from "../../../../lib/notifications-particulier-serveur";

// Faire signer sur place depuis l'app Koji Pro (maquette PRO-03.7). Les
// devis de l'app gardent leurs lignes dans quote_rooms / quote_tasks : on
// ne passe donc jamais par PATCH /api/quotes (quoteToRow écraserait la
// metadata). Même enregistrement que koji-signature (status « accepte »,
// signed_at, signature_data) et, dans web_extras, ce que le site lit :
// lieu, cases cochées par le client et horodatées, fin du délai de
// rétractation, acompte bloqué, démarrage demandé. Exemplaire du client par
// e-mail (PDF fait par l'app) s'il l'a demandé.
const PDF_MAX = 8 * 1024 * 1024;
const emailValide = (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || "").trim()) ? String(v).trim() : "");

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
  if (row.signed_at || extras.signatureStatus === "Signe" || String(row.status || "").toLowerCase() === "accepte") {
    return badRequest("Ce devis est déjà signé.", 409);
  }

  const image = String(body.signature || "");
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image) || image.length > 400000) return badRequest("La signature du client manque.");
  const lieu = body.lieu === "locaux" ? "locaux" : "domicile";
  const metadata = row.metadata || {};
  const recap = metadata.recap || {};
  const clientTva = String(recap.tva?.client || "");
  const clientType = extras.clientType === "societe" || ["entreprise", "sous-traitance"].includes(clientTva) ? "societe" : "particulier";
  const taux = extras.vatRate != null ? Number(extras.vatRate) : recap.tvaRate != null ? Number(recap.tvaRate) : Number(row.tva_rate ?? 20);
  const reduit = recap.autoliquidation !== true && extras.autoliquidation !== true && estTauxReduit(taux);
  const c = body.consentements && typeof body.consentements === "object" ? body.consentements : {};
  if (reduit && !c.mentionTva) return badRequest("Pour la TVA à taux réduit, le client doit certifier la mention avant de signer.");

  const now = new Date().toISOString();
  const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date(now));
  // Heure du serveur à la réception (audit n° 35), celle de l'appareil à côté.
  const consentements = consentementsSurPlace(c, now);
  const debut = String(body.debut || metadata.travauxStart || "").slice(0, 10);
  // Version signée (lot B) : la ligne telle que l'entreprise l'a montrée.
  const versionNumero = extras.versionNumber || "001";
  const signee = await figerVersion(getSupabaseAdmin(), row, { numero: versionNumero, now });
  const signes = {
    signatureStatus: "Signe",
    signatureProvider: "sur-place",
    signatureLieu: lieu,
    signerName: fixText(String(body.signerName || metadata.client?.name || "Client")).slice(0, 120),
    signedAt: now,
    consentements,
    retractationJusquau: finRetractation(jour, lieu, clientType),
    acompteAPartirDu: acompteAPartirDu(jour, lieu, clientType),
    demarrageDemande: consentements.demandeExpresse && /^\d{4}-\d{2}-\d{2}$/.test(debut) ? debut : "",
    ...(reduit ? { mentionTva: true, mentionTvaLe: consentements.mentionTva } : {}),
    // Preuve (audit n° 36) : heure du serveur, adresse et appareil de
    // l'entreprise sur lequel le client a signé.
    preuveSignature: { ...preuveDeRequete(request.headers, now), origine: "sur place, appareil de l'entreprise" },
    signatureImage: image,
    versionEnvoyee: signee,
    versionSignee: { numero: signee.numero, empreinte: signee.empreinte, envoyeeLe: signee.envoyeeLe, signeeLe: now, confirmeeParLeClient: true }
  };
  const { error: majErreur } = await auth.supabase
    .from("quotes")
    .update({ status: "accepte", signed_at: now, signature_data: image, web_extras: { ...extras, ...signes }, updated_at: now })
    .eq("id", id)
    .eq("user_id", userId);
  if (majErreur) return badRequest("La signature n'a pas pu être enregistrée.", 500);

  // Mêmes suites qu'une signature sur le site (audit n° 18) : chantier,
  // tâches, échéances, notification et historique.
  let signeRow = { ...row, status: "accepte", signed_at: now, signature_data: image, web_extras: { ...extras, ...signes } };
  try {
    const quote = mapQuote(signeRow);
    const projectId = await ensureChantierForQuote(auth.supabase, quote, now);
    if (projectId) {
      quote.projectId = projectId;
      if (projectId !== row.chantier_id) await auth.supabase.from("quotes").update({ chantier_id: projectId }).eq("id", id).eq("user_id", userId);
      await auth.supabase.from("chantiers").update({ status: "Signe" }).eq("id", projectId);
      signeRow = { ...signeRow, chantier_id: projectId };
    }
    const db = await readDb();
    generateTasksForSignedQuote(db, quote, now);
    createPaiementEcheancesForQuote(db, quote, now);
    recordEstimationAccuracy(db, quote, now);
    db.notifications.unshift({
      id: `notif-quote-signed-${id}-${Date.now()}`,
      userId,
      type: "quote.signed",
      title: "Devis signé",
      message: `Votre devis N° : ${quote.quoteNumber} a été signé sur place par ${signes.signerName}.`,
      quoteId: id,
      projectId: projectId || "",
      actionUrl: `/devis?id=${id}`,
      actionLabel: "Voir le devis",
      read: false,
      createdAt: now
    });
    addHistory(db, { userId, type: "quote.signer-sur-place", label: `Devis signé sur place : ${quote.quoteNumber}`, entityId: id, entityType: "quote", meta: { lieu, origine: "app Koji Pro" } });
    // Koji Client (audit 5, n° 67) : « Devis signé », confirmation au particulier.
    await notifierParticuliersDuDevis(db, quote, notifDevisSigne(quote), {
      maintenant: now,
      remplace: (n) => ["devis.a_signer", "devis.nouvelle_version", "devis.expiration"].includes(n.type) && n.quoteId === id
    });
    await writeDb(db);
  } catch {
    // La signature est enregistrée ; les suites se rattrapent au lancement.
  }

  // Exemplaire signé (lot B) : le PDF remis au client (celui de l'app s'il
  // est joint, sinon celui du serveur), conservé avec son empreinte.
  const pdfApp = Buffer.from(String(body.pdfBase64 || ""), "base64");
  const pdfValide = pdfApp.length > 4 && pdfApp.length <= PDF_MAX && pdfApp.subarray(0, 4).toString("latin1") === "%PDF";
  // Sans PDF de l'app, le serveur fait le devis signé au gabarit Pro (PRO-25).
  let pdfJoint = pdfValide ? pdfApp : await pdfDevisServeur(signeRow, { signatureImage: image }).catch(() => null);
  if (pdfJoint) {
    try {
      const conserve = await conserverExemplaire(getSupabaseAdmin(), { pdf: pdfJoint, userId, quoteId: id, numero: versionNumero, le: now });
      pdfJoint = conserve.pdf;
      await auth.supabase.from("quotes").update({ web_extras: { ...extras, ...signes, exemplaireSigne: { ...conserve.exemplaire, source: pdfValide ? "app" : "serveur" } } }).eq("id", id).eq("user_id", userId);
    } catch {
      // L'instantané signé (versionSignee) reste la référence.
    }
  }

  // Exemplaire du client : par e-mail s'il a coché la case (avec
  // l'information et le formulaire de rétractation).
  let exemplaire = null;
  const adresse = emailValide(metadata.client?.email);
  if (consentements.exemplaireEmail && adresse) {
    const numero = metadata.quoteNumber || row.reference || "";
    const le = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" }).format(new Date(now));
    const resultat = await sendClientMessageEmail({
      to: adresse,
      subject: `Votre devis signé ${numero}`.trim(),
      message: [
        `Bonjour ${signes.signerName},`,
        "",
        `Voici votre exemplaire du devis ${numero}, signé le ${le}.`,
        signes.retractationJusquau ? "Vous y trouverez l'information sur votre droit de rétractation et le formulaire à utiliser si vous souhaitez annuler." : "",
        "",
        fixText(metadata.company?.name || "")
      ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n").trim(),
      replyTo: emailValide(metadata.company?.email) || undefined,
      attachments: pdfJoint ? [{ filename: nomFichierDevis(numero, metadata.client?.name), content: pdfJoint, contentType: "application/pdf" }] : undefined
    }).catch((err) => ({ ok: false, error: err.message }));
    exemplaire = { email: Boolean(resultat?.ok), erreur: resultat?.ok ? "" : resultat?.error || "L'e-mail n'est pas parti." };
  }

  // eslint-disable-next-line no-unused-vars
  const { versionEnvoyee: _v, signatureImage: _i, ...reponse } = signes;
  return ok({ ok: true, ...reponse, exemplaire });
}
