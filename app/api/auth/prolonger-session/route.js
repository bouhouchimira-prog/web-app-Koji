import { badRequest, ok } from "../../../../lib/http";
import { setSessionCookie } from "../../../../lib/session-cookies";
import { readUsers, writeUsers } from "../../../../lib/particulier-users";
import {
  getVerifiedPortalUserId,
  issuePortalToken,
  oublierComptesSession,
  revoquerSessionPortail,
  sessionAProlonger,
  sessionPortailDeLaRequete
} from "../../../../lib/portal-session";

// Session du site du particulier prolongée à l'usage (audit du 1er déc.,
// n° 30) : appelée par l'espace Koji Client (components/ClientTopbar.jsx) au
// plus une fois par jour. Une session encore valable et vieille d'un jour ou
// plus reçoit un jeton neuf de 30 jours, même version de compte ; l'ancien
// est révoqué. Une session plus récente reste telle quelle.
export async function POST(request) {
  const lu = sessionPortailDeLaRequete(request);
  const userId = lu ? await getVerifiedPortalUserId(request) : "";
  if (!lu || !userId || userId !== lu.userId) return badRequest("Session expirée. Reconnectez-vous.", 401);
  if (!sessionAProlonger(lu)) return ok({ prolongee: false });

  const jeton = issuePortalToken(userId, { version: lu.version });
  if (!jeton) return badRequest("Session indisponible.", 500);
  try {
    const users = await readUsers();
    const user = users.find((u) => u && u.id === userId);
    if (user && lu.sid) {
      revoquerSessionPortail(user, lu);
      await writeUsers(users);
      oublierComptesSession();
    }
  } catch (error) {
    // L'ancien jeton expirera de lui-même ; la prolongation reste valable.
    console.warn(`prolonger-session: ancien jeton non révoqué (${error.message})`);
  }
  const response = ok({ prolongee: true });
  setSessionCookie(response, "portal", jeton);
  return response;
}
