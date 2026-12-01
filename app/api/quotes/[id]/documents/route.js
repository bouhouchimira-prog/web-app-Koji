import { NextResponse } from "next/server";
import { badRequest } from "../../../../../lib/http";
import { readDb } from "../../../../../lib/db";
import { getAuth } from "../../../../../lib/server-auth";
import { mapQuote } from "../../../../../lib/quote-mapping";
import {
  buildQuotePdf,
  buildQuoteWordHtml,
  buildSuppliesPdf,
  buildSuppliesWordHtml,
  quoteDocumentFilename
} from "../../../../../lib/document-generator";
import { avecProfil } from "../../../../../lib/document-profil.js";
import { avecLignesApp } from "../../../../../lib/devis-app-lignes.js";
import { lireExemplaire } from "../../../../../lib/exemplaire-signe.js";
import { getSupabaseAdmin } from "../../../../../lib/supabase.js";
import { fixObjectText } from "../../../../../lib/text";
import { checkTrialGenerateLimit, checkTrialEditLimit, persistTrialPatch } from "../../../../../lib/plan";
import { buildWebUser } from "../../../../../lib/user-profile";
import { isRdvUnlockedForOffer, maskedCityPostal } from "../../../../../lib/offer-privacy";

function responseFor(bufferOrText, filename, contentType, inline = false) {
  return new NextResponse(bufferOrText, {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${filename}"`
    }
  });
}

