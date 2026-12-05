import { badRequest, ok } from "../../../../../lib/http";
import { getVerifiedPortalUserId } from "../../../../../lib/portal-session";
import { getDraft, updateDraftData } from "../../../../../lib/radar-offer-draft";
import { appliquerProposition, resumeProjet } from "../../../../../lib/radar-chat-engine";
import { historiqueDuBrouillon } from "../../../../../lib/ai-chat-logs";

// Lecture d'un brouillon d'offre par id (9-10 oct) — utilisee par l'ecran
// de recap existant (app/client/radar/new/page.jsx, ?draftId=...) pour
// charger "l'etat structure en base" une fois terminer_collecte appelee
// par le nouveau chat (app/client/radar/new-chat/page.jsx).
export async function GET(request, context) {
  const portalUserId = await getVerifiedPortalUserId(request);
  if (!portalUserId) return badRequest("Session expirée. Reconnectez-vous.", 401);

  const { id } = await context.params;
  const draft = await getDraft(id);
  if (!draft || draft.user_id !== portalUserId) return badRequest("Brouillon introuvable.", 404);

  // « Continuer » depuis Mes projets (audit E2) : la conversation déjà tenue,
  // réaffichée à l'écran et renvoyée à l'assistant. Jamais bloquant.
  let historique = [];
  try { historique = await historiqueDuBrouillon(draft.id, portalUserId); } catch { /* reprise sans l'historique */ }
  return ok({ draft: { id: draft.id, status: draft.status, data: draft.data, historique } });
}

// « Votre projet se remplit » (maquette PRO-13.5, audit F1) : le
// particulier accepte ou retire une proposition de Koji (une hypothèse
// marquée « (hypothèse Koji) »). Seulement sur son brouillon, jamais publié ;
// aucun autre champ ne peut être écrit par ici. Renvoie le panneau à jour.
export async function PATCH(request, context) {
  const portalUserId = await getVerifiedPortalUserId(request);
  if (!portalUserId) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const body = await request.json().catch(() => ({}));

  const { id } = await context.params;
  const draft = await getDraft(id);
  if (!draft || draft.user_id !== portalUserId || draft.status === "publie") return badRequest("Brouillon introuvable.", 404);

  const champ = appliquerProposition(draft.data || {}, String(body.proposition || ""), String(body.action || ""));
  if (!champ) return badRequest("Cette proposition n'est plus d'actualité.", 409);
  const maj = await updateDraftData(draft.id, champ);
  return ok({ projet: resumeProjet(maj.data, maj.status) });
}
