import { badRequest, ok } from "../../../../../lib/http";
import { readUsers, writeUsers } from "../../../../../lib/particulier-users";
import { getVerifiedPortalUserId } from "../../../../../lib/portal-session";
import { FAMILLES_NOTIFICATIONS, lireModification, preferencesNotifications } from "../../../../../lib/notifications-particulier-envoi";

// Koji Client · Paramètres › Notifications (maquette CLI-06) : les quatre
// familles sur le téléphone, « Par e-mail aussi » et « Masquer le contenu
// sur l'écran verrouillé », rangés dans le compte particulier (db.users,
// champ `notifications`). Seulement pour la session vérifiée du particulier :
// aucun identifiant envoyé par l'appareil n'est cru.

async function compteDeLaSession(request) {
  const userId = await getVerifiedPortalUserId(request);
  if (!userId) return { erreur: badRequest("Session expirée. Reconnectez-vous.", 401) };
  const users = await readUsers();
  const user = users.find((u) => u.id === userId && u.accountType === "particulier");
  if (!user) return { erreur: badRequest("Compte Koji introuvable.", 404) };
  return { users, user };
}

const reponse = (user) => ok({ preferences: preferencesNotifications(user), familles: FAMILLES_NOTIFICATIONS });

export async function GET(request) {
  const { erreur, user } = await compteDeLaSession(request);
  if (erreur) return erreur;
  return reponse(user);
}

export async function PATCH(request) {
  const body = await request.json().catch(() => ({}));
  const { changements, erreur: invalide } = lireModification(body);
  if (invalide) return badRequest(invalide, 400);
  const { erreur, users, user } = await compteDeLaSession(request);
  if (erreur) return erreur;
  user.notifications = { ...preferencesNotifications(user), ...changements, majLe: new Date().toISOString() };
  user.updatedAt = user.notifications.majLe;
  await writeUsers(users);
  return reponse(user);
}
