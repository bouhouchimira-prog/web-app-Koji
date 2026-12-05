import { badRequest, ok } from "../../../../lib/http";
import { readDb } from "../../../../lib/db";
import { getVerifiedPortalUserId } from "../../../../lib/portal-session";
import { texteProjet } from "../../../../lib/kojipage";

// Demande KojiPage du particulier, pour préremplir « Publier un chantier »
// quand l'entreprise n'a pas répondu en 48 h (note v3, décision du 3 déc. :
// c'est le client qui publie). Seulement une demande à lui ; sans
// coordonnées ni photos, juste ce qu'il a écrit.
export async function GET(request) {
  const userId = await getVerifiedPortalUserId(request);
  if (!userId) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const id = new URL(request.url).searchParams.get("id") || "";
  const db = await readDb();
  const d = (db.companySiteLeads || []).find((l) => l.id === id && l.clientUserId === userId);
  if (!d) return badRequest("Demande introuvable.", 404);
  const description = [d.message, d.projet ? texteProjet(d.projet) : ""].filter(Boolean).join("\n\n");
  return ok({
    demande: {
      id: d.id,
      description,
      surface: d.projet?.surface || "",
      budget: d.budgetChoix || "",
      ville: d.city || "",
      dejaPubliee: Boolean(d.radarPublieLe)
    }
  });
}
