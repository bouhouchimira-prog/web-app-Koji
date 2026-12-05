// Suivi du Radar après le positionnement (audit du 1er déc., messagerie et
// mise en relation, lignes 39, 40, 52 et 59) :
// - « Relancer » le client depuis Mes positions, une seule fois, 48 h au
//   moins après le dernier message de l'entreprise, tant qu'il n'a pas
//   répondu ;
// - « M'alerter si une place se libère » sur un chantier complet ;
// - côté client, les propositions d'une même demande reçues le même jour
//   regroupées en une notification (« 3 propositions reçues ») ;
// - côté entreprise, une notification quand ses jetons réservés lui sont
//   rendus faute de réponse ou parce que le chantier a expiré (tâche du
//   matin, app/api/cron/relances).
// Règles pures, testées dans tests/unit/lot-g2-messagerie.test.js.
import { randomUUID } from "node:crypto";
import { etatPosition, paris, PLACES_MAX, placesPrises, offreExpiree } from "./radar-jetons.js";
import { notifierEntreprise } from "./notifications-entreprise.js";

export const RELANCE_HEURES = 48;
// Rendus plus anciens : pas de notification (première passe après la mise
// en ligne, rien d'utile à annoncer des semaines plus tard).
const RENDU_RECENT_JOURS = 3;
const H = 3600000;
const t = (v) => new Date(v || 0).getTime();
const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;
const court = (s, max) => {
  const x = String(s || "").replace(/\s+/g, " ").trim();
  return x.length > max ? `${x.slice(0, max - 1).trimEnd()}…` : x;
};

/**
 * La relance est-elle possible ? { possible, raison } ; `raison` explique
 * pourquoi le bouton n'est pas proposé (affichée au survol).
 */
export function relancePossible(pos = {}, { offre = null, messages = [], maintenant = new Date().toISOString() } = {}) {
  if (pos.status !== "Active") return { possible: false, raison: "Position retirée." };
  const etat = etatPosition(pos, { offre, messages, maintenant });
  if (etat.etat !== "attente") return { possible: false, raison: "Plus en attente." };
  if (pos.relanceLe) return { possible: false, raison: "Client déjà relancé." };
  const fil = (messages || []).filter((m) => m.offerId === pos.offerId && m.entrepriseUserId === pos.entrepriseUserId);
  if (fil.some((m) => m.senderType === "particulier" && t(m.createdAt) >= t(pos.createdAt))) return { possible: false, raison: "Le client a répondu : écrivez-lui dans le fil." };
  const dernier = fil.filter((m) => m.senderType === "entreprise").map((m) => t(m.createdAt)).sort((a, b) => b - a)[0] || t(pos.createdAt);
  if (t(maintenant) - dernier < RELANCE_HEURES * H) return { possible: false, raison: `Relance possible ${RELANCE_HEURES} h après votre dernier message.` };
  return { possible: true, raison: "" };
}

/** Message de relance proposé (modifiable avant l'envoi). */
export function messageRelance({ prenom = "", entreprise = "" } = {}) {
  const qui = [prenom, entreprise ? `${prenom ? "de " : ""}${entreprise}` : ""].filter(Boolean).join(" ");
  return `Bonjour, ${qui ? `c'est ${qui}. ` : ""}Je reviens vers vous au sujet de votre projet : avez-vous pu regarder ma proposition ? Je peux passer pour une visite au créneau qui vous arrange.`;
}

/**
 * Tâche du matin : prévient chaque entreprise dont les jetons réservés ont
 * été rendus faute de réponse ou parce que le chantier a expiré (une fois
 * par position). Les autres retours (demande retirée, autre entreprise
 * choisie) sont déjà annoncés au moment du geste du client. Renvoie les
 * notifications créées.
 */
export function passerJetonsRendus(db, maintenant = new Date().toISOString()) {
  const offres = new Map((db.chantierOffres || []).map((o) => [o.id, o]));
  const faites = [];
  for (const pos of db.chantierPositionnements || []) {
    if (pos.status !== "Active" || !(Number(pos.jetons) > 0) || pos.renduNotifieLe) continue;
    const offre = offres.get(pos.offerId);
    const e = etatPosition(pos, { offre, messages: db.chantierOffreMessages, maintenant });
    if (e.etat !== "expiree") continue;
    pos.renduNotifieLe = maintenant;
    if (t(maintenant) - t(e.jetons.le) > RENDU_RECENT_JOURS * 24 * H) continue;
    const n = notifierEntreprise(db, {
      userId: pos.entrepriseUserId,
      type: "radar.jetons_rendus",
      cle: `radar:${pos.offerId}`,
      title: `${pluriel(Number(pos.jetons), "jeton rendu", "jetons rendus")} sur votre solde`,
      message: `${court(offre?.description, 90)} · ${e.etape.toLowerCase()}`,
      offerId: pos.offerId,
      actionUrl: "/marketplace/positions",
      actionLabel: "Mes positions"
    }, { particulierUserId: offre?.userId || "", maintenant });
    if (n) faites.push(n);
  }
  return faites;
}

