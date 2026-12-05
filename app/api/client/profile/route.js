import { badRequest, ok } from "../../../../lib/http";
import { publicUser } from "../../../../lib/db";
import { readUsers, writeUsers } from "../../../../lib/particulier-users";
import { getVerifiedPortalUserId, jetonPortailPour, oublierComptesSession } from "../../../../lib/portal-session";
import { accesSupabaseMotDePasse, aUnMotDePasse, appliquerNouveauMotDePasse, motDePasseCompteValide } from "../../../../lib/mot-de-passe-compte";
import { erreurMotDePasse } from "../../../../lib/password-rules";
import { setSessionCookie } from "../../../../lib/session-cookies";
import { getSupabase, getSupabaseAdmin } from "../../../../lib/supabase";
import { fixText } from "../../../../lib/text";

const CHAMPS_PERSONNELS = ["firstName", "lastName", "phone", "address", "city", "postalCode"];

// Ne touche que les comptes (lib/particulier-users.js, 4 oct) — saute le
// gros bloc partage koji_web_state, inutile ici.
export async function GET(request) {
  const userId = await getVerifiedPortalUserId(request);
  if (!userId) return badRequest("Session expiree. Reconnectez-vous.", 401);
  const users = await readUsers();
  const user = users.find((entry) => entry.id === userId);
  if (!user) return badRequest("Profil client introuvable.", 404);
  return ok({ user: publicUser(user) });
}

export async function PATCH(request) {
  const body = await request.json().catch(() => ({}));
  const userId = await getVerifiedPortalUserId(request, body);
  if (!userId) return badRequest("Session expiree. Reconnectez-vous.", 401);

  const users = await readUsers();
  const user = users.find((entry) => entry.id === userId);
  if (!user) return badRequest("Profil client introuvable.", 404);

  // Champs du profil seulement, en texte court (CLI-03) : avant, n'importe
  // quelle clé envoyée était recopiée telle quelle dans le compte.
  const personal = {};
  for (const cle of CHAMPS_PERSONNELS) {
    if (body.personal && typeof body.personal[cle] === "string") personal[cle] = fixText(body.personal[cle]).trim().slice(0, 200);
  }
  user.accountType = "particulier";
  user.personal = { ...user.personal, ...personal };

  // Mon logement (maquette CLI-03) : plus de 2 ans ou non, déclaré par le
  // client (taux de TVA réduit). true | false | null (ne sait pas).
  if (body.logement && typeof body.logement === "object" && "plusDeDeuxAns" in body.logement) {
    const v = body.logement.plusDeDeuxAns;
    if (v !== true && v !== false && v !== null) return badRequest("Ancienneté du logement invalide.");
    user.logement = { ...(user.logement || {}), plusDeDeuxAns: v, majLe: new Date().toISOString() };
  }
  const fullName = [user.personal.firstName, user.personal.lastName].filter(Boolean).join(" ").trim();
  if (fullName) user.name = fullName;

  // Bascule Particulier/Professionnel (16 oct, maquette Artifact) — champ
  // informatif pour l'instant (adapte l'affichage du profil), ne change ni
  // la facturation ni les droits du compte.
  if (body.profileKind === "particulier" || body.profileKind === "professionnel") {
    user.profileKind = body.profileKind;
  }
  if (body.pro && typeof body.pro === "object") {
    user.pro = { ...user.pro, ...body.pro };
  }

  // Un seul mot de passe (lot E, lib/mot-de-passe-compte.js) : pour un
  // compte relié à l'app, celui de l'app (Supabase) est redemandé et changé
  // en même temps. Le mot de passe n'est plus rogné (audit n° 20).
  const newPassword = String(body.password || "");
  let motDePasseChange = false;
  if (newPassword.trim()) {
    const regle = erreurMotDePasse(newPassword, user.email);
    if (regle) return badRequest(regle, 400);
    const acces = accesSupabaseMotDePasse(getSupabaseAdmin(), getSupabase());
    // Redemande le mot de passe actuel (16 oct) — sans ça, n'importe qui
    // utilisant une session active (poste partage, session volee) pouvait
    // changer le mot de passe et prendre le compte sans rien prouver. Un
    // compte qui n'a encore aucun mot de passe (premiere configuration,
    // espace ouvert par code, compte Google ou Apple) n'a rien a verifier.
    if (await aUnMotDePasse(user, acces)) {
      if (!(await motDePasseCompteValide(user, String(body.currentPassword || ""), acces))) {
        return badRequest("Mot de passe actuel incorrect.", 403);
      }
    }
    try {
      await appliquerNouveauMotDePasse(user, newPassword, acces);
    } catch {
      return badRequest("Mot de passe non modifié. Réessayez dans un instant.", 502);
    }
    motDePasseChange = true;
  }

  await writeUsers(users);
  oublierComptesSession();
  const response = ok({ user: publicUser(user), motDePasseChange });
  // Mot de passe changé : les autres appareils sont déconnectés (version du
  // compte augmentée), celui-ci reçoit une session neuve.
  if (motDePasseChange) setSessionCookie(response, "portal", jetonPortailPour(user));
  return response;
}