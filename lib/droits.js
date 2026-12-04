// Droits d'une entreprise selon sa formule (note d'ABL v3 du 2 décembre,
// partie 2 ; lot 2). Pur, sans accès réseau : le serveur l'appelle avec le
// profil lu en base (lib/droits-serveur.js), l'écran avec ce que /api/compte
// renvoie.
//
// - Formule souscrite : Business, Pro (dont les anciens « active »,
//   « subscribed », « premium » et les comptes _grandfathered), sinon Start
//   (plan « trial » en base : c'est le compte gratuit).
// - Essai : un compte Start a Pro gratuit 30 jours à l'inscription, à partir
//   de sa première connexion (_trialStartedAt) ou, à défaut, de sa création.
// - Start : 1 devis envoyé par mois (hors réponses au Radar ; ceux de la
//   KojiPage comptent), 1 facture émise par mois (acompte compris), pas
//   d'avenant, 3 chantiers actifs, pas de fournitures / bibliothèque / Mes
//   prix / dépenses, Réseau pro en vitrine.
import { ESSAI_PRO_JOURS, LIMITES_START, MODULES, PRIX } from "./offres.js";

const JOUR = 86400000;
const PRO = new Set(["pro", "premium", "active", "subscribed"]);

export function formuleSouscrite(user = {}) {
  if (user.isAdmin) return "business";
  const plan = String(user.plan || "").toLowerCase();
  if (plan === "business") return "business";
  if (PRO.has(plan)) return "pro";
  return "start";
}

// Essai de Pro : { actif, debutLe, finLe, joursRestants } pour un compte
// Start qui a une date de départ ; null sinon.
export function essaiPro(user = {}, maintenant = new Date().toISOString()) {
  if (formuleSouscrite(user) !== "start") return null;
  const debut = user.trialStartedAt || user.createdAt || "";
  const t = new Date(debut).getTime();
  if (!debut || !Number.isFinite(t)) return null;
  const fin = t + ESSAI_PRO_JOURS * JOUR;
  const reste = fin - new Date(maintenant).getTime();
  return {
    actif: reste > 0,
    debutLe: new Date(t).toISOString(),
    finLe: new Date(fin).toISOString(),
    joursRestants: Math.max(0, Math.ceil(reste / JOUR))
  };
}

export function droits(user = {}, maintenant = new Date().toISOString()) {
  const souscrite = formuleSouscrite(user);
  const essai = essaiPro(user, maintenant);
  const formule = souscrite === "start" && essai?.actif ? "pro" : souscrite;
  const start = formule === "start";
  return {
    formule,
    formuleSouscrite: souscrite,
    essai,
    limites: start ? { ...LIMITES_START } : null,
    avenants: !start,
    gestion: !start,
    reseau: !start
  };
}

// Mois civil à Paris, « AAAA-MM ».
export function moisParis(iso = new Date().toISOString()) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit" }).format(d);
}

// Date du premier envoi d'un devis : premierEnvoiLe (posé au premier envoi),
// sinon sentAt pour les devis envoyés avant le lot 2.
export const premierEnvoi = (devis = {}) => devis.premierEnvoiLe || devis.sentAt || "";

// Un devis compte-t-il dans la limite de Start ? Les réponses au Radar non.
export const devisCompte = (devis = {}) => !devis.chantierOffreId && !devis.internalOnly;

// Devis envoyés pour la première fois ce mois-ci, qui comptent.
export function devisEnvoyesCeMois(listeDevis = [], maintenant = new Date().toISOString()) {
  const mois = moisParis(maintenant);
  return listeDevis.filter((d) => devisCompte(d) && premierEnvoi(d) && moisParis(premierEnvoi(d)) === mois).length;
}

// Factures émises ce mois-ci (acomptes compris, avoirs non) : emiseLe posé
// à la première émission, sinon issuedAt.
export const emission = (f = {}) => f.emiseLe || f.issuedAt || "";
export function facturesEmisesCeMois(factures = [], userId, maintenant = new Date().toISOString()) {
  const mois = moisParis(maintenant);
  return factures.filter((f) => (!userId || f.userId === userId) && f.kind !== "avoir" && emission(f) && moisParis(emission(f)) === mois).length;
}

// Chantiers actifs : ni terminés, ni archivés, ni simples supports d'un
// devis pas encore signé (« Devis genere », créés avec le devis, puis
// « En attente signature » une fois le devis envoyé).
const INACTIFS = new Set(["termine", "terminé", "archive", "archivé", "devis genere", "devis généré", "en attente signature"]);
export const chantierActif = (c = {}) => !c.archivedAt && !c.archived_at && !INACTIFS.has(String(c.status || "").trim().toLowerCase());

// Contenu de l'écran de blocage : Pro d'abord, puis le module de la note.
const MODULE_PAR_BLOCAGE = { devis: "devis", avenant: "devis", facture: "facturation", gestion: "achats", depenses: "gestion" };
export function blocageStart(quoi) {
  const idModule = MODULE_PAR_BLOCAGE[quoi] || null;
  const module = idModule ? MODULES.start.find((m) => m.id === idModule) : null;
  const textes = {
    devis: `Start permet d'envoyer ${LIMITES_START.devisEnvoyesMois} devis par mois. Vous l'avez déjà envoyé ce mois-ci.`,
    facture: `Start permet d'émettre ${LIMITES_START.facturesMois} facture par mois, acompte compris. Vous l'avez déjà émise ce mois-ci.`,
    // Textes neutres : ils s'affichent aussi tels quels dans l'app Koji Pro,
    // qui ne vend rien (App Store 3.1.3(f)). L'écran du site ajoute Pro et le
    // module (components/BlocageStart.jsx).
    avenant: "Les avenants ne sont pas inclus dans Start.",
    chantier: `Start permet ${LIMITES_START.chantiersActifs} chantiers actifs en même temps. Terminez ou archivez un chantier pour en ouvrir un autre.`,
    reseau: "Avec Start, le Réseau pro est en vitrine : vous voyez les offres, sans postuler ni contacter les entreprises.",
    gestion: "Fournitures, bibliothèque et Mes prix ne sont pas inclus dans Start.",
    depenses: "Les dépenses par chantier et l'export pour le comptable ne sont pas inclus dans Start."
  };
  return {
    quoi,
    message: textes[quoi] || "Cette fonction n'est pas incluse dans Start.",
    pro: { prix: PRIX.pro.mois, an: PRIX.pro.an },
    module: module ? { id: module.id, nom: module.nom, prix: module.ttc, contenu: module.contenu } : null
  };
}

// Réponse d'un refus pour une limite de Start (402, lue par lib/client-api).
export function refusStart(quoi) {
  const blocage = blocageStart(quoi);
  return { error: blocage.message, upgradeRequired: true, code: "limite_start", blocage };
}
