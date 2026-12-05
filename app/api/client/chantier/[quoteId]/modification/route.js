import { badRequest, ok } from "../../../../../../lib/http";
import { clientConnecte } from "../../../../../../lib/projets-client-serveur";
import { devisDuParticulier } from "../../../../../../lib/chantier-client-serveur";
import { refusEcriture } from "../../../../../../lib/blocages";
import { enregistrerDemandeModification } from "../../../../../../lib/demande-modification-serveur";
import { confirmationDemande } from "../../../../../../lib/demande-modification";

// « Demander une modification » depuis l'onglet Devis de Koji Client, sur le
// site et dans l'app Koji (audit 5, n° 31 ; maquette PRO-03.6). Le
// particulier connecté écrit ce qu'il veut changer sur un devis à signer qui
// lui appartient ; la demande part dans le fil du devis et l'entreprise est
// prévenue (lib/demande-modification-serveur.js).
// POST { texte } → { ok, message, confirmation } ; 409 si le devis n'est
// plus à signer.
export async function POST(request, context) {
  const { quoteId } = await context.params;
  const body = await request.json().catch(() => ({}));
  const client = await clientConnecte(request);
  if (client.erreur) return badRequest(client.erreur, client.code);
  try {
    const trouve = await devisDuParticulier(client, String(quoteId || ""));
    if (!trouve) return badRequest("Devis introuvable.", 404);
    const { quote } = trouve;
    const refus = refusEcriture(client.db, { auteur: "particulier", particulierUserId: client.user.id, entrepriseUserId: quote.userId });
    if (refus) return badRequest(refus, 403);
    const r = await enregistrerDemandeModification({
      quote,
      texte: body.texte,
      auteurNom: client.user.name || quote.client,
      auteurEmail: client.user.email,
      db: client.db,
      particulierUserId: client.user.id
    });
    if (r.erreur) return badRequest(r.erreur, r.code);
    return ok({ ok: true, message: r.message, confirmation: confirmationDemande(quote.company?.name) }, 201);
  } catch (error) {
    return badRequest(error.message || "La demande n'est pas partie.", 500);
  }
}
