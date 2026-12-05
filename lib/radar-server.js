import { loadEntrepriseProfile } from "./entreprise-auth";
import { offreExpiree, palierJetons, PLACES_MAX, placesPrises, positionsAvecEtat, soldeJetons } from "./radar-jetons";
import { categorieChantier, tarifJetons } from "./jetons-tarifs";
import { vueEnchere } from "./radar-enchere";
import { accesRadar, dateOuverture } from "./radar-ouverture";
import { estPionnier } from "./pionniers";

// Accès au Radar avant l'ouverture publique (lib/radar-ouverture.js) :
// pionniers actifs et administrateur.
export const accesRadarPour = (db, userId, admin = false, maintenant = new Date().toISOString()) =>
  accesRadar({ ouverture: dateOuverture(), maintenant, pionnier: estPionnier(db.pionniers || [], userId), admin });

// Solde et ce que l'entreprise peut acheter (prix unitaire, packs selon
// l'offre), tels que les pages du Radar les reçoivent.
export const jetonsPourPage = (ctx) => ({ ...ctx.solde, ...tarifJetons(ctx.palier) });

// Ce que chaque route du Radar côté entreprise partage (PRO-04) : palier
// de jetons, positions avec leur état, solde.
export async function contexteRadar(db, entreprise, maintenant = new Date().toISOString()) {
  const webUser = await loadEntrepriseProfile(entreprise);
  const palier = palierJetons(webUser.plan, webUser.isAdmin);
  const positions = positionsAvecEtat(db, entreprise.userId, maintenant);
  const achats = (db.jetonsAchats || []).filter((a) => a.userId === entreprise.userId);
  const solde = soldeJetons({ palier, positions, achats, maintenant });
  const masques = new Map((db.radarMasques || []).filter((m) => m.userId === entreprise.userId).map((m) => [m.offerId, m]));
  const ouverture = accesRadarPour(db, entreprise.userId, webUser.isAdmin, maintenant);
  return { userId: entreprise.userId, webUser, business: webUser.business || {}, palier, positions, solde, masques, ouverture };
}

// Chantier aux enchères (plus de 60 000 €, lib/radar-enchere.js) : d'après
// le budget estimé par Koji, le même pour toutes les entreprises. Une offre
// où des entreprises étaient déjà positionnées avant les enchères reste au
// régime ordinaire.
export function offreEnEnchere(db, offre, budget) {
  if (offre.enchere) return true;
  if (!categorieChantier(budget).enchere) return false;
  return !(db.chantierPositionnements || []).some((p) => p.offerId === offre.id && !p.enchere && Number(p.jetons) > 0);
}

// Jetons, places et position de l'entreprise sur une offre.
export function decorerOffre(db, offre, ctx, budget, maintenant = new Date().toISOString()) {
  const mienne = ctx.positions.filter((p) => p.pos.offerId === offre.id).sort((a, b) => String(b.pos.createdAt).localeCompare(String(a.pos.createdAt)))[0] || null;
  const prises = placesPrises(db, offre, maintenant);
  const enCours = mienne && (mienne.etat === "attente" || mienne.etat === "rdv" || mienne.etat === "enchere");
  const categorie = categorieChantier(budget);
  const enchere = offreEnEnchere(db, offre, budget) && !offre.enchereClotureLe
    ? vueEnchere(db.chantierPositionnements || [], offre, ctx.userId || ctx.webUser?.id || "", maintenant)
    : null;
  return {
    jetons: mienne?.jetons?.n || categorie.jetons,
    categorie: { id: categorie.id, nom: categorie.nom, tranche: categorie.tranche },
    // Pendant l'enchère, les places se gagnent par la mise (3 meilleures).
    enchere,
    places: { prises, max: PLACES_MAX, complet: !enchere && prises >= PLACES_MAX && !enCours },
    expiree: offreExpiree(offre, maintenant),
    retiree: offre.status === "Retiree",
    masque: ctx.masques.has(offre.id),
    maPosition: mienne ? { etat: mienne.etat, libelle: mienne.libelle, etape: mienne.etape, jetons: mienne.jetons, rdvDate: mienne.rdvDate || "", termine: mienne.termine } : null
  };
}
