import { badRequest, ok } from "../../../lib/http";
import { ADMIN_SCOPE, addHistory, findScopedIndex, getUserScope, readDb, resolveUserId, scopedItems, writeDb } from "../../../lib/db";
import { fixObjectText, fixText } from "../../../lib/text";
import { getSupabaseAdmin } from "../../../lib/supabase";
import { mapQuote } from "../../../lib/quote-mapping";
import { loadInvoiceContext } from "../../../lib/invoice-context";
import { buildInvoicePdf, buildRecuPdf, invoiceDocumentFilename, recuFilename } from "../../../lib/document-generator";
import { ajouterPaiement, encaisse, resteDu } from "../../../lib/encaissements";
import { sendInvoiceReminderEmail } from "../../../lib/mailer";
import { demanderAvis } from "../../../lib/avis-serveur";
import { calculerSituation } from "../../../lib/situation-travaux";
import { computeQuoteItem } from "../../../lib/quote-calculations";
import { avecProfil } from "../../../lib/document-profil.js";
import { notifFactureEmise, notifPaiementRecu } from "../../../lib/notifications-particulier";
import { blocageAcompte, estRetracte } from "../../../lib/signature-lieu";
import { programmation, refusProgrammation } from "../../../lib/acompte-programme";
import { notifierParticuliersDuDevis } from "../../../lib/notifications-particulier-serveur";
import { estDevisKoji, refusDocument } from "../../../lib/droits-serveur";

// Quotes/chantiers now live in Supabase; invoices stay local for now (not yet
// shared with the mobile app), so this fetches the two via the service_role
// key just to validate/read them, same shape as the old local-JSON lookup.
function mapChantierLite(row) {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.reference || "Chantier",
    client: row.client_email ? row.client_email.split("@")[0] : "Client",
    clientEmail: row.client_email || "",
    budgetHt: 0
  };
}

const ACTIVE_INVOICE_STATUSES = new Set(["Brouillon", "Emise", "Payee"]);
const EMISES = new Set(["Emise", "Payee"]);

// Limite de documents de Start et Standard (propositions d'Imed) : une
// facture compte à son émission, acompte compris ; celle d'un chantier
// trouvé sur Koji jamais. Refus 402 ou null.
async function refusFactureStart(db, ownerId, { factureId = "", quoteId = "" } = {}) {
  return refusDocument(ownerId, { db, sans: { facture: factureId }, koji: await estDevisKoji(quoteId) });
}
const CREDIT_REASONS = new Set(["erreur", "retractation", "geste", "annulation"]);
const REMINDER_LEVELS = new Set(["aimable", "ferme", "demeure"]);
const REMINDER_LABELS = { aimable: "Rappel", ferme: "Relance" };

function toAmount(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : 0;
}

function quoteTotal(quote, project) {
  return toAmount(quote?.totalTtc || quote?.totalHt || project?.budgetHt || 0);
}

function normalizeInvoice(invoice) {
  return {
    ...fixObjectText(invoice),
    amountTtc: toAmount(invoice.amountTtc),
    totalQuoteTtc: toAmount(invoice.totalQuoteTtc),
    alreadyInvoicedBefore: toAmount(invoice.alreadyInvoicedBefore),
    remainingAfter: toAmount(invoice.remainingAfter),
    percent: toAmount(invoice.percent)
  };
}

function activeInvoicesFor(db, quoteId, projectId, userId) {
  return scopedItems(db.invoices, userId).filter((invoice) => {
    const sameQuote = quoteId && invoice.quoteId === quoteId;
    const sameProject = projectId && invoice.projectId === projectId;
    return (sameQuote || sameProject) && ACTIVE_INVOICE_STATUSES.has(invoice.status);
  });
}

// Avenants signés : ils s'ajoutent aux travaux à facturer (facture de solde,
// PRO-02.4), sinon le solde d'un chantier avec avenant dépasserait le reste.
function signedAvenantsTtc(db, quote) {
  if (!quote?.id) return 0;
  return (db.avenants || [])
    .filter((avenant) => avenant.quoteId === quote.id && avenant.status === "Signe")
    .reduce((sum, avenant) => sum + Number(avenant.totalTtcDelta || 0), 0);
}

