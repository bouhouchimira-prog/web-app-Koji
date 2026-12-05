import { NextResponse } from "next/server";
import { badRequest, ok } from "../../../../lib/http";
import { clientConnecte } from "../../../../lib/projets-client-serveur";
import { archiveDocumentsClient, listeDocumentsClient } from "../../../../lib/documents-client-serveur";
import { NOM_ARCHIVE, resumeDocuments } from "../../../../lib/documents-client";

// Koji Client · « Télécharger mes documents » (maquette CLI-06, audit du
// 1er déc. 2026, n° 56) : avant de supprimer son compte, le particulier
// garde ses devis signés et ses factures. GET ?resume=1 → { nombre, resume }
// (sans fabriquer les PDF) ; GET → l'archive ZIP des PDF.
export const dynamic = "force-dynamic";

export async function GET(request) {
  const client = await clientConnecte(request);
  if (client.erreur) return badRequest(client.erreur, client.code);
  try {
    if (new URL(request.url).searchParams.get("resume")) {
      const liste = await listeDocumentsClient(client);
      return ok({ nombre: liste.length, resume: resumeDocuments(liste.length) });
    }
    const { zip, nombre } = await archiveDocumentsClient(client);
    if (!nombre) return badRequest("Aucun devis signé ni facture à télécharger pour le moment.", 404);
    return new NextResponse(zip, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${NOM_ARCHIVE()}"`,
        "Cache-Control": "private, no-store"
      }
    });
  } catch (error) {
    return badRequest(error.message || "Les documents n'ont pas pu être préparés.", 500);
  }
}
