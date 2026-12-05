import { badRequest, ok } from "../../../../lib/http";
import { readUsers, writeUsers } from "../../../../lib/particulier-users";
import { getVerifiedPortalUserId } from "../../../../lib/portal-session";
import { requestLogger } from "../../../../lib/logger";
import {
  MESSAGE_CONSENTEMENT_REQUIS,
  accordManquant,
  conditionsParticulier,
  consentementDonne,
  enregistrerConsentement,
  versionAcceptee
} from "../../../../lib/consentement-inscription";

// Accord aux conditions d'un compte particulier déjà ouvert (décision du
// 5 déc. 2026 : le site et l'app ont tous deux un accord, et l'app applique
// les conditions du site).
// GET  → { requis, conditions } : le compte doit-il encore accepter ? Le
//        site (components/AccordConditions.jsx) et l'app Koji le demandent
//        à l'ouverture de l'espace.
// POST { consentement: true, version?, depuis? } → l'accord est gardé sur le
//        compte (date, version des textes, moyen).

async function compteDeLaSession(request) {
  const userId = await getVerifiedPortalUserId(request);
  if (!userId) return { erreur: badRequest("Session expirée. Reconnectez-vous.", 401) };
  const users = await readUsers();
  const user = users.find((u) => u && u.id === userId && u.accountType === "particulier");
  if (!user) return { erreur: badRequest("Compte introuvable.", 404) };
  return { users, user };
}

export async function GET(request) {
  const log = requestLogger(request, "GET /api/client/consentement");
  try {
    const { erreur, user } = await compteDeLaSession(request);
    if (erreur) return erreur;
    return ok({ requis: accordManquant(user), conditions: conditionsParticulier() });
  } catch (error) {
    log.fail(error);
    return badRequest("Erreur serveur.", 500);
  }
}

export async function POST(request) {
  const log = requestLogger(request, "POST /api/client/consentement");
  try {
    const body = await request.json().catch(() => ({}));
    const { erreur, users, user } = await compteDeLaSession(request);
    if (erreur) return erreur;
    if (!consentementDonne(body)) return badRequest(MESSAGE_CONSENTEMENT_REQUIS, 400);
    // Déjà accepté (autre onglet, autre appareil) : la première trace reste.
    if (accordManquant(user)) {
      enregistrerConsentement(user, {
        moyen: body.depuis === "app" ? "app-ouverture" : "site-ouverture",
        version: versionAcceptee(body)
      });
      user.updatedAt = new Date().toISOString();
      await writeUsers(users);
    }
    return ok({ requis: false });
  } catch (error) {
    log.fail(error);
    return badRequest("Erreur serveur.", 500);
  }
}