function buildBillingSummary(db, quote, project, userId) {
  const totalQuoteTtc = toAmount(quoteTotal(quote, project) + signedAvenantsTtc(db, quote));
  const invoices = activeInvoicesFor(db, quote?.id, project?.id, userId);
  const alreadyInvoiced = toAmount(invoices.reduce((sum, invoice) => sum + Number(invoice.amountTtc || 0), 0));
  const remaining = toAmount(Math.max(0, totalQuoteTtc - alreadyInvoiced));
  return {
    totalQuoteTtc,
    alreadyInvoiced,
    remaining,
    status: totalQuoteTtc <= 0
      ? "A definir"
      : remaining <= 0.01
        ? "Soldee"
        : alreadyInvoiced > 0
          ? "Partielle"
          : "A facturer"
  };
}

function amountFromMode(body, summary) {
  const mode = body.amountMode || "fixed";
  if (mode === "remaining") return summary.remaining;
  if (mode === "percent") return summary.totalQuoteTtc * (Number(body.percent || 0) / 100);
  if (mode === "deposit") return summary.totalQuoteTtc * (Number(body.depositPercent || body.percent || 30) / 100);
  return Number(body.fixedAmount || body.amountTtc || 0);
}

export async function GET(request) {
  const db = await readDb();
  const userId = await getUserScope(request, db);
  const includeArchived = new URL(request.url).searchParams.get("includeArchived") === "1";
  let items = scopedItems(db.invoices, userId);
  if (!includeArchived) items = items.filter((invoice) => !invoice.archived);
  return ok({ invoices: items.map(normalizeInvoice) });
}

