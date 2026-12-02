import { badRequest, ok } from "../../../../lib/http";
import { getAccessToken } from "../../../../lib/server-auth";
import { getSupabase, getSupabaseAdmin } from "../../../../lib/supabase";
import { erreurMotDePasse } from "../../../../lib/password-rules";
import { banni } from "../../../../lib/moderation";
import { readUsers, writeUsers } from "../../../../lib/particulier-users";
import { oublierComptesSession } from "../../../../lib/portal-session";
import { recopierSurLeSite } from "../../../../lib/mot-de-passe-compte";

// Changer son mot de passe une fois connecte (16 oct, demande d'Amira) — les
// comptes entreprise n'avaient que le parcours "mot de passe oublie" par
// email ; aucun moyen de le changer depuis le Profil. Le mot de passe actuel
// est redemande et verifie reellement (tentative de connexion), pas
// seulement accepte tel quel — meme principe que le correctif applique au
// meme moment sur app/api/client/profile/route.js (comptes particulier).
//
// Lot E (audit du 1er déc. 2026, n° 15, 23 et 29) : sert aussi à l'app Koji
// (Profil › Mot de passe, jeton Supabase en Authorization) ; les trois
// règles du mot de passe s'appliquent ; les autres sessions du compte sont
// fermées (celle-ci reste ouverte) ; un espace du site relié à ce compte
// reçoit le même mot de passe (lib/mot-de-passe-compte.js).
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const currentPassword = String(body.currentPassword || "");
  const newPassword = String(body.newPassword || "");

  const token = getAccessToken(request, body);
  if (!token) return badRequest("Session expirée. Reconnectez-vous.", 401);

  const supabase = getSupabase();
  const { data: tokenUser, error: tokenError } = await supabase.auth.getUser(token);
  if (tokenError || !tokenUser?.user?.id || !tokenUser.user.email || banni(tokenUser.user)) {
    return badRequest("Session expirée. Reconnectez-vous.", 401);
  }

  const regle = erreurMotDePasse(newPassword, tokenUser.user.email);
  if (regle) return badRequest(regle);

  if (!currentPassword) return badRequest("Mot de passe actuel requis.");
  const admin = getSupabaseAdmin();
  const { data: verification, error: verifyError } = await supabase.auth.signInWithPassword({
    email: tokenUser.user.email,
    password: currentPassword
  });
  if (verifyError) return badRequest("Mot de passe actuel incorrect.", 403);
  // La session ouverte pour vérifier ne doit pas rester valable.
  if (verification?.session?.access_token) {
    try { await admin.auth.admin.signOut(verification.session.access_token, "local"); } catch { /* sans gravité */ }
  }

  const { error: updateError } = await admin.auth.admin.updateUserById(tokenUser.user.id, { password: newPassword });
  if (updateError) return badRequest(updateError.message || "Impossible de changer le mot de passe.", 400);

  // Les autres appareils sont déconnectés (maquette PRO-00.1) ; celui-ci garde
  // sa session.
  try {
    await admin.auth.admin.signOut(token, "others");
  } catch (error) {
    console.warn(`change-password: autres sessions non fermées (${error.message})`);
  }

  // Un seul mot de passe : l'espace du site relié reçoit le même, et ses
  // sessions sont fermées (l'app rouvre la sienne aussitôt).
  try {
    const users = await readUsers();
    if (recopierSurLeSite(users, tokenUser.user.id, newPassword)) {
      await writeUsers(users);
      oublierComptesSession();
    }
  } catch (error) {
    console.warn(`change-password: espace du site non mis à jour (${error.message})`);
  }

  return ok({ message: "Mot de passe modifié avec succès." });
}
