import { blocageAcompte, estRetracte } from "./signature-lieu.js";

// Facture d'acompte « programmée » (maquettes PRO-03.4 et PRO-03.7, audit du
// 1er déc. 2026 n° 23 ; lot B). Tant que l'acompte est bloqué (signé au
// domicile : 7 jours ; en ligne : délai de rétractation sans démarrage
// anticipé), l'entreprise prépare la facture et la programme : la tâche
// quotidienne l'envoie le premier jour permis, au matin. Une rétractation
// annule l'envoi. Règles pures ; l'envoi, le contexte et le PDF sont fournis
// par l'appelant (simulés dans les tests).

/** Programmation demandée par l'entreprise : "" si permise, sinon pourquoi. */
export function refusProgrammation(invoice = {}, quote = {}, { aujourdhui, to = "", message = "" } = {}) {
  if (invoice.status !== "Brouillon" || invoice.kind === "avoir") return "Seule une facture en brouillon se programme.";
  if (!quote) return "Devis introuvable.";
  if (estRetracte(quote)) return blocageAcompte(quote, aujourdhui);
  if (!blocageAcompte(quote, aujourdhui)) return "L'acompte peut déjà partir : envoyez-le maintenant.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(to).trim())) return "Ajoute l'e-mail du client pour programmer l'envoi.";
  if (!String(message).trim()) return "Le message au client est vide.";
  return "";
}

export function programmation(quote = {}, { to, message, now = new Date().toISOString() } = {}) {
  return { le: String(quote.acompteAPartirDu || "").slice(0, 10), to: String(to).trim(), message: String(message).trim().slice(0, 4000), programmeLe: now };
}

/** Factures programmées dont le jour est venu. */
export const programmeesDues = (db, aujourdhui) => (db.invoices || []).filter((f) => f.status === "Brouillon" && f.envoiProgramme?.le && f.envoiProgramme.le <= aujourdhui && !f.archived);

/**
 * Passe quotidienne. Renvoie { envoyees, annulees, erreurs } (ids).
 * deps : contexte(invoice) → { quote, project } ; envoyer(mail) → { ok } ;
 * pdf({ invoice, quote, project, db }) ; nomPdf(invoice) ; preparer(db, userId).
 */
export async function passerAcomptesProgrammes(db, { aujourdhui, now = new Date().toISOString(), contexte, envoyer, pdf, nomPdf, preparer = async () => {}, nouvelId = () => `notif-${Date.now()}` } = {}) {
  const fait = { envoyees: [], annulees: [], erreurs: [] };
  for (const invoice of programmeesDues(db, aujourdhui)) {
    try {
      const { quote, project } = await contexte(invoice);
      if (quote && estRetracte(quote)) {
        invoice.envoiProgramme = null;
        invoice.status = "Annulee";
        invoice.motifAnnulation = "retractation";
        invoice.updatedAt = now;
        fait.annulees.push(invoice.id);
        continue;
      }
      if (quote && blocageAcompte(quote, aujourdhui)) continue;
      const { to, message } = invoice.envoiProgramme;
      await preparer(db, invoice.userId);
      invoice.status = "Emise";
      invoice.issuedAt = now;
      // Compte dans la limite de Start du mois d'émission (note v3, lot 2).
      invoice.emiseLe = invoice.emiseLe || now;
      const r = await envoyer({
        to,
        subject: `Facture d'acompte ${invoice.invoiceNumber}${invoice.quoteNumber ? ` · devis ${invoice.quoteNumber}` : ""}`,
        message,
        replyTo: quote?.company?.email || undefined,
        pdfBuffer: pdf({ invoice, quote, project, db }),
        pdfFilename: nomPdf(invoice)
      });
      if (!r?.ok) {
        invoice.status = "Brouillon";
        invoice.issuedAt = "";
        fait.erreurs.push(invoice.id);
        continue;
      }
      invoice.sentAt = now;
      invoice.sentTo = to;
      invoice.clientEmail = to;
      invoice.envoiProgramme = { ...invoice.envoiProgramme, envoyeLe: now };
      invoice.updatedAt = now;
      db.notifications = db.notifications || [];
      db.notifications.unshift({
        id: nouvelId(),
        userId: invoice.userId,
        type: "facture.acompte.envoyee",
        title: `Facture d'acompte envoyée · ${invoice.client || "client"}`,
        message: `La facture ${invoice.invoiceNumber} programmée est partie ce matin à ${to}.`,
        actionUrl: "/facturation",
        actionLabel: "Voir les factures",
        read: false,
        createdAt: now
      });
      fait.envoyees.push(invoice.id);
    } catch {
      fait.erreurs.push(invoice.id);
    }
  }
  return fait;
}
