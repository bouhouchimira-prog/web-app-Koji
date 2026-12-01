import { getSupabaseAdmin } from "./supabase";
import { mapQuote } from "./quote-mapping";
import { makeToken } from "./db";
import { sendClientMessageEmail, sendInvoiceReminderEmail } from "./mailer";
import { liensSignature } from "./acces-signature";
import { loadInvoiceContext } from "./invoice-context";
import { buildInvoicePdf, invoiceDocumentFilename } from "./document-generator";
import { avecProfil } from "./document-profil.js";
import { passerAcomptesProgrammes } from "./acompte-programme.js";
import { messageRelanceAuto, relanceAutoDue } from "./relances-devis.js";

// Tâche quotidienne (app/api/cron/relances), lot B : les vrais envois des
// règles pures de lib/acompte-programme.js et lib/relances-devis.js.

const jourParis = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

export function passerAcomptesProgrammesServeur(db) {
  return passerAcomptesProgrammes(db, {
    aujourdhui: jourParis(),
    contexte: loadInvoiceContext,
    envoyer: sendInvoiceReminderEmail,
    pdf: buildInvoicePdf,
    nomPdf: invoiceDocumentFilename,
    preparer: avecProfil,
    nouvelId: () => makeToken("notif")
  });
}

export async function passerRelancesDevisServeur(db, { envoyer = sendClientMessageEmail, maxEnvois = 100 } = {}) {
  const fait = { envoyees: [], erreurs: [] };
  const comptes = Object.entries(db.relancesDevisAuto || {}).filter(([, r]) => r?.actif).map(([id]) => id);
  if (!comptes.length) return fait;
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from("quotes").select("*").in("user_id", comptes).eq("status", "Envoye");
  if (error) throw new Error(error.message);
  const aujourdhui = jourParis();
  for (const row of data || []) {
    if (fait.envoyees.length >= maxEnvois) break;
    const q = mapQuote(row);
    if (!relanceAutoDue(q, aujourdhui)) continue;
    const now = new Date().toISOString();
    const lien = liensSignature({ origin: "", signatureToken: q.signatureToken, identifier: q.signatureAccessIdentifier }).signatureUrl;
    const { subject, message } = messageRelanceAuto(q, { entreprise: q.company?.name || "", lien });
    const r = await envoyer({ to: q.clientEmail, subject, message, replyTo: q.company?.email || undefined }).catch(() => ({ ok: false }));
    if (!r?.ok) {
      fait.erreurs.push(q.id);
      continue;
    }
    const relances = [...(Array.isArray(row.web_extras?.relances) ? row.web_extras.relances : []), { le: now, canal: "email", auto: true }];
    await supabase.from("quotes").update({ web_extras: { ...(row.web_extras || {}), relances } }).eq("id", row.id);
    db.notifications = db.notifications || [];
    db.notifications.unshift({
      id: makeToken("notif"),
      userId: q.userId,
      type: "quote.relance.auto",
      title: `Devis ${q.quoteNumber} relancé`,
      message: `Sans réponse depuis 7 jours : Koji a relancé ${q.client || "le client"} par e-mail.`,
      quoteId: q.id,
      actionUrl: `/devis?id=${q.id}`,
      actionLabel: "Voir le devis",
      read: false,
      createdAt: now
    });
    fait.envoyees.push(q.id);
  }
  return fait;
}
