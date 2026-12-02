// Accord aux conditions à l'inscription d'un particulier (audit du 1er déc.
// 2026, n° 13, lot E ; maquettes CLI-01 et PRO-00 vigilance a).
//
// La case n'est jamais pré-cochée ; le serveur refuse de créer un compte
// sans elle, y compris à la première connexion Google ou Apple, et garde la
// date, la version des textes et le moyen d'inscription.
// Sans import Node : utilisé aussi par les pages.

// Date de la version des conditions et de la politique de confidentialité
// acceptées (à changer quand les textes changent, après l'avocat).
export const VERSION_CONDITIONS = "2026-12-02";

export const LIEN_CONDITIONS = "/legal/conditions-particuliers";
export const LIEN_CONFIDENTIALITE = "/legal/confidentialite";

// Information RGPD courte (finalité, durée, droits), sous la case.
export const INFORMATION_RGPD =
  "Koji utilise votre nom et votre adresse e-mail pour créer votre espace, " +
  "transmettre vos demandes aux entreprises que vous choisissez et suivre vos projets. " +
  "Vos données sont gardées tant que votre compte existe et effacées sous 30 jours " +
  "après une demande de suppression ; les devis signés et les factures restent chez " +
  "l'entreprise pendant la durée légale. Vous pouvez les consulter, les corriger, les " +
  "télécharger ou les supprimer depuis Paramètres › Mes données, ou en écrivant à " +
  "contact@getkoji.io.";

export const MESSAGE_CONSENTEMENT_REQUIS =
  "Acceptez les conditions d'utilisation et la politique de confidentialité pour créer votre compte.";
export const CODE_CONSENTEMENT_REQUIS = "consentement_requis";

/** La requête porte-t-elle l'accord explicite ? (true seulement, jamais « on » ou 1) */
export function consentementDonne(body) {
  return body?.consentement === true;
}

/** Garde l'accord sur le compte (date, version des textes, moyen). */
export function enregistrerConsentement(user, { moyen = "formulaire", maintenant = new Date().toISOString() } = {}) {
  if (!user) return user;
  user.consentementInscriptionLe = maintenant;
  user.consentementInscription = { le: maintenant, version: VERSION_CONDITIONS, moyen };
  return user;
}

// Accord donné avant de partir chez Google ou Apple : gardé le temps de
// l'aller-retour (sessionStorage), valable 30 minutes.
export const CLE_CONSENTEMENT_SSO = "koji-consentement-inscription";
const DUREE_ACCORD_SSO_MS = 30 * 60 * 1000;

export function accordSsoValide(valeur, maintenant = Date.now()) {
  const t = Number(valeur);
  return Number.isFinite(t) && t <= maintenant && maintenant - t < DUREE_ACCORD_SSO_MS;
}
