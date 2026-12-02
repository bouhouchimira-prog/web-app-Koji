// Retour à la page demandée après la connexion (audit du 1er déc. 2026,
// n° 11 et 30, lot E) : un lien reçu (e-mail de notification, push, devis)
// mène à /client/... ; sans session, la personne passe par la connexion
// puis arrive sur cette page, plus sur /client.
//
// `?next=` n'accepte qu'un chemin du site (jamais une autre adresse : pas de
// redirection ouverte). Sans import Node : utilisé par les pages.

export const CLE_RETOUR_SSO = "koji-retour-connexion";

export function cheminDeRetour(valeur, defaut = "/client") {
  const v = String(valeur || "").trim();
  if (!v || v.length > 500) return defaut;
  if (!v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\")) return defaut;
  if (/[\s\\]/.test(v) || /^\/(api|login|auth|_next)(\/|$|\?)/.test(v)) return defaut;
  return v;
}

/** Lien de connexion du particulier qui ramène à `chemin` ensuite. */
export function lienConnexionAvecRetour(chemin, { motDePasse = false } = {}) {
  const retour = cheminDeRetour(chemin, "");
  const base = `/login?type=particulier${motDePasse ? "&mode=motdepasse" : ""}`;
  return retour && retour !== "/client" ? `${base}&next=${encodeURIComponent(retour)}` : base;
}
