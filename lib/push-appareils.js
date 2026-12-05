// Jetons push des téléphones (table device_tokens, une ligne par compte et
// par jeton). Accès à la table passé en paramètre : testé avec un faux client
// dans tests/unit/push-appareils.test.js.
//
// Audit du 1er déc. 2026 (n° 28) : aucun jeton n'était jamais retiré. Après
// une déconnexion, ou quand une autre personne se connectait sur le même
// téléphone, celui-ci recevait encore les notifications de l'ancien compte.
// Désormais :
// - à la déconnexion, l'app retire son jeton (DELETE /api/push/register) ;
// - à l'enregistrement, le jeton est retiré des autres comptes : un téléphone
//   ne reçoit que les notifications du compte connecté, même si la
//   déconnexion précédente s'est faite sans réseau.

export const PLATEFORMES = ["android", "ios", "web"];

export async function enregistrerAppareil(supabase, { userId, deviceToken, platform, maintenant = new Date() }) {
  const table = () => supabase.from("device_tokens");
  const { error } = await table().upsert(
    { user_id: userId, device_token: deviceToken, platform, updated_at: maintenant.toISOString() },
    { onConflict: "user_id,device_token" }
  );
  if (error) return { error };
  const { error: nettoyage } = await table().delete().eq("device_token", deviceToken).neq("user_id", userId);
  // Le nettoyage est un plus : l'enregistrement a réussi quoi qu'il arrive.
  if (nettoyage) console.warn(`[push] jeton non retiré des autres comptes : ${nettoyage.message}`);
  return { error: null };
}

export async function retirerAppareil(supabase, { userId, deviceToken }) {
  const { error } = await supabase.from("device_tokens").delete().eq("user_id", userId).eq("device_token", deviceToken);
  return { error: error || null };
}
