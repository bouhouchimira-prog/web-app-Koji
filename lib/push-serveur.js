import { getSupabaseAdmin, hasSupabaseAdmin } from "./supabase.js";

// Push téléphone (FCM) : seulement si le serveur a la clé Firebase (même
// mécanisme que /api/push/send) ; sinon rien, la notification Koji suffit.
// Utilisé par les urgences (PRO-17) et les notifications du particulier
// (lib/notifications-particulier-diffusion.js). Ne lève jamais d'erreur.
let firebase = null;
export async function envoyerPush(userId, titre, texte, data = {}) {
  const brut = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!brut || !hasSupabaseAdmin || !userId) return { envoye: 0 };
  try {
    if (!firebase) {
      const admin = (await import("firebase-admin")).default;
      if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(brut)) });
      firebase = admin;
    }
    const { data: jetons } = await getSupabaseAdmin().from("device_tokens").select("device_token").eq("user_id", userId);
    const tokens = (jetons || []).map((t) => t.device_token).filter(Boolean);
    if (!tokens.length) return { envoye: 0 };
    const r = await firebase.messaging().sendEachForMulticast({ tokens, notification: { title: titre, body: texte }, data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])) });
    return { envoye: r?.successCount || 0 };
  } catch (err) {
    // Le push est un plus : son échec ne bloque jamais l'action.
    console.warn("[push] envoi impossible :", err?.message || err);
    return { envoye: 0 };
  }
}
