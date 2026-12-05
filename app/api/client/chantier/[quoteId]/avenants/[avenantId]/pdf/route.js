import { NextResponse } from "next/server";
import { badRequest } from "../../../../../../../../lib/http";
import { getSupabaseAdmin } from "../../../../../../../../lib/supabase";
import { fixObjectText } from "../../../../../../../../lib/text";
import { clientConnecte } from "../../../../../../../../lib/projets-client-serveur";
import { devisDuParticulier } from "../../../../../../../../lib/chantier-client-serveur";
import { avenantDuClient } from "../../../../../../../../lib/avenants-client";
import { avecProfil } from "../../../../../../../../lib/document-profil.js";
import { avenantDocumentFilename, buildAvenantPdf } from "../../../../../../../../lib/document-generator";
import { lireExemplaire } from "../../../../../../../../lib/exemplaire-signe.js";

// PDF d'un avenant pour le particulier connecté (audit 5, n° 57). Signé :
// l'exemplaire conservé à la signature, après contrôle de son empreinte
// (lib/exemplaire-signe.js) ; sinon le PDF de l'avenant tel qu'envoyé.
export async function GET(request, context) {
  const { quoteId, avenantId } = await context.params;
  const client = await clientConnecte(request);
  if (client.erreur) return badRequest(client.erreur, client.code);
  const trouve = await devisDuParticulier(client, String(quoteId || ""));
  if (!trouve) return badRequest("Devis introuvable.", 404);
  const avenant = avenantDuClient(client.db.avenants || [], trouve.quote, avenantId);
  if (!avenant) return badRequest("Avenant introuvable.", 404);

  let pdf = null;
  if (avenant.status === "Signe" && avenant.exemplaireSigne) {
    pdf = await lireExemplaire(getSupabaseAdmin(), { web_extras: { exemplaireSigne: avenant.exemplaireSigne } });
  }
  if (!pdf) {
    await avecProfil(client.db, avenant.userId);
    pdf = Buffer.from(buildAvenantPdf({ avenant: fixObjectText(avenant), quote: fixObjectText(trouve.quote), db: client.db }));
  }
  const inline = new URL(request.url).searchParams.has("preview");
  return new NextResponse(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${avenantDocumentFilename(avenant)}"`,
      "Cache-Control": "private, no-store"
    }
  });
}
