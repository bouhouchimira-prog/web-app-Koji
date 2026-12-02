import { badRequest, ok } from "../../../../lib/http";
import { readDb, writeDb } from "../../../../lib/db";
import { getVerifiedPortalUserId } from "../../../../lib/portal-session";
import { bloquer, debloquer, entrepriseEnContact, vueBlocagesParticulier } from "../../../../lib/blocages";

// « Bloquer cette entreprise » (Koji, site et app) : tenu par le serveur
// (lib/blocages.js), pour toutes les demandes du particulier. Session du
// particulier vérifiée seulement (cookie du portail signé).
//   GET    → { entreprises, cles }
//   POST   { entrepriseUserId, offerId? }          → bloque
//   POST   { action: "debloquer", entrepriseUserId } → débloque (l'app n'a
//          pas de DELETE avec corps)
//   DELETE ?entrepriseUserId=…                     → débloque

export async function GET(request) {
  const userId = await getVerifiedPortalUserId(request);
  if (!userId) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const db = await readDb();
  return ok(vueBlocagesParticulier(db, userId));
}

async function lever(userId, entrepriseUserId) {
  const db = await readDb();
  if (debloquer(db, { par: "particulier", particulierUserId: userId, entrepriseUserId })) await writeDb(db);
  return ok({ bloque: false, ...vueBlocagesParticulier(db, userId) });
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const userId = await getVerifiedPortalUserId(request, body);
  if (!userId) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const entrepriseUserId = String(body.entrepriseUserId || "").trim();
  if (!entrepriseUserId) return badRequest("Entreprise manquante.");
  if (body.action === "debloquer") return lever(userId, entrepriseUserId);

  const db = await readDb();
  if (!entrepriseEnContact(db, userId, entrepriseUserId)) return badRequest("Conversation introuvable.", 404);
  const r = bloquer(db, { par: "particulier", particulierUserId: userId, entrepriseUserId, offerId: String(body.offerId || "") });
  if (!r.ok) return badRequest(r.erreur);
  if (r.nouveau) await writeDb(db);
  return ok({ bloque: true, ...vueBlocagesParticulier(db, userId) }, r.nouveau ? 201 : 200);
}

export async function DELETE(request) {
  const userId = await getVerifiedPortalUserId(request);
  if (!userId) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const entrepriseUserId = new URL(request.url).searchParams.get("entrepriseUserId") || "";
  if (!entrepriseUserId) return badRequest("Entreprise manquante.");
  return lever(userId, entrepriseUserId);
}
