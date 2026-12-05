import { nomEntreprise, titreChantier } from "./projets-client.js";
import { piecesPubliques } from "./pieces-radar.js";

// Koji Client · fils de messages hors Radar (maquettes CLI-03, CLI-04,
// PRO-12, PRO-13.1). Lot C, 2 décembre 2026.
// - « devis:<id> » : le fil d'un devis (table quote_messages), celui où
//   l'entreprise écrit depuis Messages (PRO-12) pendant le chantier.
// - « kojipage:<id> » : une demande envoyée depuis la KojiPage d'une
//   entreprise, reliée au compte Koji du client à l'envoi.
// Les fils Radar gardent leur clé « <demande>:<entreprise> ».
//
// Tous ont la même forme que les fils Radar (senderType, message, kind,
// rdvDate, respondsToId, rdvStatus…) : l'écran les affiche de la même façon.
// Règles pures, testées dans tests/unit/fils-client.test.js.

export const PREFIXE_DEVIS = "devis:";
export const PREFIXE_KOJIPAGE = "kojipage:";
const ID = /^[\w.:-]{1,120}$/;

/** Type et identifiant d'un fil d'après sa clé, ou null. */
export function lireFil(cle = "") {
  const c = String(cle || "");
  if (c.startsWith(PREFIXE_DEVIS)) {
    const id = c.slice(PREFIXE_DEVIS.length);
    return ID.test(id) ? { type: "devis", id } : null;
  }
  if (c.startsWith(PREFIXE_KOJIPAGE)) {
    const id = c.slice(PREFIXE_KOJIPAGE.length);
    return ID.test(id) ? { type: "kojipage", id } : null;
  }
  const i = c.lastIndexOf(":");
  if (i <= 0 || i === c.length - 1) return null;
  return { type: "radar", offerId: c.slice(0, i), entrepriseUserId: c.slice(i + 1) };
}

const normal = (e) => String(e || "").trim().toLowerCase();

// ─── Fil d'un devis ───────────────────────────────────────────────────

/** Un message de quote_messages vu par le client. Un message est de
 *  l'entreprise quand son adresse est celle du compte de l'entreprise
 *  (même règle que Koji Pro, api/messages et l'app). */
export function messageDevis(m = {}, emailEntreprise = "") {
  const entreprise = Boolean(normal(emailEntreprise)) && normal(m.author_email) === normal(emailEntreprise);
  return {
    id: String(m.id || ""),
    senderType: entreprise ? "entreprise" : "particulier",
    message: String(m.text || ""),
    kind: "text",
    rdvDate: null,
    respondsToId: null,
    rdvStatus: null,
    traduction: null,
    auteur: entreprise ? String(m.author_name || "").trim() : "",
    // Pièces jointes déjà possibles sur ce fil (page de signature, app Koji
    // Pro) : leur nom et un lien signé, de courte durée.
    pieces: (m.quote_message_attachments || m.attachments || []).map((a) => ({ nom: String(a.original_name || "pièce jointe"), type: String(a.mime_type || ""), url: String(a.signedUrl || "") })),
    createdAt: m.created_at || ""
  };
}

/** Le fil d'un devis, même vide (le client peut écrire le premier). */
export function filDevis(quote = {}, lignes = [], { emailEntreprise = "", nonLu = false } = {}) {
  const messages = lignes.map((m) => messageDevis(m, emailEntreprise)).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  return {
    type: "devis",
    cle: `${PREFIXE_DEVIS}${quote.id}`,
    quoteId: quote.id || "",
    offerId: "",
    entrepriseUserId: quote.userId || "",
    entrepriseSnapshot: { raisonSociale: nomEntreprise(quote) },
    offre: { titre: titreChantier(quote), description: "", address: "", status: "" },
    aDesPhotos: false,
    bloque: false,
    messages,
    unread: Boolean(nonLu) && messages.some((m) => m.senderType === "entreprise")
  };
}

/** Notification Koji Client : l'entreprise a écrit dans le fil du devis. */
export function notifMessageDevisClient(quote = {}, { texte = "" } = {}) {
  const entreprise = nomEntreprise(quote);
  return {
    type: "company.reply",
    title: `${entreprise} vous a écrit`,
    message: String(texte).replace(/\s+/g, " ").trim().slice(0, 140),
    texte: String(texte).trim().slice(0, 1000),
    entrepriseName: entreprise,
    quoteId: quote.id || "",
    projectId: quote.projectId || "",
    objet: { titre: "Chantier", detail: titreChantier(quote) },
    ecart: null,
    rappel: "",
    actionUrl: `/client/messages?fil=${encodeURIComponent(`${PREFIXE_DEVIS}${quote.id}`)}`,
    actionLabel: "Ouvrir la conversation"
  };
}

// ─── Demande KojiPage ─────────────────────────────────────────────────

/** Texte de la demande, comme la reçoit l'entreprise. */
export function premierMessageKojiPage(lead = {}, texteProjet = () => "") {
  return lead.message || (lead.projet ? texteProjet(lead.projet).split("\n").join(" · ") : "Demande de devis");
}

const idMessage = (lead, m, i) => String(m.id || `${lead.id}-${i + 1}`);

/** Les messages du fil d'une demande KojiPage, côté client. `liens` :
 *  chemin → lien signé des pièces jointes (lib/pieces-radar-serveur.js). */
