// Enchère des chantiers de plus de 60 000 € (propositions d'Imed, 4 déc.,
// point 6). Pur, sans accès réseau.
//
// - Ce qui est mis aux enchères : la place au rendez-vous, pas le chantier ;
//   le prix des travaux se négocie ensuite librement avec le client.
// - Enchère visible pendant 48 h à partir de la publication du chantier.
// - Mise de départ : 25 jetons. On ne mise que ce qu'on a dans son solde
//   (l'artisan achète ce qui manque depuis l'écran de l'enchère, puis mise).
// - Une mise peut seulement monter. Les jetons misés sont réservés.
// - À la fin : les 3 meilleures mises obtiennent la place (à égalité, la
//   plus ancienne passe devant) ; leurs jetons restent réservés et ne sont
//   débités qu'au rendez-vous accepté ; les autres récupèrent tout.
// - Koji ne mise jamais.
import { MISE_MINIMALE_ENCHERE } from "./jetons-tarifs.js";

export const DUREE_ENCHERE_HEURES = 48;
export const GAGNANTS_ENCHERE = 3;
const HEURE = 3600000;
const t = (v) => new Date(v || 0).getTime();

export const finEnchere = (offre = {}) => new Date(t(offre.publishedAt || offre.createdAt) + DUREE_ENCHERE_HEURES * HEURE).toISOString();
export const enchereOuverte = (offre, maintenant = new Date().toISOString()) => t(maintenant) < t(finEnchere(offre));

// Mises en cours sur une offre (positions d'enchère encore actives), de la
// meilleure à la moins bonne ; à égalité, la plus ancienne devant.
export function classementMises(positions = [], offerId) {
  return positions
    .filter((p) => p.offerId === offerId && p.enchere && p.status === "Active" && !p.enchereResultat)
    .sort((a, b) => (Number(b.jetons) || 0) - (Number(a.jetons) || 0) || t(a.miseLe || a.createdAt) - t(b.miseLe || b.createdAt));
}

// Ce que voit une entreprise : les mises (montants seulement, sans nom),
// la sienne, son rang, le temps restant.
export function vueEnchere(positions = [], offre = {}, entrepriseUserId = "", maintenant = new Date().toISOString()) {
  const classement = classementMises(positions, offre.id);
  const rang = classement.findIndex((p) => p.entrepriseUserId === entrepriseUserId);
  const fin = finEnchere(offre);
  const reste = Math.max(0, t(fin) - t(maintenant));
  return {
    ouverte: reste > 0,
    finLe: fin,
    heuresRestantes: Math.ceil(reste / HEURE),
    miseMinimale: MISE_MINIMALE_ENCHERE,
    gagnants: GAGNANTS_ENCHERE,
    nombreMises: classement.length,
    mises: classement.map((p, i) => ({ rang: i + 1, jetons: Number(p.jetons) || 0, moi: p.entrepriseUserId === entrepriseUserId })),
    maMise: rang >= 0 ? Number(classement[rang].jetons) || 0 : 0,
    monRang: rang >= 0 ? rang + 1 : null,
    // Mise à dépasser pour entrer dans les 3 meilleures (pour une entreprise
    // qui n'y est pas encore).
    seuil: classement.length >= GAGNANTS_ENCHERE ? Number(classement[GAGNANTS_ENCHERE - 1].jetons) || 0 : 0
  };
}

// Contrôle d'une mise. [solde] : jetons disponibles (hors mise déjà placée
// sur cette enchère, déjà réservée). Renvoie { erreur, manque? } ou { mise }.
export function validerMise({ mise, maMise = 0, solde = 0, ouverte = true } = {}) {
  if (!ouverte) return { erreur: "L'enchère est terminée." };
  const n = Math.floor(Number(mise));
  if (!Number.isFinite(n) || n < MISE_MINIMALE_ENCHERE) return { erreur: `La mise de départ est de ${MISE_MINIMALE_ENCHERE} jetons.` };
  if (n <= maMise) return { erreur: `Votre mise est déjà de ${maMise} jetons : elle peut seulement monter.` };
  const ajout = n - maMise;
  if (ajout > solde) return { erreur: `Il vous manque ${ajout - solde} jeton${ajout - solde > 1 ? "s" : ""} pour miser ${n}. On ne mise que les jetons qu'on a.`, manque: ajout - solde };
  return { mise: n };
}

// Résultat d'une enchère terminée : les 3 meilleures mises gagnent.
export function resultatEnchere(positions = [], offerId) {
  const classement = classementMises(positions, offerId);
  return {
    gagnantes: classement.slice(0, GAGNANTS_ENCHERE),
    perdantes: classement.slice(GAGNANTS_ENCHERE)
  };
}
