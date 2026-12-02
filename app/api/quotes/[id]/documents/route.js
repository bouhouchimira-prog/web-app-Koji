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

  // Note v3 (lot 2) : préparer, générer et prévisualiser un devis sont
  // illimités dans toutes les offres ; seule la limite d'envoi de Start
  // existe (app/api/quotes, action « send »).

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
