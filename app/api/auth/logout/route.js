import { ok } from "../../../../lib/http";
import { clearSessionCookie, readSessionCookie } from "../../../../lib/session-cookies";
import { getSupabaseAdmin } from "../../../../lib/supabase";
import { readUsers, writeUsers } from "../../../../lib/particulier-users";
import { oublierComptesSession, revoquerSessionPortail, revoquerSessionsPortail, sessionPortailDeLaRequete } from "../../../../lib/portal-session";

// Shared by all three session types (company, particulier portal, worker):
// client-side JS can't delete an HttpOnly cookie itself, so logging out
// needs a server round trip. Clearing all three unconditionally is harmless
// — at most it clears cookies that were never set.
//
// Revoking the Supabase session (16 oct) — clearing the cookie alone only
// stops THIS browser from using the token; the refresh token itself stayed
// valid at Supabase until it expired (30 days) if it had ever left the
// cookie (old localStorage sessions, devtools...). Best-effort: logout still
// succeeds even if this call fails (expired token, Supabase down...).
//
// Lot E (audit du 1er déc., n° 29) : la session du portail particulier est
// aussi révoquée côté serveur (lib/portal-session.js), pas seulement oubliée
// par le navigateur. { partout: true } ferme toutes les sessions du compte
// (portail : version du compte ; entreprise : toutes les sessions Supabase).
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const partout = body?.partout === true;

  const accessToken = readSessionCookie(request, "access");
  if (accessToken) {
    try {
      await getSupabaseAdmin().auth.admin.signOut(accessToken, partout ? "global" : "local");
    } catch {
      // Non-fatal — cookies are cleared below regardless.
    }
  }

  const lu = sessionPortailDeLaRequete(request);
  if (lu) {
    try {
      const users = await readUsers();
      const user = users.find((u) => u && u.id === lu.userId);
      if (user) {
        if (partout) revoquerSessionsPortail(user);
        else revoquerSessionPortail(user, lu);
        await writeUsers(users);
        oublierComptesSession();
      }
    } catch (error) {
      console.warn(`logout: session du portail non révoquée (${error.message})`);
    }
  }

  const response = ok({ ok: true });
  clearSessionCookie(response, "access");
  clearSessionCookie(response, "refresh");
  clearSessionCookie(response, "portal");
  clearSessionCookie(response, "worker");
  // Session de signature d'un devis (audit du 1er déc., n° 27) : la
  // personne suivante sur ce poste ne doit pas la retrouver.
  clearSessionCookie(response, "signature");
  return response;
}
