import { badRequest, ok } from "../../../../../../lib/http";
import { clientConnecte } from "../../../../../../lib/projets-client-serveur";
import { devisDuParticulier } from "../../../../../../lib/chantier-client-serveur";
import { avenantsDuDevisPourClient } from "../../../../../../lib/avenants-client";

// Avenants d'un devis dans Koji Client, site et app Koji (audit 5, n° 57 ;
// maquette PRO-05) : le particulier connecté voit les avenants envoyés pour
// un devis qui lui appartient, avec le PDF et le lien « Signer » vers la
// page de signature existante (lib/avenants-client.js).
// GET → { avenants: [{ id, numero, titre, etat, detail, motif, lienSignature, pdf }] }
export async function GET(request, context) {
  const { quoteId } = await context.params;
  const client = await clientConnecte(request);
  if (client.erreur) return badRequest(client.erreur, client.code);
  try {
    const trouve = await devisDuParticulier(client, String(quoteId || ""));
    if (!trouve) return badRequest("Devis introuvable.", 404);
    return ok({ avenants: avenantsDuDevisPourClient(client.db.avenants || [], trouve.quote) });
  } catch (error) {
    return badRequest(error.message || "Avenants indisponibles.", 500);
  }
}