export async function POST(request) {
  const body = await request.json();
  const db = await readDb();
  const userId = await resolveUserId(request, body, db);
  if (!userId) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const now = new Date().toISOString();

  // PRO-06.1 : avoir depuis une facture envoyée, total ou partiel, série
  // AV-AAAA-NNN continue par entreprise. Montant négatif : le déjà-facturé du
  // devis et le chiffre d'affaires baissent d'autant.
  if (body.creditNoteFor) {
    const index = findScopedIndex(db.invoices, body.creditNoteFor, userId);
    if (index === -1) return badRequest("Facture introuvable.", 404);
    const original = db.invoices[index];
    if (original.kind === "avoir") return badRequest("Un avoir ne s'annule pas par un autre avoir.");
    if (!["Emise", "Payee"].includes(original.status)) return badRequest("L'avoir se fait sur une facture envoyée ; un brouillon se modifie ou s'annule.");
    const credited = db.invoices
      .filter((item) => item.kind === "avoir" && item.refInvoiceId === original.id && item.status !== "Annulee")
      .reduce((sum, item) => sum - Number(item.amountTtc || 0), 0);
    const max = toAmount(Number(original.amountTtc || 0) - credited);
    if (max <= 0.01) return badRequest("Cette facture est déjà entièrement couverte par des avoirs.");
    const amount = body.amountTtc === undefined || body.amountTtc === "" || body.amountTtc === null ? max : toAmount(body.amountTtc);
    if (amount <= 0 || amount > max + 0.01) return badRequest(`Le montant de l'avoir doit être compris entre 0,01 et ${max.toFixed(2).replace(".", ",")} € TTC.`);
    const owner = original.userId || userId;
    const year = new Date().getFullYear();
    const prefix = `AV-${year}-`;
    const sequence = db.invoices.filter((item) => item.kind === "avoir" && item.userId === owner && String(item.invoiceNumber || "").startsWith(prefix)).length + 1;
    const avoir = {
      id: `av-${Date.now()}`,
      userId: owner,
      kind: "avoir",
      invoiceNumber: `${prefix}${String(sequence).padStart(3, "0")}`,
      refInvoiceId: original.id,
      refInvoiceNumber: original.invoiceNumber,
      refInvoiceDate: original.issuedAt || original.createdAt,
      reason: CREDIT_REASONS.has(body.reason) ? body.reason : "erreur",
      projectId: original.projectId || "",
      quoteId: original.quoteId || "",
      quoteNumber: original.quoteNumber || "",
      contactId: original.contactId || "",
      projectTitle: original.projectTitle || "",
      client: original.client || "Client",
      clientEmail: original.clientEmail || "",
      type: "Avoir",
      amountMode: "fixed",
      percent: 0,
      amountTtc: -amount,
      totalQuoteTtc: toAmount(original.totalQuoteTtc),
      alreadyInvoicedBefore: 0,
      remainingAfter: 0,
      status: "Emise",
      dueDate: now.slice(0, 10),
      issuedAt: now,
      paidAt: "",
      notes: fixText(body.notes || ""),
      createdAt: now,
      updatedAt: now
    };
    db.invoices.unshift(avoir);
    addHistory(db, {
      userId: owner,
      type: "invoice.credit_note",
      label: `Avoir ${avoir.invoiceNumber} sur la facture ${original.invoiceNumber}`,
      entityId: avoir.id,
      entityType: "invoice",
      meta: { refInvoiceId: original.id, amountTtc: avoir.amountTtc }
    });
    await writeDb(db);
    return ok({ invoice: normalizeInvoice(avoir) }, 201);
  }

  // Invoices can also be created directly from an intervention report (no
  // signed devis involved) — that's a simpler, self-contained path that
  // never touches the Supabase quotes/chantiers lookup below.
  if (body.interventionId) {
    const interventionIndex = findScopedIndex(db.interventions, body.interventionId, userId);
    if (interventionIndex === -1) return badRequest("Intervention introuvable.", 404);
    const intervention = db.interventions[interventionIndex];

    const amountTtc = toAmount(body.amountTtc);
    if (amountTtc <= 0) return badRequest("Le montant de la facture doit être supérieur à zéro.", 400);
    if (EMISES.has(body.status)) {
      const refus = await refusFactureStart(db, intervention.userId || userId);
      if (refus) return refus;
    }

    const invoice = {
      id: `fac-${Date.now()}`,
      userId: intervention.userId || userId,
      invoiceNumber: `FAC-${new Date().getFullYear()}-${String(db.invoices.length + 1).padStart(4, "0")}`,
      projectId: intervention.projectId || "",
      quoteId: "",
      quoteNumber: "",
      interventionId: intervention.id,
      projectTitle: fixText(intervention.site || "Intervention"),
      client: fixText(intervention.client || "Client"),
      clientEmail: "",
      type: fixText(body.type || "Facture d'intervention"),
      amountMode: "fixed",
      percent: 0,
      amountTtc,
      totalQuoteTtc: amountTtc,
      alreadyInvoicedBefore: 0,
      remainingAfter: 0,
      status: body.status || "Brouillon",
      dueDate: body.dueDate || now.slice(0, 10),
      issuedAt: "",
      ...(EMISES.has(body.status) ? { emiseLe: now } : {}),
      paidAt: "",
      notes: fixText(body.notes || ""),
      createdAt: now,
      updatedAt: now
    };

    db.invoices.unshift(invoice);
    intervention.status = "facturee";
    intervention.invoiceId = invoice.id;
    intervention.updatedAt = now;
    db.interventions[interventionIndex] = intervention;

    addHistory(db, {
      userId: invoice.userId,
      type: "invoice.created",
      label: `Facture d'intervention creee: ${invoice.invoiceNumber}`,
      entityId: invoice.id,
      entityType: "invoice",
      meta: { interventionId: intervention.id, amountTtc }
    });

    await writeDb(db);
    return ok({ invoice: normalizeInvoice(invoice) }, 201);
  }

  // "Transformer ce devis en facture" (DevisEditor): a direct 1-to-1 copy —
  // same total, same number as the quote, no draft/signed requirement, no
  // percent/deposit math. Re-transforming the same quote updates its existing
  // invoice instead of creating a duplicate each time the button is clicked.
  if (body.transformQuote && body.quoteId) {
    const supabase = getSupabaseAdmin();
    const { data: quoteRow } = await supabase.from("quotes").select("*").eq("id", body.quoteId).maybeSingle();
    if (!quoteRow) return badRequest("Devis introuvable.", 404);
    const quote = mapQuote(quoteRow);
    // Lu via le client service-role (bypass RLS) — sans ce controle,
    // n'importe quelle entreprise pouvait transformer le devis signe d'une
    // AUTRE entreprise en facture juste en connaissant/devinant son id.
    if (userId !== ADMIN_SCOPE && quote.userId !== userId) return badRequest("Devis introuvable.", 404);
    let project = null;
    if (quote.projectId) {
      const { data: projectRow } = await supabase.from("chantiers").select("*").eq("id", quote.projectId).maybeSingle();
      if (projectRow) project = mapChantierLite(projectRow);
    }
    const amountTtc = toAmount(quote.totalTtc || quote.totalHt || 0);

    const existingIndex = db.invoices.findIndex((inv) => inv.quoteId === quote.id && inv.sourceType === "quote-transform" && inv.userId === quote.userId);
    const previous = existingIndex === -1 ? null : db.invoices[existingIndex];
    const invoice = {
      id: previous?.id || `fac-${Date.now()}`,
      userId: quote.userId || userId,
      invoiceNumber: quote.quoteNumber,
      projectId: quote.projectId || "",
      quoteId: quote.id,
      quoteNumber: quote.quoteNumber,
      contactId: quote.contactId || "",
      projectTitle: fixText(project?.title || quote.project || "Chantier"),
      client: fixText(project?.client || quote.client || "Client"),
      clientEmail: project?.clientEmail || quote.clientEmail || "",
      type: "Facture (devis transforme)",
      amountMode: "fixed",
      percent: 0,
      amountTtc,
      totalQuoteTtc: amountTtc,
      alreadyInvoicedBefore: 0,
      remainingAfter: 0,
      status: previous?.status || "Brouillon",
      dueDate: previous?.dueDate || now.slice(0, 10),
      issuedAt: previous?.issuedAt || "",
      paidAt: previous?.paidAt || "",
      notes: previous?.notes || "",
      sourceType: "quote-transform",
      createdAt: previous?.createdAt || now,
      updatedAt: now
    };

    if (existingIndex === -1) db.invoices.unshift(invoice);
    else db.invoices[existingIndex] = invoice;

    addHistory(db, {
      userId: invoice.userId,
      type: "invoice.created",
      label: `Devis transforme en facture: ${invoice.invoiceNumber}`,
      entityId: invoice.id,
      entityType: "invoice",
      meta: { quoteId: quote.id, amountTtc }
    });

    await writeDb(db);
    return ok({ invoice: normalizeInvoice(invoice) }, 201);
  }

  const supabase = getSupabaseAdmin();
  const { data: quoteRow } = await supabase.from("quotes").select("*").eq("id", body.quoteId).maybeSingle();
  const { data: projectRow } = await supabase.from("chantiers").select("*").eq("id", body.projectId).maybeSingle();
  const quote = quoteRow ? mapQuote(quoteRow) : null;
  const project = projectRow ? mapChantierLite(projectRow) : null;

  if (!quote) return badRequest("Devis signe introuvable.", 404);
  if (!project) return badRequest("Chantier introuvable.", 404);
  if (userId !== ADMIN_SCOPE && quote.userId !== userId) return badRequest("Devis signe introuvable.", 404);
  if (quote.status !== "Signe" && quote.signatureStatus !== "Signe") {
    return badRequest("La facture doit partir d'un devis signe.");
  }
  // Devis rétracté (lot B, audit n° 24) : plus aucune facture.
  if (estRetracte(quote)) return badRequest(blocageAcompte(quote), 409);

  const before = buildBillingSummary(db, quote, project, userId);

  // Situation de travaux (maquette PRO-06) : avancement cumulé par lot. Les
  // montants des lots viennent du devis signé (et des avenants signés),
  // jamais de l'écran ; déjà facturé = factures précédentes du devis, HT.
  let situation = null;
  if (body.amountMode === "situation") {
    const tauxTva = Number(quote.vatRate ?? 20);
    const parLot = new Map();
    for (const item of quote.items || []) {
      const lot = fixText(item.room || "Travaux");
      parLot.set(lot, toAmount((parLot.get(lot) || 0) + Number(computeQuoteItem(item, quote).totalHt || 0)));
    }
    const avenantsHt = toAmount((db.avenants || []).filter((a) => a.quoteId === quote.id && a.status === "Signe").reduce((sum, a) => sum + Number(a.totalHtDelta || 0), 0));
    if (avenantsHt) parLot.set("Avenants signés", avenantsHt);
    const pcts = new Map((Array.isArray(body.lots) ? body.lots : []).map((l) => [fixText(String(l?.nom || "")), Number(l?.pct) || 0]));
    const precedentes = activeInvoicesFor(db, quote.id, project.id, userId);
    const dejaFactureHt = toAmount(precedentes.reduce((sum, inv) => sum + Number(inv.amountTtc || 0), 0) / (1 + tauxTva / 100));
    situation = {
      ...calculerSituation({
        lots: [...parLot].map(([nom, ht]) => ({ nom, ht, pct: pcts.get(nom) ?? 0 })),
        dejaFactureHt,
        tauxRetenue: Math.max(0, Math.min(5, Number(body.tauxRetenue) || 0)),
        tauxTva
      }),
      numero: precedentes.filter((inv) => inv.situation).length + 1,
      periode: { du: String(body.periodeDu || "").slice(0, 10), au: String(body.periodeAu || now).slice(0, 10) },
      message: fixText(String(body.message || "")).slice(0, 2000)
    };
    if (situation.ht <= 0) return badRequest("L'avancement ne dépasse pas ce qui est déjà facturé.");
  }
  const amountTtc = toAmount(situation ? situation.ttc : amountFromMode(body, before));

  if (before.remaining <= 0.01) return badRequest("Ce devis est déjà entièrement facturé.");
  if (amountTtc <= 0) return badRequest("Le montant de la facture doit être supérieur à zéro.");
  // Facture refaite après avoir (PRO-06.1) : le plafond suit le nouveau taux.
  const tauxDevis = Number(quote.vatRate ?? 20);
  const plafond = body.remplace && Number(body.tauxTva) > tauxDevis
    ? toAmount((before.remaining / (1 + tauxDevis / 100)) * (1 + Number(body.tauxTva) / 100))
    : before.remaining;
  if (amountTtc > plafond + 0.01) return badRequest("Le montant dépasse le solde restant à facturer.");
  if (EMISES.has(body.status)) {
    const refus = await refusFactureStart(db, quote.userId || project.userId || userId, { quoteId: quote.id });
    if (refus) return refus;
  }

  const invoice = {
    id: `fac-${Date.now()}`,
    userId: quote.userId || project.userId || userId,
    invoiceNumber: `FAC-${new Date().getFullYear()}-${String(db.invoices.length + 1).padStart(4, "0")}`,
    projectId: project.id,
    quoteId: quote.id,
    quoteNumber: quote.quoteNumber,
    contactId: quote.contactId || "",
    projectTitle: fixText(project.title || quote.project || "Chantier"),
    client: fixText(project.client || quote.client || "Client"),
    clientEmail: project.clientEmail || quote.clientEmail || "",
    type: situation ? `Situation ${situation.numero}` : fixText(body.type || "Facture intermediaire"),
    amountMode: body.amountMode || "fixed",
    ...(situation ? { situation } : {}),
    // Facture refaite à un autre taux après un avoir (PRO-06.1).
    ...([0, 5.5, 10, 20].includes(Number(body.tauxTva)) && body.tauxTva !== "" && body.tauxTva != null ? { tauxTva: Number(body.tauxTva) } : {}),
    ...(body.remplace ? { remplace: { avoirId: String(body.remplace.avoirId || ""), factureNumero: fixText(String(body.remplace.factureNumero || "")) } } : {}),
    percent: toAmount(body.amountMode === "fixed" ? 0 : body.amountMode === "deposit" ? Number(body.depositPercent || body.percent || 30) : Number(body.percent || 0)),
    amountTtc,
    totalQuoteTtc: before.totalQuoteTtc,
    alreadyInvoicedBefore: before.alreadyInvoiced,
    remainingAfter: toAmount(Math.max(0, before.remaining - amountTtc)),
    status: body.status || "Brouillon",
    dueDate: body.dueDate || now.slice(0, 10),
    issuedAt: "",
    ...(EMISES.has(body.status) ? { emiseLe: now } : {}),
    paidAt: "",
    notes: fixText(body.notes || ""),
    createdAt: now,
    updatedAt: now
  };

  db.invoices.unshift(invoice);
  const after = buildBillingSummary(db, quote, project, userId);

  addHistory(db, {
    userId: invoice.userId,
    type: "invoice.created",
    label: `Facture creee: ${invoice.invoiceNumber}`,
    entityId: invoice.id,
    entityType: "invoice",
    meta: { projectId: project.id, quoteId: quote.id, amountTtc }
  });

  await writeDb(db);
  return ok({ invoice: normalizeInvoice(invoice), summary: after }, 201);
}

