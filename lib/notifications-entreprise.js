import { randomUUID } from "node:crypto";
import { paireBloquee } from "./blocages.js";

// Notifications Koji Pro de la mise en relation (maquettes PRO-04, PRO-12,
// PRO-13.1) : le client écrit, refuse ou confirme une visite, débloque ses
// photos, choisit une entreprise ou retire sa demande ; un nouveau chantier
// arrive dans la zone. Elles vont dans db.notifications comme les autres
// notifications Pro : l'e-mail et le téléphone partent ensuite selon les
// réglages du compte (lib/compte-serveur.js, PRO-15.4).
//
// Règles pures, testées dans tests/unit/notifications-entreprise.test.js.

const court = (t, max) => {
  const s = String(t || "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};

const quandVisite = (iso) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" })
  .format(new Date(iso)).replace(/ (\d{1,2}):00$/, " $1 h").replace(/ (\d{1,2}):(\d{2})$/, " $1 h $2");
const dateValide = (iso) => Boolean(iso) && Number.isFinite(new Date(iso).getTime());

/** Prénom et initiale du client (« Claire M. »), jamais son nom complet. */
export function nomClient(nom = "") {
  const mots = String(nom || "").trim().split(/\s+/).filter(Boolean);
  if (!mots.length || /@/.test(mots[0])) return "Le client";
  return mots.length > 1 ? `${mots[0]} ${mots[mots.length - 1][0].toUpperCase()}.` : mots[0];
}

const lienFilRadar = (offerId) => `/messages?fil=${encodeURIComponent(`radar:${offerId}`)}`;

/**
 * Ajoute une notification pour l'entreprise. Une notification non lue du
 * même fil et du même type est remplacée (un fil actif ne s'empile pas).
 * Rien si un blocage existe entre ce client et l'entreprise. Renvoie la
 * notification, ou null.
 */
export function notifierEntreprise(db, notif, { particulierUserId = "", maintenant = new Date().toISOString() } = {}) {
  if (!notif?.userId || !notif.type) return null;
  if (particulierUserId && paireBloquee(db, particulierUserId, notif.userId)) return null;
  if (!Array.isArray(db.notifications)) db.notifications = [];
  if (notif.cle) {
    db.notifications = db.notifications.filter((n) => !(n.userId === notif.userId && n.type === notif.type && n.cle === notif.cle && !n.read));
  }
  const entree = { id: `notif-pro-${randomUUID()}`, accountType: "entreprise", ...notif, read: false, createdAt: maintenant };
  db.notifications.unshift(entree);
  return entree;
}

// ─── Radar des chantiers ──────────────────────────────────────────────

/** Le client a écrit dans le fil Radar. */
export function notifMessageClient(offre = {}, { entrepriseUserId, texte = "" } = {}) {
  return {
    userId: entrepriseUserId,
    type: "radar.message",
    cle: `radar:${offre.id}`,
    title: `${nomClient(offre.clientName)} vous a écrit`,
    message: court(texte, 140),
    offerId: offre.id || "",
    actionUrl: lienFilRadar(offre.id),
    actionLabel: "Répondre"
  };
}

/** Le client a refusé le créneau proposé (PRO-04 : « Proposer un autre créneau »). */
export function notifVisiteRefusee(offre = {}, { entrepriseUserId, rdvDate = "" } = {}) {
  return {
    userId: entrepriseUserId,
    type: "radar.rdv_refuse",
    cle: `radar:${offre.id}`,
    title: `Le client a refusé la visite${dateValide(rdvDate) ? ` du ${quandVisite(rdvDate)}` : ""}`,
    message: `${court(offre.description, 90)} · proposez un autre créneau`,
    offerId: offre.id || "",
    actionUrl: `/marketplace/${encodeURIComponent(offre.id || "")}`,
    actionLabel: "Proposer un autre créneau"
  };
}

/** Le client a débloqué ses photos pour cette entreprise. */
export function notifPhotosDebloquees(offre = {}, { entrepriseUserId } = {}) {
  return {
    userId: entrepriseUserId,
    type: "radar.photos",
    cle: `radar:${offre.id}`,
    title: "Le client a débloqué ses photos",
    message: court(offre.description, 120),
    offerId: offre.id || "",
    actionUrl: `/marketplace/${encodeURIComponent(offre.id || "")}`,
    actionLabel: "Voir les photos"
  };
}

const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;

/** Le client a choisi une entreprise : la retenue, puis les autres. */
export function notifChoix(offre = {}, { entrepriseUserId, retenue = false, jetons = 0 } = {}) {
  return retenue
    ? {
      userId: entrepriseUserId,
      type: "radar.retenu",
      cle: `radar:${offre.id}`,
      title: "Le client vous a choisi",
      message: `${court(offre.description, 100)} · préparez votre devis`,
      offerId: offre.id || "",
      actionUrl: `/marketplace/${encodeURIComponent(offre.id || "")}`,
      actionLabel: "Ouvrir la demande"
    }
    : {
      userId: entrepriseUserId,
      type: "radar.non_retenu",
      cle: `radar:${offre.id}`,
      title: "Le client a choisi une autre entreprise",
      message: `${court(offre.description, 100)}${jetons ? ` · ${pluriel(jetons, "jeton rendu", "jetons rendus")}` : ""}`,
      offerId: offre.id || "",
      actionUrl: "/marketplace/positions",
      actionLabel: "Mes positions"
    };
}

/** Le client a retiré sa demande. */
export function notifDemandeRetiree(offre = {}, { entrepriseUserId, jetons = 0 } = {}) {
  return {
    userId: entrepriseUserId,
    type: "radar.retiree",
    cle: `radar:${offre.id}`,
    title: "Le client a retiré sa demande",
    message: `${court(offre.description, 100)}${jetons ? ` · ${pluriel(jetons, "jeton rendu", "jetons rendus")}` : ""}`,
    offerId: offre.id || "",
    actionUrl: "/marketplace/positions",
    actionLabel: "Mes positions"
  };
}

/** Nouveau chantier dans la zone et le métier de l'entreprise (PRO-04). */
export function notifNouveauChantier(offre = {}, entrepriseUserId) {
  const lieu = [offre.postalCode, offre.city].filter(Boolean).join(" ");
  return {
    userId: entrepriseUserId,
    type: "radar.offre",
    cle: `radar-offre:${offre.id}`,
    title: `Nouveau chantier dans votre zone${offre.metier ? ` · ${offre.metier}` : ""}`,
    message: [lieu, court(offre.description, 110)].filter(Boolean).join(" · "),
    offerId: offre.id || "",
    actionUrl: `/marketplace/${encodeURIComponent(offre.id || "")}`,
    actionLabel: "Voir le chantier"
  };
}

// ─── Devis et KojiPage ────────────────────────────────────────────────

/** Le client a écrit dans le fil d'un devis (PRO-12). */
export function notifMessageDevis(quote = {}, { texte = "", client = "" } = {}) {
  return {
    userId: quote.userId,
    type: "quote.message",
    cle: `devis:${quote.id}`,
    title: `${nomClient(client || quote.client)} vous a écrit`,
    message: court(texte, 140),
    quoteId: quote.id || "",
    projectId: quote.projectId || "",
    actionUrl: `/messages?fil=${encodeURIComponent(`devis:${quote.id}`)}`,
    actionLabel: "Répondre"
  };
}

/** Le client d'une demande KojiPage a écrit, ou répondu à la visite. */
export function notifKojiPage(lead = {}, { texte = "", visite = "", rdvDate = "" } = {}) {
  const qui = nomClient(lead.name);
  if (visite) {
    const quand = dateValide(rdvDate) ? ` ${quandVisite(rdvDate)}` : "";
    return {
      userId: lead.userId,
      type: "site.visite",
      cle: `kojipage:${lead.id}`,
      title: visite === "accepted" ? `${qui} a confirmé la visite${quand}` : `${qui} a refusé la visite${quand}`,
      message: visite === "accepted" ? "Adresse exacte et coordonnées dans la demande." : "Proposez un autre moment depuis la demande.",
      leadId: lead.id || "",
      actionUrl: `/kojipage/demandes?id=${encodeURIComponent(lead.id || "")}`,
      actionLabel: "Voir la demande"
    };
  }
  return {
    userId: lead.userId,
    type: "site.message",
    cle: `kojipage:${lead.id}`,
    title: `${qui} vous a écrit`,
    message: court(texte, 140),
    leadId: lead.id || "",
    actionUrl: `/messages?fil=${encodeURIComponent(`kojipage:${lead.id}`)}`,
    actionLabel: "Répondre"
  };
}