export async function GET(request, context) {
  const { id } = await context.params;
  const url = new URL(request.url);
  const type = url.searchParams.get("type") || "quote";
  const format = url.searchParams.get("format") || "pdf";
  const inline = Boolean(url.searchParams.get("preview"));

  const auth = getAuth(request);
  if (!auth) return badRequest("Session expirée. Reconnectez-vous.", 401);

  const { data: row, error } = await auth.supabase
    .from("quotes")
    .select("*")
    .eq("id", id)
    .eq("user_id", auth.userId)
    .maybeSingle();
  if (error) return badRequest(`Lecture du devis impossible: ${error.message}`, 500);
  if (!row) return badRequest("Devis introuvable.", 404);
  // Lot B : un devis signé se télécharge tel qu'il a été signé (exemplaire
  // conservé, empreinte vérifiée), jamais refabriqué.
  if (type === "quote" && format === "pdf") {
    const stocke = await lireExemplaire(getSupabaseAdmin(), row).catch(() => null);
    if (stocke) return responseFor(stocke, quoteDocumentFilename(mapQuote(row), type, format), "application/pdf", inline);
  }
  // Devis de l'app : lignes lues dans quote_rooms / quote_tasks (PRO-25).
  const quote = fixObjectText(await avecLignesApp(getSupabaseAdmin(), mapQuote(row)));

  const db = await readDb();
  await avecProfil(db, auth.userId);

  // Masque les coordonnees du client dans le PDF/Word tant que le RDV n'est
  // pas confirme sur l'offre Radar des Chantiers d'origine (12 oct, demande
  // d'Amira) — ce devis peut avoir ete genere des sa creation, bien avant
  // tout RDV (voir app/api/estimer-devis/route.js, qui copie l'adresse/le
  // nom/l'email/le telephone reels des le depart) : le document genere ne
  // doit jamais les exposer avant cette etape.
  let docQuote = quote;
  if (quote.chantierOffreId && !isRdvUnlockedForOffer(db, quote.chantierOffreId, auth.userId)) {
    const offre = (db.chantierOffres || []).find((o) => o.id === quote.chantierOffreId);
    docQuote = {
      ...quote,
      client: "Particulier",
      clientFirstName: "",
      clientLastName: "",
      clientCompanyName: "",
      clientEmail: "",
      clientPhone: "",
      chantierAddress: maskedCityPostal(offre)
    };
  }

  // Trial gate : seul le premier devis (ou celui deja "reclame") peut etre
  // genere/apercu. Corrige le 30 sept : la requete "user_id" plus haut
  // garantit deja auth.userId === quote.userId, inutile de re-chercher le
  // proprietaire dans db.users (tableau JSON particulier/legacy, jamais les
  // comptes entreprise) — et les devis reels viennent de Supabase, jamais de
  // db.quotes (vide depuis la migration).
  const { data: ownerProfile } = await auth.supabase.from("users").select("email, business_info").eq("id", auth.userId).maybeSingle();
  const quoteOwner = buildWebUser({ id: auth.userId, email: ownerProfile?.email || "", profile: ownerProfile });
  const { data: ownerQuoteRows } = await auth.supabase.from("quotes").select("id, created_at").eq("user_id", auth.userId);
  const ownerQuotes = (ownerQuoteRows || []).map((r) => ({ id: r.id, createdAtIso: r.created_at }));
  const generateGate = checkTrialGenerateLimit(quoteOwner, ownerQuotes, quote);
  if (!generateGate.allowed) {
    const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Formule requise — Koji</title><style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px}.card{background:#fff;border-radius:16px;padding:48px 40px;max-width:440px;width:100%;text-align:center;box-shadow:0 4px 24px rgba(0,0,0,.08)}img{width:56px;margin-bottom:24px}h2{color:#1e293b;font-size:1.25rem;margin-bottom:12px}p{color:#64748b;line-height:1.6;font-size:.95rem;margin-bottom:28px}.btn{display:inline-block;padding:13px 32px;background:#2563eb;color:#fff;border-radius:10px;text-decoration:none;font-weight:600;font-size:.95rem}.note{color:#94a3b8;font-size:.82rem;margin-top:16px}</style></head><body><div class="card"><img src="/koji-logo.svg" alt="Koji"><h2>Période d'essai — 1 devis inclus</h2><p>Votre période d'essai inclut la génération complète d'un seul devis. Pour générer ce devis, passez à une formule Koji.</p><a href="/abonnement" class="btn">Voir les formules Koji</a><p class="note">7 jours d'essai · Sans engagement</p></div></body></html>`;
    return new NextResponse(html, {
      status: 402,
      headers: { "Content-Type": "text/html; charset=utf-8" }
    });
  }

  // Generer/Apercu compte aussi comme une des 10 actions autorisees sur le
  // devis d'essai (avec "ready"/"send", voir app/api/quotes/route.js) —
  // jamais brancher ce garde-fou sur la sauvegarde automatique de
  // DevisEditor.jsx, qui se declenche a chaque modification de champ.
  const editGate = checkTrialEditLimit(quoteOwner, quote.id);
  if (!editGate.allowed) {
    const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Formule requise — Koji</title><style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px}.card{background:#fff;border-radius:16px;padding:48px 40px;max-width:440px;width:100%;text-align:center;box-shadow:0 4px 24px rgba(0,0,0,.08)}img{width:56px;margin-bottom:24px}h2{color:#1e293b;font-size:1.25rem;margin-bottom:12px}p{color:#64748b;line-height:1.6;font-size:.95rem;margin-bottom:28px}.btn{display:inline-block;padding:13px 32px;background:#2563eb;color:#fff;border-radius:10px;text-decoration:none;font-weight:600;font-size:.95rem}.note{color:#94a3b8;font-size:.82rem;margin-top:16px}</style></head><body><div class="card"><img src="/koji-logo.svg" alt="Koji"><h2>Période d'essai — limite atteinte</h2><p>${editGate.reason}</p><a href="/abonnement" class="btn">Voir les formules Koji</a></div></body></html>`;
    return new NextResponse(html, { status: 402, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
  await persistTrialPatch(auth.supabase, auth.userId, {
    ...(generateGate.claim ? { _trialQuoteId: quote.id } : {}),
    ...(editGate.claim || editGate.nextCount > 0 ? { _trialQuoteId: quote.id, _trialSaveCount: editGate.nextCount } : {})
  });

  let project = {};
  if (quote.projectId) {
    const { data: chantierRow } = await auth.supabase
      .from("chantiers")
      .select("*")
      .eq("id", quote.projectId)
      .maybeSingle();
    if (chantierRow) {
      project = {
        title: chantierRow.reference || "Chantier",
        reference: chantierRow.reference || "",
        client: chantierRow.client_email ? chantierRow.client_email.split("@")[0] : "",
        clientAddress: "",
        address: [chantierRow.street, chantierRow.postal_code, chantierRow.city].filter(Boolean).join(", "),
        city: chantierRow.city || "",
        description: ""
      };
    }
  }
  project = fixObjectText(project);
  const filename = quoteDocumentFilename(quote, type, format);

  if (type === "supplies" && format === "word") {
    return responseFor(buildSuppliesWordHtml({ quote: docQuote, db }), filename, "application/vnd.openxmlformats-officedocument.wordprocessingml.document; charset=utf-8", inline);
  }

  if (type === "supplies") {
    return responseFor(buildSuppliesPdf({ quote: docQuote, db }), filename, "application/pdf", inline);
  }

  if (format === "word") {
    return responseFor(buildQuoteWordHtml({ quote: docQuote, project, db }), filename, "application/vnd.openxmlformats-officedocument.wordprocessingml.document; charset=utf-8", inline);
  }

  return responseFor(buildQuotePdf({ quote: docQuote, project, db, documentType: type === "facture" ? "facture" : "devis" }), filename, "application/pdf", inline);
}