export async function PATCH(request) {
  const body = await request.json();
  const db = await readDb();
  const userId = await resolveUserId(request, body, db);
  const index = findScopedIndex(db.invoices, body.id, userId);
  if (index === -1) return badRequest("Facture introuvable.", 404);

  const now = new Date().toISOString();
  const invoice = db.invoices[index];
  const action = body.action || "update";
  const etaitBrouillon = invoice.status === "Brouillon";
  let paiementAjoute = null;

  // Limite de Start (note v3, lot 2) : 1 facture émise par mois, acompte
  // compris, contrôlée avant tout envoi d'e-mail. Un avoir ne compte pas.
  const vaEmettre = etaitBrouillon && invoice.kind !== "avoir" && !invoice.archived
    && (["send", "issue", "pay", "programmer"].includes(action) || (action === "update" && EMISES.has(body.status)));
  if (vaEmettre) {
    const refus = await refusFactureStart(db, invoice.userId || userId, { factureId: invoice.id, quoteId: invoice.quoteId });
    if (refus) return refus;
  }

  // Corbeille (16 oct) : "delete" archivait deja la facture avant (statut
  // "Annulee" la plupart du temps) mais la supprimait instantanement et
  // definitivement, sans aucun moyen de la recuperer — contrairement aux
  // devis/chantiers/contacts qui passaient par une vraie corbeille. Devient
  // donc une suppression douce (30 jours de grace, comme les autres),
  // "purge" assure la suppression definitive depuis la Corbeille.
  if (action === "delete") {
    invoice.archived = true;
    invoice.archivedAt = now;
  } else if (action === "restore") {
    invoice.archived = false;
    invoice.archivedAt = "";
  } else if (action === "purge") {
    if (!invoice.archived) return badRequest("Seule une facture déjà dans la corbeille peut être supprimée définitivement.", 400);
    db.invoices.splice(index, 1);
  } else if (invoice.kind === "avoir" && (action === "issue" || action === "pay" || action === "send")) {
    return badRequest("Un avoir est émis à sa création et ne se marque pas payé.");
  } else if (action === "programmer" || action === "deprogrammer") {
    // Facture d'acompte programmée (PRO-03.4 / PRO-03.7, lot B) : partira
    // seule le premier jour permis (tâche quotidienne, lib/acompte-programme.js).
    if (action === "deprogrammer") {
      invoice.envoiProgramme = null;
    } else {
      const { quote: devisLie } = await loadInvoiceContext(invoice);
      const jourParis = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
      const to = String(body.to || invoice.clientEmail || "").trim();
      const message = fixText(String(body.message || "").trim().slice(0, 4000));
      const refus = refusProgrammation(invoice, devisLie, { aujourdhui: jourParis, to, message });
      if (refus) return badRequest(refus, 409);
      invoice.envoiProgramme = programmation(devisLie, { to, message, now });
      invoice.clientEmail = to;
    }
  } else if (action === "send") {
    // Facture d'acompte envoyée au client (maquette PRO-03.4) : par e-mail
    // avec son PDF quand c'est demandé, puis émise. Rien n'est émis si
    // l'e-mail n'est pas parti.
    if (invoice.status !== "Brouillon") return badRequest("Seul un brouillon s'envoie ; une facture envoyée se relance.");
    // Devis signé au domicile (PRO-03.7) : aucun paiement avant 7 jours ; en
    // ligne : après le délai de rétractation sauf démarrage anticipé demandé ;
    // devis rétracté : jamais (lot B, lib/signature-lieu.js blocageAcompte).
    const { quote: devisLie } = await loadInvoiceContext(invoice);
    const jourParis = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
    const blocage = devisLie ? blocageAcompte(devisLie, jourParis) : "";
    if (blocage) return badRequest(blocage, 409);
    if (body.email !== false) {
      const to = String(body.to || invoice.clientEmail || "").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return badRequest("Ajoute l'e-mail du client pour lui envoyer la facture.");
      const text = fixText(String(body.message || "").trim().slice(0, 4000));
      if (!text) return badRequest("Le message au client est vide.");
      invoice.clientEmail = to;
      const { quote, project } = await loadInvoiceContext(invoice);
      const { data: owner } = await getSupabaseAdmin().from("users").select("email").eq("id", invoice.userId).maybeSingle();
      await avecProfil(db, invoice.userId);
      // Le PDF joint est celui de la facture émise (statut et date d'émission).
      invoice.status = "Emise";
      invoice.issuedAt = now;
      const sent = await sendInvoiceReminderEmail({
        to,
        subject: `${/acompte/i.test(invoice.type || "") ? "Facture d'acompte" : "Facture"} ${invoice.invoiceNumber}${invoice.quoteNumber ? ` · devis ${invoice.quoteNumber}` : ""}`,
        message: text,
        replyTo: quote?.company?.email || owner?.email || undefined,
        pdfBuffer: buildInvoicePdf({ invoice, quote, project, db }),
        pdfFilename: invoiceDocumentFilename(invoice),
        // Avoir + facture corrigée dans un seul message (PRO-06.1).
        extraPdfs: (() => {
          const avoir = body.avoirId ? db.invoices.find((f) => f.id === body.avoirId && f.kind === "avoir" && f.userId === invoice.userId) : null;
          return avoir ? [{ buffer: buildInvoicePdf({ invoice: avoir, quote, project, db }), filename: invoiceDocumentFilename(avoir) }] : [];
        })()
      });
      if (!sent.ok) return badRequest(`Envoi impossible : ${sent.error}`, 502); // rien n'est écrit
      invoice.sentAt = now;
      invoice.sentTo = to;
    }
    invoice.status = "Emise";
    invoice.issuedAt = now;
  } else if (action === "remind") {
    // PRO-06.2 : relance manuelle. La mise en demeure n'est jamais envoyée
    // par e-mail : elle part en recommandé, Koji ne fait que la noter.
    if (invoice.kind === "avoir" || invoice.status !== "Emise") return badRequest("Seule une facture envoyée et non payée se relance.");
    const level = REMINDER_LEVELS.has(body.level) ? body.level : "aimable";
    const channel = body.channel === "email" ? "email" : level === "demeure" ? "recommande" : "manuel";
    if (channel === "email") {
      if (level === "demeure") return badRequest("La mise en demeure part en recommandé : Koji ne l'envoie jamais par e-mail.");
      if (!invoice.clientEmail) return badRequest("Aucune adresse e-mail client sur cette facture.");
      const text = fixText(String(body.text || "").trim().slice(0, 4000));
      if (!text) return badRequest("Le message de relance est vide.");
      const { quote, project } = await loadInvoiceContext(invoice);
      const { data: owner } = await getSupabaseAdmin().from("users").select("email").eq("id", invoice.userId).maybeSingle();
      await avecProfil(db, invoice.userId);
      const sent = await sendInvoiceReminderEmail({
        to: invoice.clientEmail,
        subject: `${REMINDER_LABELS[level]} : facture ${invoice.invoiceNumber}`,
        message: text,
        replyTo: owner?.email || undefined,
        pdfBuffer: buildInvoicePdf({ invoice, quote, project, db }),
        pdfFilename: invoiceDocumentFilename(invoice)
      });
      if (!sent.ok) return badRequest(`Envoi impossible : ${sent.error}`, 502);
    }
    invoice.reminders = [...(Array.isArray(invoice.reminders) ? invoice.reminders : []), { level, channel, at: now }];
  } else if (action === "reminders-off" || action === "reminders-on") {
    invoice.remindersOff = action === "reminders-off";
  } else if (action === "issue") {
    invoice.status = "Emise";
    invoice.issuedAt = now;
    // Avis demandé à l'émission de la facture de solde quand l'entreprise
    // l'a programmé (clôture du chantier, PRO-02.6).
    const cloture = (db.clotures || []).find((c) => c.projectId && c.projectId === invoice.projectId);
    if (invoice.type === "Facture finale" && !String(invoice.notes || "").startsWith("Libération de la retenue") && cloture?.avis?.programme && !cloture.avis.demandeLe) {
      const demande = await demanderAvis(db, { projectId: invoice.projectId, userId: cloture.userId });
      if (!demande.ok) cloture.avis.erreur = demande.raison;
    }
  } else if (action === "payment") {
    // PRO-06.3 : paiement reçu (tout ou partie), reçu PDF au client si demandé.
    if (invoice.kind === "avoir" || !["Emise", "Payee"].includes(invoice.status)) return badRequest("Seule une facture envoyée se marque payée.");
    const credite = db.invoices
      .filter((item) => item.kind === "avoir" && item.refInvoiceId === invoice.id && item.status !== "Annulee")
      .reduce((sum, item) => sum - Number(item.amountTtc || 0), 0);
    let ajout;
    try {
      ajout = ajouterPaiement(invoice, { amount: body.amount, date: body.date, moyen: body.moyen, reference: fixText(String(body.reference || "")) }, credite);
    } catch (error) {
      return badRequest(error.message);
    }
    if (ajout.solde) {
      invoice.status = "Payee";
      invoice.paidAt = `${ajout.paiement.date}T12:00:00.000Z`;
    }
    const { quote, project } = await loadInvoiceContext(invoice);
    let resteChantier = null;
    if (quote) {
      const totalChantier = toAmount(quoteTotal(quote, project) + signedAvenantsTtc(db, quote));
      const encaisseChantier = db.invoices
        .filter((item) => item.kind !== "avoir" && item.quoteId === quote.id && item.status !== "Annulee" && !item.archived)
        .reduce((sum, item) => sum + encaisse(item), 0);
      // Reste sur le chantier : marché (devis + avenants signés) − encaissé.
      resteChantier = toAmount(Math.max(0, totalChantier - encaisseChantier));
    }
    ajout.paiement.resteChantier = resteChantier;
    paiementAjoute = ajout.paiement;
    if (body.recu === true && invoice.clientEmail) {
      const { data: owner } = await getSupabaseAdmin().from("users").select("email").eq("id", invoice.userId).maybeSingle();
      await avecProfil(db, invoice.userId);
      const resteFacture = resteDu(invoice, credite);
      const sent = await sendInvoiceReminderEmail({
        to: invoice.clientEmail,
        subject: `Paiement reçu : facture ${invoice.invoiceNumber}`,
        message: fixText(String(body.message || "").trim().slice(0, 2000)) || `Bonjour,\n\nNous avons bien reçu votre paiement de ${ajout.paiement.amount.toFixed(2).replace(".", ",")} € pour la facture ${invoice.invoiceNumber}. Vous trouverez le reçu en pièce jointe.${resteFacture > 0.01 ? `\n\nReste dû sur cette facture : ${resteFacture.toFixed(2).replace(".", ",")} €.` : ""}\n\nMerci.`,
        replyTo: quote?.company?.email || owner?.email || undefined,
        pdfBuffer: buildRecuPdf({ invoice, paiement: ajout.paiement, resteFacture, resteChantier, quote, project, db }),
        pdfFilename: recuFilename(invoice, ajout.paiement)
      });
      // Le paiement est enregistré même si le reçu n'est pas parti.
      ajout.paiement.recuEnvoye = Boolean(sent.ok);
      if (!sent.ok) ajout.paiement.recuErreur = String(sent.error || "envoi").slice(0, 200);
    }
  } else if (action === "pay") {
    invoice.status = "Payee";
    invoice.paidAt = now;
  } else if (action === "cancel") {
    invoice.status = "Annulee";
    invoice.cancelledAt = now;
  } else {
    for (const key of ["type", "dueDate", "notes", "status"]) {
      if (Object.prototype.hasOwnProperty.call(body, key)) invoice[key] = fixObjectText(body[key]);
    }
  }

  invoice.updatedAt = now;
  // Première émission datée : la limite de Start compte par mois d'émission.
  if (etaitBrouillon && EMISES.has(invoice.status) && !invoice.emiseLe) invoice.emiseLe = now;
  if (action !== "purge") db.invoices[index] = invoice;

  const supabase = getSupabaseAdmin();
  const { data: quoteRow } = await supabase.from("quotes").select("*").eq("id", invoice.quoteId).maybeSingle();
  const { data: projectRow } = await supabase.from("chantiers").select("*").eq("id", invoice.projectId).maybeSingle();
  const quote = quoteRow ? mapQuote(quoteRow) : null;
  const project = projectRow ? mapChantierLite(projectRow) : null;
  const summary = buildBillingSummary(db, quote, project, userId);

  // Koji Client (CLI-04) : facture émise (paiement à faire) ou paiement
  // enregistré, dans les notifications du particulier qui a un compte.
  if (quote && invoice.kind !== "avoir") {
    const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date(now));
    const notif = (action === "send" || action === "issue") && etaitBrouillon && invoice.status === "Emise"
      ? notifFactureEmise(invoice, quote, { factures: db.invoices, aujourdhui: jour })
      : action === "payment" && paiementAjoute ? notifPaiementRecu(invoice, quote, paiementAjoute) : null;
    if (notif) await notifierParticuliersDuDevis(db, quote, notif, { maintenant: now });
  }

  addHistory(db, {
    userId: invoice.userId || userId,
    type: action === "purge" ? "invoice.deleted" : `invoice.${action}`,
    label: action === "purge" ? `Facture supprimee: ${invoice.invoiceNumber}` : `Facture mise a jour: ${invoice.invoiceNumber}`,
    entityId: invoice.id,
    entityType: "invoice"
  });

  await writeDb(db);
  return ok({ invoice: normalizeInvoice({ ...invoice, deleted: action === "purge" }), summary });
}
