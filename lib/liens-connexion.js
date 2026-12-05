// Pages de connexion et d'inscription selon le type de compte (audit du
// 1er déc. 2026, n° 17, 24, 32, 35). « /login » sans type renvoie vers « / » :
// tous les liens de retour doivent dire quel univers ouvrir.
// Koji (particulier) : /login?type=particulier (« Retrouver mon projet »),
// ou l'écran du mot de passe avec mode=motdepasse.
// Koji Pro (entreprise) : /login?type=entreprise et /signup?type=entreprise.

const estParticulier = (type) => type === "particulier";

export function lienConnexion(type, { motDePasse = false } = {}) {
  if (!estParticulier(type)) return "/login?type=entreprise";
  return motDePasse ? "/login?type=particulier&mode=motdepasse" : "/login?type=particulier";
}

// « / » selon le compte gardé dans le navigateur (koji-user) : visiteur,
// membre d'une entreprise (tableau de bord Pro) ou particulier connecté, à
// envoyer sur /client. Avant, le particulier recevait le tableau de bord Pro,
// dont les appels refusés effaçaient sa session (audit n° 32).
export function statutAccueil(compte) {
  if (!compte?.id) return "guest";
  return compte.accountType === "particulier" ? "particulier" : "member";
}

export function lienInscription(type) {
  return estParticulier(type) ? "/login?type=particulier&mode=inscription" : "/signup?type=entreprise";
}
