import { badRequest, ok } from "../../../../lib/http";
import { readDb } from "../../../../lib/db";
import { ENTETE_INTERNE, cleInterne, verifierInterne } from "../../../../lib/interne-signature";
import { apercuSuppression, executerSuppression } from "../../../../lib/rgpd-particulier-serveur";

// Page « Suppressions » du back-office (admin.getkoji.io) : aperçu puis
// suppression définitive du compte d'un particulier qui l'a demandée (RGPD
// art. 17). Appelé seulement par le back-office, requête signée
// (lib/interne-signature.js) ; le back-office vérifie lui-même que la
// personne est administratrice et inscrit la suppression au journal des
// accès. Règles : lib/rgpd-particulier.js.
export async function POST(request) {
  const corps = await request.text();
  if (!verifierInterne(request.headers.get(ENTETE_INTERNE), corps, cleInterne())) {
    return badRequest("Non autorisé.", 401);
  }
  let body;
  try { body = JSON.parse(corps); } catch { return badRequest("Requête invalide."); }
  const action = String(body.action || "");
  const requestId = String(body.requestId || "");
  if (!requestId || !["apercu", "supprimer"].includes(action)) return badRequest("Requête invalide.");

  try {
    if (action === "apercu") {
      const db = await readDb();
      const demande = (db.accountDeletionRequests || []).find((r) => r.id === requestId);
      if (!demande) return badRequest("Demande introuvable.", 404);
      const apercu = await apercuSuppression(db, demande);
      delete apercu.interne;
      return ok({ demande, ...apercu });
    }
    const r = await executerSuppression(requestId, { par: String(body.par || "").slice(0, 200) });
    if (r.erreur) return badRequest(r.erreur, r.statut || 409);
    return ok(r);
  } catch (err) {
    return badRequest(`Action impossible : ${String(err?.message || err).slice(0, 200)}`, 502);
  }
}
