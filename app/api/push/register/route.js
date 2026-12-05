import { badRequest, ok } from "../../../../lib/http";
import { getVerifiedUserId } from "../../../../lib/server-auth";
import { getSupabaseAdmin } from "../../../../lib/supabase";
import { PLATEFORMES, enregistrerAppareil, retirerAppareil } from "../../../../lib/push-appareils";

// Enregistre un token FCM/APNs pour l'utilisateur connecte.
// Body: { deviceToken, platform: 'android'|'ios'|'web' }
// Le jeton est aussi retiré des autres comptes (lib/push-appareils.js).
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const userId = await getVerifiedUserId(request, body);
  if (!userId) return badRequest("Session expirée. Reconnectez-vous.", 401);

  const deviceToken = String(body.deviceToken || "").trim();
  const platform = String(body.platform || "").trim();
  if (!deviceToken) return badRequest("deviceToken requis.");
  if (!PLATEFORMES.includes(platform)) return badRequest("platform invalide.");

  try {
    const { error } = await enregistrerAppareil(getSupabaseAdmin(), { userId, deviceToken, platform });
    if (error) return badRequest(`Enregistrement impossible: ${error.message}`, 500);
    return ok({ success: true });
  } catch (err) {
    return badRequest("Erreur serveur.", 500);
  }
}

// Déconnexion de l'app (audit du 1er déc. 2026, n° 28) : le téléphone ne
// reçoit plus les notifications de ce compte. Appelé avant la fermeture de
// la session Supabase, avec elle. Body: { deviceToken }
export async function DELETE(request) {
  const body = await request.json().catch(() => ({}));
  const userId = await getVerifiedUserId(request, body);
  if (!userId) return badRequest("Session expirée. Reconnectez-vous.", 401);

  const deviceToken = String(body.deviceToken || "").trim();
  if (!deviceToken) return badRequest("deviceToken requis.");

  try {
    const { error } = await retirerAppareil(getSupabaseAdmin(), { userId, deviceToken });
    if (error) return badRequest(`Retrait impossible: ${error.message}`, 500);
    return ok({ success: true });
  } catch (err) {
    return badRequest("Erreur serveur.", 500);
  }
}