export function messagesKojiPage(lead = {}, { premier = "", liens = new Map() } = {}) {
  const tous = [{ id: `${lead.id}-0`, senderType: "particulier", message: premier || lead.message || "Demande de devis", kind: "text", rdvDate: null, respondsToId: null, rdvStatus: null, traduction: null, auteur: "", createdAt: lead.createdAt || "" }];
  (lead.messages || []).forEach((m, i) => {
    tous.push({
      id: idMessage(lead, m, i),
      senderType: m.entreprise === false ? "particulier" : "entreprise",
      message: String(m.texte || ""),
      kind: ["rdv_proposal", "rdv_response"].includes(m.kind) ? m.kind : "text",
      rdvDate: m.rdvDate || null,
      respondsToId: m.respondsToId || null,
      rdvStatus: m.rdvStatus || null,
      traduction: null,
      auteur: "",
      ...(Array.isArray(m.pieces) && m.pieces.length ? { pieces: piecesPubliques(m.pieces, liens) } : {}),
      createdAt: m.le || ""
    });
  });
  return tous;
}

/** Le fil d'une demande KojiPage, côté client. */
export function filKojiPage(lead = {}, { nomEntreprise: nom = "", premier = "", nonLu = false, liens = new Map() } = {}) {
  const messages = messagesKojiPage(lead, { premier, liens });
  return {
    type: "kojipage",
    cle: `${PREFIXE_KOJIPAGE}${lead.id}`,
    leadId: lead.id || "",
    offerId: "",
    entrepriseUserId: lead.userId || "",
    entrepriseSnapshot: { raisonSociale: String(nom || "").trim() || "Entreprise" },
    offre: {
      titre: String(lead.prestation || lead.projet?.piece || "Demande de devis").trim(),
      description: "",
      address: String(lead.adresseExacte || ""),
      status: lead.declineeLe ? "Declinee" : ""
    },
    demanderAdresse: !String(lead.adresseExacte || "").trim(),
    aDesPhotos: false,
    bloque: false,
    messages,
    unread: Boolean(nonLu) && messages.some((m) => m.senderType === "entreprise")
  };
}

/** Le client écrit dans le fil de sa demande KojiPage. Renvoie l'entrée. */
export function ecrireKojiPage(lead, texte, { maintenant = new Date().toISOString(), id = "", pieces = [] } = {}) {
  lead.messages = Array.isArray(lead.messages) ? lead.messages : [];
  const entree = { id: id || `${lead.id}-${lead.messages.length + 1}`, texte: String(texte), le: maintenant, entreprise: false, ...(pieces.length ? { pieces } : {}) };
  lead.messages.push(entree);
  return entree;
}

/**
 * Le client accepte ou refuse la visite proposée par l'entreprise (demande
 * KojiPage). L'adresse exacte est demandée à la confirmation (maquette
 * PRO-13.5). Renvoie { entree, proposition } ou { erreur, code }.
 */
export function repondreVisiteKojiPage(lead, { respondsToId = "", rdvStatus = "", adresseExacte = "", maintenant = new Date().toISOString(), id = "" } = {}) {
  if (rdvStatus !== "accepted" && rdvStatus !== "declined") return { erreur: "Réponse inconnue.", code: 400 };
  const liste = Array.isArray(lead.messages) ? lead.messages : [];
  const index = liste.findIndex((m, i) => idMessage(lead, m, i) === String(respondsToId) && m.kind === "rdv_proposal" && m.entreprise !== false);
  const proposition = index >= 0 ? liste[index] : null;
  const repondue = liste.some((m) => m.kind === "rdv_response" && m.respondsToId === String(respondsToId));
  if (!proposition || repondue) return { erreur: "Proposition introuvable ou déjà traitée.", code: 404 };
  if (proposition.rdvDate && Date.parse(proposition.rdvDate) < Date.parse(maintenant)) return { erreur: "Impossible de répondre à une proposition passée.", code: 400 };
  if (rdvStatus === "accepted" && !String(lead.adresseExacte || "").trim()) {
    const exacte = String(adresseExacte || "").replace(/\s+/g, " ").trim();
    if (exacte.length < 6) return { erreur: "adresse_requise", code: 400 };
    lead.adresseExacte = exacte.slice(0, 200);
    lead.adresseDonneeLe = maintenant;
  }
  lead.messages = liste;
  const entree = {
    id: id || `${lead.id}-${liste.length + 1}`,
    texte: rdvStatus === "accepted" ? "Visite confirmée." : "Visite refusée.",
    le: maintenant,
    entreprise: false,
    kind: "rdv_response",
    respondsToId: idMessage(lead, proposition, index),
    rdvStatus
  };
  liste.push(entree);
  lead.visite = { ...(lead.visite || {}), le: proposition.rdvDate || lead.visite?.le || "", ...(rdvStatus === "accepted" ? { confirmeeLe: maintenant } : { refuseeLe: maintenant }) };
  return { entree, proposition };
}

/** Notification Koji Client : l'entreprise répond à la demande KojiPage. */
export function notifReponseKojiPage(lead = {}, { nomEntreprise: nom = "", texte = "", visite = false, declinee = false } = {}) {
  const entreprise = String(nom || "").trim() || "L'entreprise";
  return {
    type: "company.reply",
    title: declinee ? `${entreprise} ne peut pas prendre votre demande` : visite ? `${entreprise} vous propose une visite` : `${entreprise} vous a répondu`,
    message: String(texte).replace(/\s+/g, " ").trim().slice(0, 140),
    texte: String(texte).trim().slice(0, 1000),
    entrepriseName: entreprise,
    leadId: lead.id || "",
    objet: { titre: "Votre demande", detail: String(lead.prestation || lead.projet?.piece || "demande de devis") },
    ecart: null,
    rappel: "",
    actionUrl: `/client/messages?fil=${encodeURIComponent(`${PREFIXE_KOJIPAGE}${lead.id}`)}`,
    actionLabel: visite ? "Répondre à la proposition" : "Ouvrir la conversation"
  };
}
