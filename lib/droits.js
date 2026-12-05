// Droits d'une entreprise selon sa formule (note d'ABL v3 du 2 décembre,
// revue par les propositions d'Imed appliquées le 4 décembre). Pur, sans
// accès réseau : le serveur l'appelle avec le profil lu en base
// (lib/droits-serveur.js), l'écran avec ce que /api/compte/droits renvoie.
//
// - Formule souscrite : Business, Pro (dont les anciens « active »,
//   « subscribed », « premium » et les comptes _grandfathered), Standard,
//   sinon Start (plan « trial » en base : c'est le compte gratuit).
// - Essai : un compte Start a Pro gratuit 30 jours à l'inscription, à partir
//   de sa première connexion (_trialStartedAt) ou, à défaut, de sa création.
// - Start et Standard : 3 et 8 documents par mois pour ses propres clients
//   (devis envoyé, facture émise ou avenant, un seul compteur). Les
//   documents d'un chantier trouvé sur Koji (Radar) ne comptent jamais.
//   Pas de fournitures / bibliothèque / Mes prix / dépenses ; Réseau pro
//   visible sans postuler.
import { DOCUMENTS_MOIS, ESSAI_PRO_JOURS, PRIX } from "./offres.js";

const JOUR = 86400000;
const PRO = new Set(["pro", "premium", "active", "subscribed"]);
const NOMS = { start: "Start", standard: "Standard", pro: "Pro", business: "Business" };

export function formuleSouscrite(user = {}) {
  if (user.isAdmin) return "business";
  const plan = String(user.plan || "").toLowerCase();
  if (plan === "business") return "business";
  if (PRO.has(plan)) return "pro";
  if (plan === "standard") return "standard";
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
  const limitee = formule === "start" || formule === "standard";
  return {
    formule,
    formuleSouscrite: souscrite,
    essai,
    limites: limitee ? { documentsMois: DOCUMENTS_MOIS[formule] } : null,
    avenants: true,
    gestion: !limitee,
    reseau: !limitee
  };
}

// Mois civil à Paris, « AAAA-MM ».
export function moisParis(iso = new Date().toISOString()) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit" }).format(d);
}
const duMois = (iso, mois) => Boolean(iso) && moisParis(iso) === mois;

// Date du premier envoi d'un devis : premierEnvoiLe (posé au premier envoi),
// sinon sentAt pour les devis envoyés avant le lot 2.
export const premierEnvoi = (devis = {}) => devis.premierEnvoiLe || devis.sentAt || "";

// Un devis compte-t-il dans la limite ? Pas une réponse au Radar (chantier
// trouvé sur Koji), ni un devis interne.
export const devisCompte = (devis = {}) => !devis.chantierOffreId && !devis.internalOnly;

// Devis envoyés pour la première fois ce mois-ci, qui comptent.
export function devisEnvoyesCeMois(listeDevis = [], maintenant = new Date().toISOString()) {
  const mois = moisParis(maintenant);
  return listeDevis.filter((d) => devisCompte(d) && duMois(premierEnvoi(d), mois)).length;
}

// Devis d'un chantier trouvé sur Koji : leurs factures et avenants ne
// comptent pas non plus.
export const devisKoji = (listeDevis = []) => new Set(listeDevis.filter((d) => d.chantierOffreId).map((d) => d.id));

// Factures émises ce mois-ci (acomptes compris, avoirs non) : emiseLe posé
// à la première émission, sinon issuedAt.
export const emission = (f = {}) => f.emiseLe || f.issuedAt || "";
export function facturesEmisesCeMois(factures = [], userId, maintenant = new Date().toISOString(), koji = new Set()) {
  const mois = moisParis(maintenant);
  return factures.filter((f) => (!userId || f.userId === userId) && f.kind !== "avoir" && !koji.has(f.quoteId) && duMois(emission(f), mois)).length;
}

// Avenants émis ce mois-ci (envoyés au client ou signés sur place) :
// emisLe posé à la première émission.
export const emissionAvenant = (a = {}) => a.emisLe || a.sentAt || a.signedAt || "";
export function avenantsEmisCeMois(avenants = [], userId, maintenant = new Date().toISOString(), koji = new Set()) {
  const mois = moisParis(maintenant);
  return avenants.filter((a) => (!userId || a.userId === userId) && !koji.has(a.quoteId) && duMois(emissionAvenant(a), mois)).length;
}

// Un seul compteur : devis + factures + avenants du mois pour ses propres
// clients.
export function documentsCeMois({ devis = [], factures = [], avenants = [], userId, maintenant = new Date().toISOString() } = {}) {
  const koji = devisKoji(devis);
  return devisEnvoyesCeMois(devis, maintenant) + facturesEmisesCeMois(factures, userId, maintenant, koji) + avenantsEmisCeMois(avenants, userId, maintenant, koji);
}

// Chantiers actifs (gardé pour l'affichage) : ni terminés, ni archivés, ni
// simples supports d'un devis pas encore signé.
const INACTIFS = new Set(["termine", "terminé", "archive", "archivé", "devis genere", "devis généré", "en attente signature"]);
export const chantierActif = (c = {}) => !c.archivedAt && !c.archived_at && !INACTIFS.has(String(c.status || "").trim().toLowerCase());

// Contenu de l'écran de blocage : Pro d'abord, puis Standard pour un compte
// Start à court de documents. Textes neutres : ils s'affichent aussi tels
// quels dans l'app Koji Pro, qui ne vend rien (App Store 3.1.3(f)) ; l'écran
// du site ajoute les offres (components/BlocageStart.jsx).
export function blocageStart(quoi, formule = "start") {
  const nom = NOMS[formule] || "Start";
  const n = DOCUMENTS_MOIS[formule] ?? DOCUMENTS_MOIS.start;
  const textes = {
    document: `${nom} permet ${n} documents par mois pour vos propres clients (devis, facture ou avenant). Vous les avez utilisés ce mois-ci. Les chantiers trouvés sur Koji ne comptent jamais.`,
    reseau: "Avec Start et Standard, le Réseau pro est visible : vous voyez les offres, sans postuler ni contacter les entreprises.",
    gestion: "Fournitures, bibliothèque et Mes prix ne sont pas inclus dans Start ni dans Standard.",
    depenses: "Les dépenses par chantier et l'export pour le comptable ne sont pas inclus dans Start ni dans Standard."
  };
  return {
    quoi,
    message: textes[quoi] || `Cette fonction n'est pas incluse dans ${nom}.`,
    pro: { prix: PRIX.pro.mois, an: PRIX.pro.an },
    standard: quoi === "document" && formule === "start" ? { prix: PRIX.standard.mois, documents: DOCUMENTS_MOIS.standard } : null
  };
}

// Réponse d'un refus pour une limite (402, lue par lib/client-api).
export function refusStart(quoi, formule = "start") {
  const blocage = blocageStart(quoi, formule);
  return { error: blocage.message, upgradeRequired: true, code: "limite_start", blocage };
}
