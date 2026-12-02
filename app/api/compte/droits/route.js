import { badRequest, ok } from "../../../../lib/http";
import { readDb } from "../../../../lib/db";
import { resolveEntreprise } from "../../../../lib/entreprise-auth";
import { compteursStart, droitsDuCompte } from "../../../../lib/droits-serveur";
import { blocageStart } from "../../../../lib/droits";

// Droits du compte (note v3, lot 2) : formule effective, essai de Pro,
// limites de Start et compteurs du mois (devis envoyés, factures émises,
// chantiers actifs). Lu par le menu (components/Shell.jsx) à chaque page :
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
    blocages: droits.limites ? { gestion: blocageStart("gestion"), reseau: blocageStart("reseau") } : null
  });
}
