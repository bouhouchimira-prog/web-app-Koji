import { badRequest, ok } from "../../../../lib/http";
import { readDb, writeDb } from "../../../../lib/db";
import { resolveEntreprise } from "../../../../lib/entreprise-auth";
import { bloquer, debloquer, vueBlocagesEntreprise } from "../../../../lib/blocages";

// « Bloquer ce contact » (Koji Pro, fil Radar « radar:<demande> ») : tenu par
// le serveur (lib/blocages.js), pour toutes les demandes de ce particulier.
// L'entreprise désigne le client par une de ses demandes ; son identifiant
// ne lui est jamais montré. Session Supabase vérifiée.
//   GET    → { clients, cles }
//   POST   { offerId }                       → bloque le client de la demande
//   DELETE ?offerId=… (ou POST { action: "debloquer", offerId }) → débloque

const VIDE = { clients: [], cles: [] };

function proprietaire(db, offerId) {
  const o = (db.chantierOffres || []).find((x) => x.id === String(offerId || ""));
  return o?.userId || "";
}

export async function GET(request) {
  const entreprise = await resolveEntreprise(request);
  if (!entreprise) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const db = await readDb();
  return ok({ ...VIDE, ...vueBlocagesEntreprise(db, entreprise.userId) });
}

async function lever(entrepriseUserId, offerId) {
  const db = await readDb();
  const particulierUserId = proprietaire(db, offerId);
  if (!particulierUserId) return badRequest("Demande introuvable.", 404);
  if (debloquer(db, { par: "entreprise", particulierUserId, entrepriseUserId })) await writeDb(db);
  return ok({ bloque: false, ...vueBlocagesEntreprise(db, entrepriseUserId) });
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const entreprise = await resolveEntreprise(request, body);
  if (!entreprise) return badRequest("Session expirée. Reconnectez-vous.", 401);
  if (body.action === "debloquer") return lever(entreprise.userId, body.offerId);

  const db = await readDb();
  const offerId = String(body.offerId || "");
  const particulierUserId = proprietaire(db, offerId);
  if (!particulierUserId) return badRequest("Demande introuvable.", 404);
  const r = bloquer(db, { par: "entreprise", particulierUserId, entrepriseUserId: entreprise.userId, offerId });
  if (!r.ok) return badRequest(r.erreur);
  if (r.nouveau) await writeDb(db);
  return ok({ bloque: true, ...vueBlocagesEntreprise(db, entreprise.userId) }, r.nouveau ? 201 : 200);
}

export async function DELETE(request) {
  const entreprise = await resolveEntreprise(request);
  if (!entreprise) return badRequest("Session expirée. Reconnectez-vous.", 401);
  return lever(entreprise.userId, new URL(request.url).searchParams.get("offerId"));
}
