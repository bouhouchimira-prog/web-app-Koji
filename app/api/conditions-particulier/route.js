import { ok } from "../../../lib/http";
import { conditionsParticulier } from "../../../lib/consentement-inscription";

// Conditions du particulier, telles que le site les montre : version des
// textes, liens des deux pages, phrase de la case et information RGPD.
// Publique (aucune donnée de compte). L'app Koji la lit au démarrage pour
// afficher exactement les conditions du site (décision du 5 déc. 2026).
export async function GET() {
  return ok(conditionsParticulier());
}
