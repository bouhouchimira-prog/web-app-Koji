import { badRequest, ok } from "../../../lib/http";
import { ADMIN_SCOPE, getUserScope, readDb, resolveUserId, writeDb } from "../../../lib/db";
import { changerReglageRelances, reglageRelances } from "../../../lib/relances-serveur";
import { changerReglageRelancesDevis, reglageRelancesDevis } from "../../../lib/relances-devis";

// Réglage des relances automatiques de l'entreprise (maquette PRO-06.2).
// Désactivées tant que l'entrepreneur ne les a pas activées.
export async function GET(request) {
  const db = await readDb();
  const userId = await getUserScope(request, db);
  if (!userId || userId === ADMIN_SCOPE) return ok({ actif: false, devis: false });
  // devis : relance automatique des devis sans réponse à J+7 (PRO-03.3, lot B).
  return ok({ actif: reglageRelances(db, userId), devis: reglageRelancesDevis(db, userId) });
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const db = await readDb();
  const userId = await resolveUserId(request, body, db);
  if (!userId) return badRequest("Connexion requise.", 401);
  if (userId === ADMIN_SCOPE) return badRequest("Réglage propre à chaque entreprise.", 400);
  if (body.type === "devis") {
    const reglage = changerReglageRelancesDevis(db, userId, body.actif === true);
    await writeDb(db);
    return ok({ devis: reglage.actif });
  }
  const reglage = changerReglageRelances(db, userId, body.actif === true);
  await writeDb(db);
  return ok({ actif: reglage.actif });
}
