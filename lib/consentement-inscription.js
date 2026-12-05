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

// Apps Koji installées avant le lot E (iPhone build 80, Android 93 et plus
// anciennes) : elles appellent /api/auth/particulier-depuis-app avec « {} »,
// sans le champ `consentement`, et ne savent pas lire le refus 409. Le
// refus leur fermait l'espace de tout nouveau compte : retour à « Retrouver
// mon projet », dont le code ne part jamais puisque l'espace n'existe pas
// (panne du 5 déc. 2026). Les apps d'après envoient toujours le champ,
// `true` ou `false` : son absence désigne donc une app d'avant.
export function appSansChampAccord(body) {
  return !body || typeof body !== "object" || !Object.prototype.hasOwnProperty.call(body, "consentement");
}

/**
 * Espace créé pour une app d'avant le lot E : on ne prétend pas avoir reçu
 * l'accord (la case était cochée à l'inscription par e-mail dans l'app, mais
 * rien n'a été transmis). La trace permet de le redemander plus tard.
 */
export function noterAccordNonTransmis(user, { moyen = "app", maintenant = new Date().toISOString() } = {}) {
  if (!user) return user;
  user.consentementNonTransmis = { le: maintenant, moyen };
  return user;
}

// Une seule source pour le site ET pour l'app (décision du 5 déc. 2026 :
// « l'application applique les conditions du site »). L'app Koji lit ces
// valeurs par /api/conditions-particulier et les affiche telles quelles ;
// sa copie intégrée ne sert que sans réseau.
export const LIBELLE_ACCORD = "J'accepte les conditions d'utilisation et la politique de confidentialité de Koji.";

export function conditionsParticulier() {
  return {
    version: VERSION_CONDITIONS,
    lienConditions: LIEN_CONDITIONS,
    lienConfidentialite: LIEN_CONFIDENTIALITE,
    libelle: LIBELLE_ACCORD,
    information: INFORMATION_RGPD,
    message: MESSAGE_CONSENTEMENT_REQUIS
  };
}

/**
 * Version des textes que la personne a eue sous les yeux : celle du site,
 * sauf si l'app déclare en avoir montré une autre (copie intégrée, sans
 * réseau). On garde alors la sienne : la trace dit ce qui a été accepté.
 */
export function versionAcceptee(body) {
  const v = String(body?.version || "");
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : VERSION_CONDITIONS;
}

/**
 * Ce compte doit-il encore accepter les conditions ? Oui s'il n'a aucun
 * accord enregistré : compte d'avant le 2 déc. 2026, ou espace créé par une
 * app qui ne transmettait pas l'accord. Le site et l'app le demandent alors
 * à l'ouverture (/api/client/consentement).
 */
export function accordManquant(user) {
  return Boolean(user) && !user.consentementInscription?.le;
}

/** Garde l'accord sur le compte (date, version des textes, moyen). */
export function enregistrerConsentement(user, { moyen = "formulaire", maintenant = new Date().toISOString(), version = VERSION_CONDITIONS } = {}) {
  if (!user) return user;
  user.consentementInscriptionLe = maintenant;
  user.consentementInscription = { le: maintenant, version, moyen };
  delete user.consentementNonTransmis;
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