/** « M'alerter si une place se libère » : une alerte par entreprise et par chantier. */
export function demanderAlertePlace(db, { offerId, entrepriseUserId, maintenant = new Date().toISOString() } = {}) {
  if (!offerId || !entrepriseUserId) return null;
  if (!Array.isArray(db.radarAlertesPlace)) db.radarAlertesPlace = [];
  const deja = db.radarAlertesPlace.find((a) => a.offerId === offerId && a.entrepriseUserId === entrepriseUserId);
  if (deja) return deja;
  const a = { id: `alerte-${randomUUID()}`, offerId, entrepriseUserId, createdAt: maintenant };
  db.radarAlertesPlace.push(a);
  return a;
}

export function alertePlaceDemandee(db, offerId, entrepriseUserId) {
  return (db.radarAlertesPlace || []).some((a) => a.offerId === offerId && a.entrepriseUserId === entrepriseUserId);
}

/**
 * Prévient les entreprises en attente d'une place libre ; une alerte
 * servie ou devenue sans objet (demande retirée, choisie ou expirée) est
 * retirée. `offerId` limite la passe à un chantier (position retirée).
 */
export function passerAlertesPlace(db, maintenant = new Date().toISOString(), { offerId = "" } = {}) {
  const offres = new Map((db.chantierOffres || []).map((o) => [o.id, o]));
  const faites = [];
  const restent = [];
  for (const a of db.radarAlertesPlace || []) {
    if (offerId && a.offerId !== offerId) { restent.push(a); continue; }
    const offre = offres.get(a.offerId);
    if (!offre || offre.status !== "Publiee" || offre.attribueeA || offreExpiree(offre, maintenant)) continue;
    if (placesPrises(db, offre, maintenant) >= PLACES_MAX) { restent.push(a); continue; }
    const n = notifierEntreprise(db, {
      userId: a.entrepriseUserId,
      type: "radar.place_libre",
      cle: `radar-offre:${a.offerId}`,
      title: "Une place s'est libérée sur un chantier",
      message: court(offre.description, 120),
      offerId: a.offerId,
      actionUrl: `/marketplace/${encodeURIComponent(a.offerId)}`,
      actionLabel: "Me positionner"
    }, { particulierUserId: offre.userId, maintenant });
    if (n) faites.push(n);
  }
  db.radarAlertesPlace = restent;
  return faites;
}

const jourParis = (iso) => paris(iso).toISOString().slice(0, 10);

/**
 * Notification « propositions reçues » du client (CLI-04) : les
 * positionnements d'une même demande reçus le même jour (heure de Paris)
 * tiennent en une notification non lue, « 3 propositions reçues ». La
 * précédente est remplacée (une nouvelle proposition, un nouveau push).
 */
export function notifierProposition(db, { offre, entrepriseUserId, entrepriseName, maintenant = new Date().toISOString(), id = `notif-${randomUUID()}` } = {}) {
  if (!Array.isArray(db.notifications)) db.notifications = [];
  const memeJour = (n) => n.userId === offre.userId && n.type === "radar.positionnement" && n.offerId === offre.id && !n.read && jourParis(n.createdAt) === jourParis(maintenant);
  const precedentes = db.notifications.filter(memeJour);
  const entreprises = [...new Set([...precedentes.flatMap((n) => n.entreprises || (n.entrepriseName ? [n.entrepriseName] : [])), entrepriseName].filter(Boolean))];
  const nombre = precedentes.reduce((s, n) => s + (Number(n.nombre) || 1), 0) + 1;
  db.notifications = db.notifications.filter((n) => !memeJour(n));
  const notif = {
    id,
    userId: offre.userId,
    accountType: "particulier",
    type: "radar.positionnement",
    title: nombre > 1 ? `${nombre} propositions reçues pour votre projet` : `${entrepriseName} s'est positionnée sur votre chantier`,
    message: nombre > 1 ? court(entreprises.join(", "), 140) : court(offre.description, 140),
    offerId: offre.id,
    entrepriseUserId,
    entrepriseName,
    entreprises,
    nombre,
    read: false,
    createdAt: maintenant
  };
  db.notifications.unshift(notif);
  return notif;
}

// « Réécrire avec Koji » (PRO-04, message du positionnement ou d'une
// relance) : consigne et nettoyage de la réponse. Koji garde les faits du
// texte de l'artisan, n'ajoute ni prix ni promesse, vouvoie le client.
export const REECRITURE_MAX = 2000;
export const CONSIGNE_REECRITURE = "Tu réécris le message d'un artisan du bâtiment à un particulier qui a publié une demande de travaux. Garde exactement les faits, les dates et les créneaux du texte ; n'ajoute aucun prix, aucune promesse, aucune information inventée ; ne donne ni téléphone ni e-mail. Ton simple, poli et concret, vouvoiement, 4 phrases au plus, sans mise en forme. Réponds par le message seul.";

export function demandeReecriture({ texte = "", metier = "", ville = "" } = {}) {
  const t = String(texte || "").replace(/\s+\n/g, "\n").trim().slice(0, REECRITURE_MAX);
  if (!t) return null;
  return `Demande du client : ${[metier, ville].filter(Boolean).join(" · ") || "travaux"}\nMessage de l'artisan à réécrire :\n${t}`;
}

/** Texte renvoyé par Koji : sans guillemets ni Markdown, borné ; sinon l'original. */
export function nettoyerReecriture(propose = "", original = "") {
  const t = String(propose || "")
    .replace(/\*\*|__|`/g, "")
    .replace(/^\s*[«"“]\s*|\s*[»"”]\s*$/g, "")
    .replace(/[ \t]+/g, " ")
    .trim()
    .slice(0, REECRITURE_MAX);
  return t || String(original || "").trim();
}
