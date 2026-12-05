import { badRequest, ok } from "../../../../lib/http";
import { addHistory, makeToken, readDb, writeDb } from "../../../../lib/db";
import { readUsers, writeUsers } from "../../../../lib/particulier-users";
import { getVerifiedAuth } from "../../../../lib/server-auth";
import { jetonPortailPour } from "../../../../lib/portal-session";
import { setSessionCookie } from "../../../../lib/session-cookies";
import { makePortalIdentifier } from "../../../../lib/client-portal-access";
import { MESSAGE_SUSPENDU, compteSuspendu } from "../../../../lib/moderation";
import { compteRenvoye, compteSitePourApp } from "../../../../lib/lien-compte-app";
import { requestLogger } from "../../../../lib/logger";
import { CODE_CONSENTEMENT_REQUIS, MESSAGE_CONSENTEMENT_REQUIS, appSansChampAccord, consentementDonne, enregistrerConsentement, noterAccordNonTransmis, versionAcceptee } from "../../../../lib/consentement-inscription";

// Un seul compte pour Koji (T-55). L'app envoie sa session Supabase
// (Authorization: Bearer) ; Supabase la vérifie (getVerifiedAuth, jamais un
// jeton seulement décodé). On retrouve ou on crée le compte particulier du
// site qui lui correspond (lib/lien-compte-app.js) et on ouvre sa session
// koji_portal_session, la même que « Retrouver mon projet » ou Google.
// Réponse : { kind: "client", account } comme les autres connexions.
export async function POST(request) {
  const log = requestLogger(request, "POST /api/auth/particulier-depuis-app");
  try {
    const auth = await getVerifiedAuth(request);
    if (!auth?.user) return badRequest("Session expirée. Reconnectez-vous.", 401);
    const maintenant = new Date().toISOString();
    const nouveau = () => ({ id: makeToken("client"), portalIdentifier: makePortalIdentifier() });

    // Chemin rapide (compte existant) : seulement le stockage des comptes.
    const users = await readUsers();
    let r = compteSitePourApp(users, auth.user, { maintenant, nouveau });
    if (r.erreur) return badRequest(r.message, r.statut);
    if (compteSuspendu(r.compte)) return badRequest(MESSAGE_SUSPENDU, 403);

    if (!r.cree) {
      if (r.modifie) await writeUsers(users);
    } else {
      // Nouvel espace : accord explicite aux conditions (audit n° 13, lot E).
      // L'app l'envoie quand la case a été cochée à l'inscription ; après
      // Google ou Apple, elle affiche la case puis rappelle cette route.
      // Les apps installées avant le lot E n'envoient pas le champ et ne
      // savent pas lire ce refus : leur espace se crée quand même, sans
      // accord enregistré (lib/consentement-inscription.js).
      const body = await request.json().catch(() => ({}));
      const accord = consentementDonne(body);
      if (!accord && !appSansChampAccord(body)) {
        return ok({ error: MESSAGE_CONSENTEMENT_REQUIS, code: CODE_CONSENTEMENT_REQUIS }, 409);
      }
      // Nouveau compte : parcours complet (historique), relu pour éviter
      // un doublon créé entre-temps.
      const db = await readDb();
      db.users = db.users || [];
      r = compteSitePourApp(db.users, auth.user, { maintenant, nouveau });
      if (r.erreur) return badRequest(r.message, r.statut);
      if (r.cree) {
        const moyen = `app-${auth.user.app_metadata?.provider || "email"}`;
        if (accord) enregistrerConsentement(r.compte, { moyen, maintenant, version: versionAcceptee(body) });
        else noterAccordNonTransmis(r.compte, { moyen, maintenant });
        db.users.push(r.compte);
        addHistory(db, {
          userId: "",
          type: "particulier.signup",
          label: `Nouveau compte Koji (particulier) depuis l'app : ${r.compte.email}`,
          entityId: r.compte.id,
          entityType: "user",
          meta: { email: r.compte.email, depuis: "app" }
        });
      }
      if (r.modifie) await writeDb(db);
    }

    const response = ok({ kind: "client", account: compteRenvoye(r.compte) });
    setSessionCookie(response, "portal", jetonPortailPour(r.compte));
    return response;
  } catch (error) {
    log.fail(error);
    return badRequest("Erreur serveur.", 500);
  }
}
