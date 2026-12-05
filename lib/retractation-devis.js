import { addHistory, readDb, writeDb } from "./db.js";
import { fixText } from "./text.js";
import { getSupabaseAdmin } from "./supabase.js";
import { mapQuote } from "./quote-mapping.js";
import { sendClientMessageEmail } from "./mailer.js";
import { notifRetractationEnregistree } from "./notifications-particulier.js";
import { notifierParticuliersDuDevis } from "./notifications-particulier-serveur.js";

// « Me rétracter » (maquette PRO-03.7) : le particulier annule le devis
// signé, sans motif, jusqu'à la fin du délai (inclus). Devis annulé, chantier
// retiré du planning, l'entreprise est prévenue avec le rappel du
// remboursement sous 14 jours. Un seul enregistrement pour le lien de
// signature et l'espace Koji Client : l'appelant a déjà vérifié la session
// et l'appartenance du devis.
// Renvoie { quote } (le devis à jour) ou { erreur, code }.
export async function retracterDevis(row, { origine = "lien" } = {}) {
  const quote = mapQuote(row);
  const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  if (quote.retracteLe || quote.signatureStatus === "Retracte") return { quote };
  if (quote.signatureStatus !== "Signe") return { erreur: "Ce devis n'est pas signé.", code: 409 };
  if (!quote.retractationJusquau) return { erreur: "Ce devis n'ouvre pas de droit de rétractation.", code: 409 };
  if (quote.retractationJusquau < jour) return { erreur: "Le délai de rétractation est terminé.", code: 409 };

  const supabase = getSupabaseAdmin();
  const now = new Date().toISOString();
  // signatureStatus « Retracte » (lot B, audit n° 20) : plus aucun écran ne
  // le prend pour un devis signé (lancement, acompte, factures).
  const web_extras = { ...(row.web_extras || {}), signatureStatus: "Retracte", retracteLe: now, cancelledAt: now, retractationOrigine: origine === "espace" ? "espace Koji Client" : "lien de signature" };
  const { data: updatedRow, error: updateError } = await supabase
    .from("quotes")
    .update({ status: "Annule", web_extras })
    .eq("id", quote.id)
    .select("*")
    .single();
  if (updateError || !updatedRow) return { erreur: "Rétractation impossible pour le moment.", code: 500 };
  const updated = mapQuote(updatedRow);

  if (updated.projectId) {
    await supabase.from("chantiers").update({ status: "Archive" }).eq("id", updated.projectId);
  }

  const db = await readDb();
  // Plus de paiement ni de planning sur ce devis (audit n° 24 et 42).
  const nettoyage = nettoyerApresRetractation(db, updated, now);
  const client = fixText(updated.signerName || updated.client || "Le client");
  db.notifications.unshift({
    id: `notif-retractation-${updated.id}-${Date.now()}`,
    userId: updated.userId || "",
    type: "quote.retracted",
    title: "Rétractation reçue",
    message: `${client} s'est rétracté du devis ${updated.quoteNumber}. Devis annulé, chantier retiré du planning. Remboursement des sommes versées à faire sous 14 jours.`,
    quoteId: updated.id,
    projectId: updated.projectId || "",
    actionUrl: `/devis?quote=${updated.id}`,
    actionLabel: "Voir le devis",
    read: false,
    createdAt: now
  });
  addHistory(db, {
    userId: updated.userId || "",
    type: "quote.retracted",
    label: `Rétractation du client : ${updated.quoteNumber}`,
    entityId: updated.id,
    entityType: "quote",
    meta: nettoyage
  });
  // Koji Client (audit 5, n° 67) : « Rétractation enregistrée » au
  // particulier, en plus de l'accusé par e-mail. Jamais bloquant.
  await notifierParticuliersDuDevis(db, updated, notifRetractationEnregistree(updated), { maintenant: now });
  await writeDb(db);

  // E-mail à l'entreprise : uniquement l'adresse de CE compte (jamais un
  // repli sur un autre utilisateur).
  const owner = (db.users || []).find((u) => u.id && u.id === updated.userId);
  const emailEntreprise = updated.company?.email || owner?.business?.emailPro || owner?.email || "";
  if (emailEntreprise) {
    const le = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" }).format(new Date(now));
    await sendClientMessageEmail({
      to: emailEntreprise,
      subject: `Rétractation reçue · devis ${updated.quoteNumber}`,
      message: [
        "Bonjour,",
        "",
        `${client} s'est rétracté le ${le} du devis ${updated.quoteNumber}, dans le délai légal.`,
        "Le devis est annulé et le chantier retiré du planning.",
        "Les sommes déjà versées sont à rembourser au plus tard 14 jours après cette date.",
        "",
        "Koji"
      ].join("\n"),
      replyTo: updated.clientEmail || undefined
    }).catch(() => null);
  }

  // Accusé de réception au client (audit n° 41), sur support durable.
  await envoyerAccuseRetractation(updated, { now }).catch(() => null);

  return { quote: updated };
}

