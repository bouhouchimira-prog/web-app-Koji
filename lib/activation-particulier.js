import { compteSuspendu } from "./moderation.js";

// Compte Koji (particulier) jamais activé (audit du 1er déc. 2026, n° 16).
// Avant : lien d'activation expiré ou e-mail jamais reçu = compte bloqué pour
// de bon (pas de renvoi, réinscription refusée, code jamais envoyé, la
// réinitialisation n'activait pas). Désormais :
// - on peut redemander le lien d'activation (/api/auth/resend-activation) ;
// - toute preuve que la personne reçoit les e-mails de l'adresse active le
//   compte : lien de réinitialisation du mot de passe, ou code reçu par
//   e-mail (« Retrouver mon projet »).
//
// Logique pure, testée dans tests/unit/activation-particulier.test.js.

export const ACTIVATION_TTL_MS = 48 * 60 * 60 * 1000;

const normaliser = (email) => String(email || "").trim().toLowerCase();

/** Compte particulier de cette adresse, actif ou non. */
export function compteParticulierParEmail(users, email) {
  const adresse = normaliser(email);
  if (!adresse) return null;
  return (users || []).find((u) => u?.accountType === "particulier" && normaliser(u.email) === adresse) || null;
}

/** Compte qui attend encore son activation (et n'est pas suspendu). */
export function attendActivation(user) {
  return Boolean(user && user.accountType === "particulier" && user.isActive === false && !compteSuspendu(user));
}

/**
 * Nouveau lien d'activation : nouveau jeton valable 48 heures, l'ancien ne
 * marche plus. Renvoie le jeton, ou "" si le compte n'attend pas
 * d'activation (déjà actif, suspendu, inconnu) : rien n'est alors envoyé.
 */
export function preparerNouveauLienActivation(user, { nouveauJeton, maintenant = Date.now() }) {
  if (!attendActivation(user)) return "";
  user.activationToken = nouveauJeton();
  user.activationExpiresAt = new Date(maintenant + ACTIVATION_TTL_MS).toISOString();
  user.updatedAt = new Date(maintenant).toISOString();
  return user.activationToken;
}

/**
 * La personne vient de prouver qu'elle reçoit les e-mails de l'adresse :
 * le compte s'active. Renvoie true s'il a changé.
 *
 * [oublierMotDePasse] : pour une preuve qui ne fixe pas de mot de passe
 * (code reçu par e-mail). Le mot de passe choisi à l'inscription n'a jamais
 * été rattaché à l'adresse : quelqu'un a pu s'inscrire avec l'adresse d'un
 * autre et attendre que le vrai titulaire active le compte pour y entrer.
 * On l'efface donc ; la personne en choisit un dans son Profil ou par
 * « Mot de passe oublié ».
 */
export function activerParPreuveEmail(user, { oublierMotDePasse = false, maintenant = Date.now() } = {}) {
  if (!user || user.isActive !== false) return false;
  user.isActive = true;
  user.activationToken = null;
  user.activationExpiresAt = null;
  user.emailVerifiedAt = new Date(maintenant).toISOString();
  user.updatedAt = user.emailVerifiedAt;
  if (oublierMotDePasse) {
    delete user.passwordHash;
    delete user.passwordSalt;
    delete user.password;
  }
  return true;
}

export const CODE_COMPTE_NON_ACTIVE = "compte_non_active";
