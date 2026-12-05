import { ok, badRequest } from "../../../../lib/http";
import { readDb, writeDb } from "../../../../lib/db";
import { jetonPortailPour } from "../../../../lib/portal-session";
import { hashPassword as hashClientPassword } from "../../../../lib/password-hash";
import { accesSupabaseMotDePasse, motDePasseCompteValide } from "../../../../lib/mot-de-passe-compte";
import { getSupabase, getSupabaseAdmin } from "../../../../lib/supabase";
import { hashPassword as hashWorkerPassword, publicWorker, verifyWorkerPassword, workerPasswordNeedsRehash } from "../../../../lib/worker-auth";
import { issueWorkerToken } from "../../../../lib/worker-session";
import { setSessionCookie } from "../../../../lib/session-cookies";
import { checkRateLimit, clearRateLimit, rateLimitMessage, recordFailedAttempt } from "../../../../lib/rate-limit";
import { requestLogger } from "../../../../lib/logger";
import { MESSAGE_SUSPENDU, compteSuspendu } from "../../../../lib/moderation";
import { CODE_COMPTE_NON_ACTIVE } from "../../../../lib/activation-particulier";

const SCOPE = "particulier-login";
const GENERIC_ERROR = "Identifiant ou mot de passe incorrect.";

function findClientUser(db, identifier) {
  const value = identifier.toLowerCase();
  return db.users.find((u) =>
    u.accountType === "particulier" &&
    ((u.portalIdentifier || "").toLowerCase() === value || (u.email || "").toLowerCase() === value)
  ) || null;
}

function findWorker(db, identifier) {
  const value = identifier.toLowerCase();
  return (db.workers || []).find((worker) =>
    [worker.loginId, worker.identifier, worker.email, worker.phone]
      .filter(Boolean)
      .map((item) => String(item).trim().toLowerCase())
      .includes(value)
  ) || null;
}

// Single entry point for the merged "Particulier" login tab: tries a client
// portal account first, then a worker account, so the person never has to
// say up front which kind of account they hold. Reuses the exact lookup and
// password-verification logic of client-portal-login / worker-auth (kept as
// standalone routes too) rather than re-implementing it, to avoid the two
// diverging over time.
export async function POST(request) {
  const log = requestLogger(request, "POST /api/auth/particulier-login");
  try {
  const body = await request.json();
  const identifier = String(body.identifier || "").trim();
  // Le mot de passe n'est plus rogné (audit n° 20) : celui qui finit par une
  // espace ne marchait jamais. L'ancien rognage reste essayé ensuite
  // (lib/mot-de-passe-compte.js).
  const password = String(body.password || "");
  if (!identifier || !password.trim()) return badRequest("Identifiant et mot de passe obligatoires.");

  const limit = await checkRateLimit(SCOPE, identifier);
  if (!limit.allowed) return ok({ error: rateLimitMessage(limit.retryAfterSeconds) }, 429);

  const db = await readDb();
  const value = identifier.toLowerCase();

  const clientUser = findClientUser(db, value);
  if (clientUser) {
    const hasHash = Boolean(clientUser.passwordHash && clientUser.passwordSalt);
    const validLegacyPlaintext = !hasHash && Boolean(clientUser.password) && clientUser.password === password;
    // Un seul mot de passe (lot E) : un espace relié à l'app accepte aussi
    // le mot de passe de l'app (Supabase).
    const valid = validLegacyPlaintext || await motDePasseCompteValide(clientUser, password,
      clientUser.supabaseUserId ? accesSupabaseMotDePasse(getSupabaseAdmin(), getSupabase()) : {});
    if (!valid) {
      await recordFailedAttempt(SCOPE, identifier);
      return badRequest(GENERIC_ERROR, 401);
    }
    await clearRateLimit(SCOPE, identifier);

    if (compteSuspendu(clientUser)) return badRequest(MESSAGE_SUSPENDU, 403);

    if (clientUser.isActive === false) {
      // code : la page propose « Renvoyer l'e-mail d'activation » (audit n° 16).
      return ok({ error: "Confirmez votre e-mail avant de vous connecter (lien envoyé à l'inscription).", code: CODE_COMPTE_NON_ACTIVE }, 403);
    }

    if (validLegacyPlaintext) {
      const { salt, hash } = hashClientPassword(password);
      clientUser.passwordHash = hash;
      clientUser.passwordSalt = salt;
      delete clientUser.password;
      await writeDb(db);
    }

    const response = ok({
      kind: "client",
      account: {
        id: clientUser.id,
        email: clientUser.email,
        name: clientUser.name,
        accountType: clientUser.accountType,
        portalIdentifier: clientUser.portalIdentifier,
        clientAccess: clientUser.clientAccess || {}
      }
    });
    setSessionCookie(response, "portal", jetonPortailPour(clientUser));
    return response;
  }

  const worker = findWorker(db, value);
  if (worker && verifyWorkerPassword(worker, password.trim())) {
    if (worker.active === false) {
      return ok({ error: "Acces desactive. Contactez votre entreprise." }, 403);
    }
    await clearRateLimit(SCOPE, identifier);

    if (workerPasswordNeedsRehash(worker)) {
      const { passwordHash, passwordSalt } = hashWorkerPassword(password.trim());
      worker.passwordHash = passwordHash;
      worker.passwordSalt = passwordSalt;
      delete worker.password;
      delete worker.temporaryPassword;
    }
    worker.lastLoginAt = new Date().toISOString();
    await writeDb(db);

    const response = ok({ kind: "worker", account: publicWorker(worker) });
    setSessionCookie(response, "worker", issueWorkerToken(worker.id));
    return response;
  }

  await recordFailedAttempt(SCOPE, identifier);
  return badRequest(GENERIC_ERROR, 401);
  } catch (err) {
    log.fail(err);
    return badRequest("Erreur serveur.", 500);
  }
}
