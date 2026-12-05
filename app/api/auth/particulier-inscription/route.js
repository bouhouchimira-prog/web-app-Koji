import { ok, badRequest } from "../../../../lib/http";
import { addHistory, makeToken, readDb, writeDb } from "../../../../lib/db";
import { makePortalIdentifier } from "../../../../lib/client-portal-access";
import { compteParticulierPourDemande } from "../../../../lib/compte-particulier-demande";
import { adresseNormalisee } from "../../../../lib/code-particulier";
import { checkRateLimit, recordFailedAttempt } from "../../../../lib/rate-limit";
import { requestLogger } from "../../../../lib/logger";
import { consentementDonne, enregistrerConsentement, versionAcceptee } from "../../../../lib/consentement-inscription";

// « Recevoir les propositions » (maquette CLI-01, lot C) : inscription au
// dernier moment, quand un visiteur sans compte lance l'analyse ou publie
// son projet. POST { email, prenom, consentement } crée l'espace Koji
// Client SANS mot de passe (lib/compte-particulier-demande.js) s'il
// n'existe pas ; la page demande ensuite le code par e-mail
// (/api/auth/particulier-code) puis le vérifie (/verifier), ce qui ouvre la
// session et active le compte. La réponse est toujours la même : elle ne
// dit jamais si l'adresse a déjà un compte.
const REPONSE = { ok: true };

export async function POST(request) {
  const log = requestLogger(request, "POST /api/auth/particulier-inscription");
  const body = await request.json().catch(() => ({}));
  const email = adresseNormalisee(body.email);
  const prenom = String(body.prenom || "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return badRequest("Saisissez une adresse e-mail valide.");
  if (!prenom) return badRequest("Indiquez votre prénom.");
  if (!consentementDonne(body)) return badRequest("Acceptez les conditions pour recevoir les propositions.");

  try {
    const limite = await checkRateLimit("particulier-inscription", email);
    if (!limite.allowed) return ok(REPONSE);
    await recordFailedAttempt("particulier-inscription", email);
    const db = await readDb();
    const maintenant = new Date().toISOString();
    const r = compteParticulierPourDemande(db, { email, prenom, nom: prenom, source: "publication", maintenant, nouvelId: () => makeToken("client"), identifiant: makePortalIdentifier() });
    if (r?.cree) {
      // Date, version des textes et moyen, comme l'inscription principale.
      enregistrerConsentement(r.user, { moyen: "publication", maintenant, version: versionAcceptee(body) });
      addHistory(db, { userId: "", type: "particulier.signup", label: `Nouveau compte Koji (particulier, à la publication) : ${email}`, entityId: r.user.id, entityType: "user", meta: { email, sansMotDePasse: true } });
      await writeDb(db);
    }
  } catch (error) {
    log.fail(error);
  }
  return ok(REPONSE);
}