/**
 * Nettoyage d'un devis rétracté dans l'état partagé (règles pures, testées) :
 * échéances de paiement annulées, factures en brouillon du devis annulées,
 * tâches pas encore faites retirées du planning. Les factures déjà émises
 * restent (un avoir se fait à la main). Renvoie les compteurs.
 */
export function nettoyerApresRetractation(db, quote, now = new Date().toISOString()) {
  let echeances = 0;
  let brouillons = 0;
  let taches = 0;
  for (const p of Array.isArray(db.chantierPaiements) ? db.chantierPaiements : []) {
    if (p.quoteId === quote.id && p.status === "pending") {
      p.status = "annule";
      p.annuleLe = now;
      p.motif = "retractation";
      echeances += 1;
    }
  }
  for (const f of Array.isArray(db.invoices) ? db.invoices : []) {
    if (f.quoteId === quote.id && f.status === "Brouillon" && !f.archived) {
      f.status = "Annulee";
      f.updatedAt = now;
      f.motifAnnulation = "retractation";
      brouillons += 1;
    }
  }
  if (Array.isArray(db.tasks)) {
    const avant = db.tasks.length;
    db.tasks = db.tasks.filter((t) => !(t.quoteId === quote.id && !t.done && !["Terminee", "Terminée", "Fait"].includes(t.status)));
    taches = avant - db.tasks.length;
  }
  return { echeances, brouillons, taches };
}

/**
 * Texte de l'accusé de réception envoyé au client. Formulation factuelle,
 * à faire valider par l'avocat (audit, éléments juridiques n° 3).
 */
export function messageAccuseRetractation(q = {}, { now = new Date().toISOString() } = {}) {
  const le = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(now));
  const entreprise = fixText(q.company?.name || "l'entreprise");
  return {
    subject: `Votre rétractation est enregistrée · devis ${q.quoteNumber || ""}`.trim(),
    message: [
      `Bonjour ${fixText(q.signerName || q.client || "")},`.replace(" ,", ","),
      "",
      `Nous accusons réception de votre rétractation du devis ${q.quoteNumber || ""} de ${entreprise}, enregistrée le ${le}.`,
      "Le devis est annulé. Les sommes que vous avez versées doivent vous être remboursées au plus tard 14 jours après cette date.",
      "",
      "Koji"
    ].join("\n")
  };
}

// Envoi de l'accusé (adresse du signataire, sinon celle du devis).
export async function envoyerAccuseRetractation(q = {}, { now = new Date().toISOString(), envoyer = sendClientMessageEmail } = {}) {
  const to = String(q.signerEmail || q.clientEmail || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { envoye: false };
  const { subject, message } = messageAccuseRetractation(q, { now });
  const r = await envoyer({ to, subject, message, replyTo: q.company?.email || undefined });
  return { envoye: Boolean(r?.ok) };
}
