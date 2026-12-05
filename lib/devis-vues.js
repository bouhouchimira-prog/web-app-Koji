// Ouvertures d'un devis envoyé par le client (maquette PRO-03.3, « ouvert
// deux fois, dernière fois hier » ; audit 5, n° 11). Compte les ouvertures
// du lien de signature et de l'espace Koji Client :
// - viewedAt : la première ouverture (inchangée ensuite) ;
// - vuesNombre : le nombre d'ouvertures ;
// - derniereVueLe : la dernière.
// Une réouverture moins de 30 minutes après la précédente (page rechargée)
// ne compte pas.

export const VUE_INTERVALLE_MS = 30 * 60 * 1000;

/**
 * Champs web_extras après une ouverture, ou null si rien ne change (devis
 * signé, ouverture trop proche de la précédente).
 */
export function vuesApresOuverture(extras = {}, { maintenant = new Date().toISOString() } = {}) {
  if (extras.signatureStatus === "Signe") return null;
  const derniere = Date.parse(extras.derniereVueLe || extras.viewedAt || "");
  const t = Date.parse(maintenant);
  if (Number.isFinite(derniere) && Number.isFinite(t) && t - derniere < VUE_INTERVALLE_MS) return null;
  const avant = Number(extras.vuesNombre) || (extras.viewedAt ? 1 : 0);
  return {
    viewedAt: extras.viewedAt || maintenant,
    vuesNombre: avant + 1,
    derniereVueLe: maintenant
  };
}

const NOMBRES = ["", "une", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix"];

/** « deux fois », « 12 fois ». */
export function foisEnLettres(n) {
  const k = Math.max(0, Math.floor(Number(n) || 0));
  return `${NOMBRES[k] || k} fois`;
}
