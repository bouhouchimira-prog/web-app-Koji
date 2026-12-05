import { badRequest, ok } from "../../../../../lib/http";
import { writeDb } from "../../../../../lib/db";
import { clientConnecte, vueComparaison } from "../../../../../lib/projets-client-serveur";
import { choisirEntreprise, retirerDemande } from "../../../../../lib/choix-entreprise";

// Koji Client · « Comparer les propositions » d'une demande (maquette
// CLI-01). Réservé au particulier qui a publié la demande. Aucun prix
// calculé par Koji : seulement ceux des entreprises.
export async function GET(request, context) {
  const { id } = await context.params;
  const client = await clientConnecte(request);
  if (client.erreur) return badRequest(client.erreur, client.code);
  try {
    const vue = await vueComparaison(client, String(id || ""));
    if (!vue) return badRequest("Projet introuvable.", 404);
    return ok(vue);
  } catch (error) {
    return badRequest(error.message || "Lecture des propositions impossible.", 500);
  }
}

// Lot C (CLI-01, PRO-04) : le client choisit une entreprise, ou retire sa
// demande. Les entreprises positionnées sont prévenues et leurs jetons
// réservés rendus (lib/choix-entreprise.js).
//   PATCH { action: "choisir", entrepriseUserId } | { action: "retirer" }
export async function PATCH(request, context) {
  const { id } = await context.params;
  const body = await request.json().catch(() => ({}));
  const client = await clientConnecte(request);
  if (client.erreur) return badRequest(client.erreur, client.code);
  const { db, user } = client;
  const offre = (db.chantierOffres || []).find((o) => o.id === String(id || "") && o.userId === user.id);
  if (!offre) return badRequest("Projet introuvable.", 404);
  const maintenant = new Date().toISOString();
  const r = body.action === "choisir"
    ? choisirEntreprise(db, offre, String(body.entrepriseUserId || ""), maintenant)
    : body.action === "retirer"
      ? retirerDemande(db, offre, maintenant)
      : { erreur: "Action inconnue.", code: 400 };
  if (r.erreur) return badRequest(r.erreur, r.code || 400);
  await writeDb(db);
  try {
    return ok(await vueComparaison({ db, user }, offre.id, maintenant));
  } catch {
    return ok({ ok: true });
  }
}
