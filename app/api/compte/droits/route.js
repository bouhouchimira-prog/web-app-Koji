import { badRequest, ok } from "../../../../lib/http";
import { readDb } from "../../../../lib/db";
import { resolveEntreprise } from "../../../../lib/entreprise-auth";
import { compteursStart, droitsDuCompte } from "../../../../lib/droits-serveur";
import { blocageStart } from "../../../../lib/droits";

// Droits du compte : formule effective, essai de Pro, limite de documents de
// Start et Standard et compteur du mois (devis, factures, avenants pour ses
// propres clients). Lu par le menu (components/Shell.jsx) à chaque page :
// le profil gardé dans le navigateur date de la connexion.
export async function GET(request) {
  const entreprise = await resolveEntreprise(request);
  if (!entreprise) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const { droits } = await droitsDuCompte(entreprise.userId);
  const compteurs = droits.limites ? await compteursStart(entreprise.userId, await readDb()) : null;
  return ok({
    droits,
    compteurs,
    // Ce que propose l'écran de blocage pour un accès non inclus.
    blocages: droits.limites ? { gestion: blocageStart("gestion", droits.formule), reseau: blocageStart("reseau", droits.formule) } : null
  });
}
