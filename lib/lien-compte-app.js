// Un seul compte pour Koji (T-55, 30 nov. 2026).
//
// L'app Koji connecte l'utilisateur avec Supabase Auth (e-mail, Apple,
// Google). Ses projets, messages, devis et notifications vivent sur le site,
// dans un compte particulier (db.users, accountType "particulier", session
// koji_portal_session). Rien ne reliait les deux : un compte créé dans l'app
// ne voyait rien. Cette règle retrouve, ou crée, le compte particulier du
// site qui correspond à un compte de l'app :
// 1. celui déjà relié à ce compte (supabaseUserId) ;
// 2. sinon celui qui a la même adresse, seulement si Supabase a confirmé
//    l'adresse (sinon n'importe qui pourrait créer un compte avec l'e-mail
//    d'un autre et récupérer ses projets) et s'il n'est pas déjà relié à un
//    autre compte de l'app ;
// 3. sinon un nouveau compte particulier, relié dès sa création.
// Fonction pure : l'appelant lit et écrit le stockage.

const norm = (v) => String(v || "").trim().toLowerCase();
const estParticulier = (u) => u && u.accountType === "particulier";

/** L'adresse du compte de l'app a-t-elle été vérifiée par Supabase ? */
export function adresseConfirmee(authUser = {}) {
  return Boolean(authUser.email && (authUser.email_confirmed_at || authUser.confirmed_at));
}

function nomDe(authUser, email) {
  const m = authUser.user_metadata || {};
  const nom = String(m.name || m.full_name || [m.first_name, m.last_name].filter(Boolean).join(" ") || "").trim();
  return nom || email.split("@")[0] || "Particulier";
}

/**
 * Le compte particulier du site pour ce compte de l'app.
 * Renvoie { compte, cree, modifie } ou { erreur, statut, message }.
 * `nouveau` fabrique { id, portalIdentifier } pour un compte à créer.
 */
export function compteSitePourApp(users = [], authUser = {}, { maintenant = new Date().toISOString(), nouveau } = {}) {
  if (!authUser.id) return { erreur: "session", statut: 401, message: "Session expirée. Reconnectez-vous." };

  const relie = users.find((u) => estParticulier(u) && u.supabaseUserId === authUser.id);
  if (relie) return { compte: relie, cree: false, modifie: false };

  if (!adresseConfirmee(authUser)) {
    return { erreur: "non_confirme", statut: 403, message: "Confirmez d'abord votre adresse e-mail avec le lien reçu." };
  }
  const email = norm(authUser.email);

  const memeAdresse = users.find((u) => estParticulier(u) && norm(u.email) === email);
  if (memeAdresse) {
    if (memeAdresse.supabaseUserId && memeAdresse.supabaseUserId !== authUser.id) {
      return { erreur: "autre_compte", statut: 409, message: "Cet espace Koji est déjà relié à un autre compte." };
    }
    memeAdresse.supabaseUserId = authUser.id;
    // Supabase a vérifié l'adresse : inutile d'attendre encore le lien
    // d'activation du site.
    if (memeAdresse.isActive === false) memeAdresse.isActive = true;
    if (!memeAdresse.name) memeAdresse.name = nomDe(authUser, email);
    memeAdresse.updatedAt = maintenant;
    return { compte: memeAdresse, cree: false, modifie: true };
  }

  const { id, portalIdentifier } = nouveau();
  const compte = {
    id,
    email: authUser.email,
    name: nomDe(authUser, email),
    portalIdentifier,
    accountType: "particulier",
    authProvider: authUser.app_metadata?.provider || "email",
    supabaseUserId: authUser.id,
    isActive: true,
    createdAt: maintenant,
    updatedAt: maintenant,
    personal: {},
    clientAccess: { quoteIds: [], projectIds: [] }
  };
  return { compte, cree: true, modifie: true };
}

/** Ce que l'app reçoit (même forme que les autres connexions particulier). */
export function compteRenvoye(compte) {
  return {
    id: compte.id,
    email: compte.email,
    name: compte.name,
    accountType: compte.accountType,
    portalIdentifier: compte.portalIdentifier,
    clientAccess: compte.clientAccess || {}
  };
}

/** Identifiant sous lequel le téléphone d'un particulier reçoit les push :
 *  l'app enregistre son appareil sous le compte de l'app (Supabase), le
 *  serveur connaît le compte du site. Sans lien, l'identifiant du site. */
export function idPushParticulier(users = [], idSite = "") {
  const u = users.find((x) => estParticulier(x) && x.id === idSite);
  return u?.supabaseUserId || idSite;
}
