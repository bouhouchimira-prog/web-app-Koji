import { badRequest, ok } from "../../../../../../lib/http";
import { addHistory, makeToken, readDb, writeDb } from "../../../../../../lib/db";
import { getVerifiedPortalUserId } from "../../../../../../lib/portal-session";
import { resolveEntreprise, loadEntrepriseSnapshot } from "../../../../../../lib/entreprise-auth";
import { fixText } from "../../../../../../lib/text";
import { getSupabaseAdmin } from "../../../../../../lib/supabase";
import { notifierParticuliers, notifVisiteConfirmee } from "../../../../../../lib/notifications-particulier";
import { originalDuMessage, traductionPublique } from "../../../../../../lib/traduction-messages";
import { MESSAGE_SUSPENDU, particulierSuspendu } from "../../../../../../lib/moderation";
import { adresseExacteDonnee, adresseExacteManquante, MESSAGE_ADRESSE_VISITE } from "../../../../../../lib/adresse-demande";
import { messagesVisiblesEntreprise, messagesVisiblesParticulier, refusEcriture } from "../../../../../../lib/blocages";
import { notifierEntreprise, notifMessageClient, notifPhotosDebloquees, notifVisiteRefusee } from "../../../../../../lib/notifications-entreprise";
import { filFerme } from "../../../../../../lib/choix-entreprise";
import { relancePossible } from "../../../../../../lib/radar-suivi";
import { dernierVu } from "../../../../../../lib/messages-pro";
import { piecesPubliques, texteDePiece } from "../../../../../../lib/pieces-radar";
import { enregistrerPiece, liensDesPieces } from "../../../../../../lib/pieces-radar-serveur";

// Visite confirmée, par le client (créneau de l'entreprise) ou par
// l'entreprise (créneau proposé par le client) : le client est prévenu
// (Koji Client, CLI-04) et la visite entre dans le calendrier de
// l'entreprise avec l'adresse exacte. Les jetons sont débités par la
// réponse elle-même (lib/radar-jetons.js, rdvConfirme).
async function confirmerVisite(db, { offre, entrepriseUserId, entrepriseName, rdvDate, now }) {
  notifierParticuliers(db, [offre.userId], notifVisiteConfirmee(offre, { entrepriseUserId, entrepriseName, rdvDate: rdvDate || "" }), now);
  if (!rdvDate) return;
  const fin = new Date(new Date(rdvDate).getTime() + 3600000).toISOString();
  await getSupabaseAdmin().from("calendar_events").insert({
    user_id: entrepriseUserId,
    title: `Visite · ${fixText(offre.clientName || "client")}`,
    event_type: "Visite technique",
    client_name: fixText(offre.clientName || ""),
    address: fixText(offre.address || ""),
    start_at: rdvDate,
    end_at: fin,
    all_day: false,
    status: "Confirmé",
    progress: 0,
    notes: fixText(offre.description || "").slice(0, 1000)
  }).then(() => null, () => null);
}

// Messagerie interne Radar des Chantiers (module 4.5 du cahier des charges)
// — un fil par (offre, entreprise). Cote entreprise : un seul fil, le sien.
// Cote particulier (proprietaire de l'offre) : tous les fils, un par
// entreprise qui a ecrit, regroupes cote client dans l'UI.
//
// "kind" distingue un message texte simple d'un message structure : "text"
// (defaut, retrocompatible avec tous les messages envoyes avant l'ajout de
// ce champ), "rdv_proposal"/"rdv_response" (module positionnement/RDV — une
// proposition porte rdvDate, une reponse porte respondsToId et rdvStatus
// "accepted"|"declined"), et "photo_request"/"photo_grant" (photos du
// chantier masquees par defaut — l'entreprise demande, le particulier
// debloque ; voir lib/photo-access.js).
function publicMessage(message, liens = new Map()) {
  return {
    id: message.id,
    senderType: message.senderType,
    entrepriseUserId: message.entrepriseUserId,
    entrepriseSnapshot: message.entrepriseSnapshot || null,
    message: message.message,
    kind: message.kind || "text",
    rdvDate: message.rdvDate || null,
    respondsToId: message.respondsToId || null,
    rdvStatus: message.rdvStatus || null,
    // Traduit par l'entreprise avant l'envoi : langue et texte d'origine.
    traduction: traductionPublique(message),
    // Personne qui écrit (« Rui C. », CLI-03), si elle est connue.
    auteur: String(message.auteur || "").trim(),
    relance: Boolean(message.relance),
    // Photo ou PDF joint (ligne 20), lu par un lien signé d'une heure.
    pieces: piecesPubliques(message.pieces, liens),
    createdAt: message.createdAt
  };
}

export async function GET(request, context) {
  const { id } = await context.params;
  const db = await readDb();
  const offre = (db.chantierOffres || []).find((entry) => entry.id === id);
  if (!offre) return badRequest("Offre introuvable.", 404);

  const entreprise = await resolveEntreprise(request);
  if (entreprise) {
    // Cote entreprise : uniquement son propre fil.
    // Client bloqué par l'entreprise : ses messages sont masqués (lib/blocages.js).
    const bruts = messagesVisiblesEntreprise(db, entreprise.userId, (db.chantierOffreMessages || [])
      .filter((m) => m.offerId === id && m.entrepriseUserId === entreprise.userId), () => offre.userId)
      .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    const liens = await liensDesPieces(bruts);
    const thread = bruts.map((m) => publicMessage(m, liens));
    // Fil lu par l'entreprise (« vu » côté client), et « vu » du client.
    if (bruts.length) {
      db.messagesLus = db.messagesLus || {};
      db.messagesLus[entreprise.userId] = { ...(db.messagesLus[entreprise.userId] || {}), [`radar:${id}`]: new Date().toISOString() };
      await writeDb(db).catch(() => null);
    }
    const vuLe = db.filsLusClient?.[offre.userId]?.[`${id}:${entreprise.userId}`] || "";
    return ok({ messages: thread, vuId: dernierVu(thread, vuLe, (m) => m.senderType === "entreprise") });
  }

  const portalUserId = await getVerifiedPortalUserId(request);
  if (portalUserId && portalUserId === offre.userId) {
    // Cote particulier, proprietaire de l'offre : tous les fils.
    // Entreprises bloquées par le particulier : leurs messages sont masqués.
    const bruts = messagesVisiblesParticulier(db, portalUserId, (db.chantierOffreMessages || [])
      .filter((m) => m.offerId === id))
      .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    const liens = await liensDesPieces(bruts);
    const thread = bruts.map((m) => publicMessage(m, liens));
    return ok({ messages: thread });
  }

  return badRequest("Session expirée. Reconnectez-vous.", 401);
}

const VALID_KINDS = new Set(["text", "rdv_proposal", "rdv_response", "photo_request", "photo_grant"]);

// Valide et normalise les champs specifiques a un message de RDV ; renvoie
// null si la demande est incoherente (kind invalide vus les champs fournis).
function normalizeKindFields(body) {
  const kind = VALID_KINDS.has(body.kind) ? body.kind : "text";
  if (kind === "rdv_proposal") {
    const rdvDate = String(body.rdvDate || "");
    if (!rdvDate) return null;
    return { kind, rdvDate, respondsToId: null, rdvStatus: null };
  }
  if (kind === "rdv_response") {
    const respondsToId = String(body.respondsToId || "");
    const rdvStatus = body.rdvStatus === "accepted" || body.rdvStatus === "declined" ? body.rdvStatus : "";
    if (!respondsToId || !rdvStatus) return null;
    return { kind, rdvDate: null, respondsToId, rdvStatus };
  }
  if (kind === "photo_request" || kind === "photo_grant") {
    return { kind, rdvDate: null, respondsToId: null, rdvStatus: null };
  }
  return { kind: "text", rdvDate: null, respondsToId: null, rdvStatus: null };
}

function defaultMessageText(kindFields) {
  if (kindFields.kind === "rdv_proposal") {
    const formatted = new Date(kindFields.rdvDate).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" });
    return `Proposition de rendez-vous : ${formatted}`;
  }
  if (kindFields.kind === "rdv_response") {
    return kindFields.rdvStatus === "accepted" ? "Rendez-vous confirmé." : "Rendez-vous refusé.";
  }
  if (kindFields.kind === "photo_request") {
    return "Demande d'accès aux photos du chantier.";
  }
  if (kindFields.kind === "photo_grant") {
    return "Photos du chantier débloquées.";
  }
  return "";
}

export async function POST(request, context) {
  const body = await request.json().catch(() => ({}));
  const { id } = await context.params;
  const db = await readDb();
  const offre = (db.chantierOffres || []).find((entry) => entry.id === id);
  if (!offre) return badRequest("Offre introuvable.", 404);

  const kindFields = normalizeKindFields(body);
  if (!kindFields) return badRequest("Demande de rendez-vous incomplète.");
  if (kindFields.kind === "rdv_proposal" && !(new Date(kindFields.rdvDate).getTime() > Date.now())) {
    return badRequest("Choisissez une date et une heure à venir.");
  }
  // Pièce jointe (ligne 20) : seulement avec un message texte.
  const avecPiece = Boolean(body.piece) && kindFields.kind === "text";
  const message = fixText(body.message || "") || defaultMessageText(kindFields) || (avecPiece ? texteDePiece(fixText(String(body.piece?.nom || ""))) : "");
  if (!message.trim()) return badRequest("Écrivez un message.");

  const now = new Date().toISOString();
  const entreprise = await resolveEntreprise(request, body);

  if (entreprise) {
    // Sécurité (audit marketplace P0) : seule une entreprise positionnée sur
    // l'offre peut écrire/proposer un RDV. Empêche le contournement du
    // positionnement et des jetons.
    const position = (db.chantierPositionnements || []).find((p) => p.offerId === id && p.entrepriseUserId === entreprise.userId && p.status === "Active");
    if (!position) return badRequest("Positionnez-vous d'abord sur ce chantier pour pouvoir écrire.", 403);
    // Enchère en cours : le fil s'ouvre seulement pour les 3 gagnants.
    if (position.enchere && !position.enchereResultat) return badRequest("Le fil s'ouvre à la fin de l'enchère, si votre mise est parmi les 3 meilleures.", 403);
    // Demande retirée, ou une autre entreprise choisie (lot C) : le fil se ferme.
    const ferme = filFerme(offre, entreprise.userId);
    if (ferme) return badRequest(ferme, 403);
    if (kindFields.kind === "photo_grant") {
      return badRequest("Seul le particulier peut envoyer ce message.");
    }
    // Bloquer (lib/blocages.js) : refus neutre, rien n'est enregistré.
    const refus = refusEcriture(db, { auteur: "entreprise", particulierUserId: offre.userId, entrepriseUserId: entreprise.userId });
    if (refus) return badRequest(refus, 403);
    // Visite proposée par le client (CLI-03 « Proposer un rendez-vous ») :
    // l'entreprise l'accepte ou la refuse, avec les mêmes effets qu'une
    // visite acceptée par le client (jetons débités, calendrier, client
    // prévenu). La proposition doit être celle du client, dans ce fil, sans
    // réponse et à venir.
    const propositionClient = kindFields.kind === "rdv_response"
      ? (db.chantierOffreMessages || []).find((m) => m.id === kindFields.respondsToId && m.offerId === id && m.entrepriseUserId === entreprise.userId && m.kind === "rdv_proposal" && m.senderType === "particulier")
      : null;
    if (kindFields.kind === "rdv_response") {
      const dejaRepondue = (db.chantierOffreMessages || []).some((m) => m.respondsToId === kindFields.respondsToId && m.kind === "rdv_response");
      if (!propositionClient || dejaRepondue) return badRequest("Proposition introuvable ou déjà traitée.", 404);
      if (propositionClient.rdvDate && new Date(propositionClient.rdvDate) < new Date()) return badRequest("Impossible de répondre à une proposition passée.", 400);
    }
    // « Relancer » (Mes positions, PRO-04) : une fois, 48 h après le dernier
    // message, tant que le client n'a pas répondu.
    if (body.relance === true) {
      if (kindFields.kind !== "text") return badRequest("Relance incomplète.");
      const r = relancePossible(position, { offre, messages: db.chantierOffreMessages, maintenant: now });
      if (!r.possible) return badRequest(r.raison, 409);
      position.relanceLe = now;
    }
    let pieces = [];
    if (avecPiece) {
      const r = await enregistrerPiece(body.piece, { offerId: id, entrepriseUserId: entreprise.userId });
      if (r.erreur) return badRequest(r.erreur);
      pieces = [r.piece];
    }
    // Cote entreprise : ouvre ou poursuit son fil avec le particulier.
    const entrepriseSnapshot = await loadEntrepriseSnapshot(entreprise);
    const entry = {
      id: makeToken("radarmsg"),
      offerId: id,
      particulierUserId: offre.userId,
      entrepriseUserId: entreprise.userId,
      entrepriseSnapshot,
      senderType: "entreprise",
      message,
      ...kindFields,
      ...(kindFields.kind === "text" && originalDuMessage(body, message) ? { original: originalDuMessage(body, message) } : {}),
      ...(entrepriseSnapshot.auteur ? { auteur: entrepriseSnapshot.auteur } : {}),
      ...(body.relance === true ? { relance: true } : {}),
      ...(pieces.length ? { pieces } : {}),
      createdAt: now
    };
    db.chantierOffreMessages.push(entry);

    if (kindFields.kind === "rdv_response" && kindFields.rdvStatus === "accepted") {
      await confirmerVisite(db, { offre, entrepriseUserId: entreprise.userId, entrepriseName: entrepriseSnapshot.raisonSociale, rdvDate: propositionClient.rdvDate, now });
    } else {
      db.notifications.unshift({
        id: makeToken("notif"),
        userId: offre.userId,
        accountType: "particulier",
        type: "radar.message",
        title: kindFields.kind === "rdv_response" ? `${entrepriseSnapshot.raisonSociale} ne peut pas venir à ce moment-là` : `${entrepriseSnapshot.raisonSociale} vous a contacté`,
        message: message.slice(0, 140),
        offerId: id,
        entrepriseUserId: entreprise.userId,
        entrepriseName: entrepriseSnapshot.raisonSociale,
        entrepriseAddress: entrepriseSnapshot.address,
        entrepriseWebsite: entrepriseSnapshot.website,
        entrepriseIsPro: entrepriseSnapshot.isPro,
        read: false,
        createdAt: now
      });
    }

    addHistory(db, {
      userId: entreprise.userId,
      type: "radar.message_sent",
      label: `Message envoyé pour l'offre Radar des Chantiers : ${offre.description.slice(0, 60)}`,
      entityId: offre.id,
      entityType: "chantier-offre",
      meta: { offerId: offre.id }
    });
    await writeDb(db);
    return ok({ message: publicMessage(entry, await liensDesPieces([entry])) }, 201);
  }

  const portalUserId = await getVerifiedPortalUserId(request, body);
  if (portalUserId && portalUserId === offre.userId) {
    if (particulierSuspendu(db, portalUserId)) return badRequest(MESSAGE_SUSPENDU, 403);
    if (kindFields.kind === "photo_request") {
      return badRequest("Seule l'entreprise peut envoyer ce message.");
    }

    // Cote particulier : reponse dans un fil deja ouvert par une entreprise.
    // Sécurité (audit marketplace P0) : la proposition doit venir d'une entreprise,
    // ne pas avoir déjà de réponse, et concerner une date future.
    const proposal = kindFields.kind === "rdv_response"
      ? (db.chantierOffreMessages || []).find((m) => m.id === kindFields.respondsToId && m.offerId === id && m.kind === "rdv_proposal" && m.senderType === "entreprise" && !m.rdvStatus)
      : null;
    const dejaRepondue = kindFields.kind === "rdv_response" && (db.chantierOffreMessages || []).some((m) => m.respondsToId === kindFields.respondsToId && m.kind === "rdv_response");
    if (kindFields.kind === "rdv_response" && (!proposal || dejaRepondue)) return badRequest("Proposition introuvable ou déjà traitée.", 404);
    if (kindFields.kind === "rdv_response" && proposal?.rdvDate && new Date(proposal.rdvDate) < new Date()) {
      return badRequest("Impossible de répondre à une proposition passée.", 400);
    }

    // Visite confirmée sur une demande publiée avec la ville seule (maquette
    // PRO-13.5) : l'adresse exacte est demandée maintenant, puis montrée à
    // cette entreprise seulement (lib/offer-privacy.js, après la visite).
    // Une visite proposée par le client peut être confirmée directement par
    // l'entreprise : l'adresse exacte est donc demandée dès la proposition.
    const demandeAdresse = (kindFields.kind === "rdv_response" && kindFields.rdvStatus === "accepted") || kindFields.kind === "rdv_proposal";
    if (demandeAdresse && adresseExacteManquante(offre)) {
      const exacte = adresseExacteDonnee(body.adresseExacte);
      if (!exacte) return ok({ error: MESSAGE_ADRESSE_VISITE, code: "adresse_requise" }, 400);
      offre.address = fixText(exacte);
      offre.adresseDonneeLe = now;
    }

    const entrepriseUserId = kindFields.kind === "rdv_response"
      ? String(proposal.entrepriseUserId || "")
      : String(body.entrepriseUserId || "");
    const existingThread = (db.chantierOffreMessages || []).find(
      (m) => m.offerId === id && m.entrepriseUserId === entrepriseUserId
    );
    if (!entrepriseUserId || !existingThread) return badRequest("Conversation introuvable.", 404);
    const refus = refusEcriture(db, { auteur: "particulier", particulierUserId: portalUserId, entrepriseUserId });
    if (refus) return badRequest(refus, 403);
    let piecesClient = [];
    if (avecPiece) {
      const r = await enregistrerPiece(body.piece, { offerId: id, entrepriseUserId });
      if (r.erreur) return badRequest(r.erreur);
      piecesClient = [r.piece];
    }

    const entry = {
      id: makeToken("radarmsg"),
      offerId: id,
      particulierUserId: offre.userId,
      entrepriseUserId,
      entrepriseSnapshot: existingThread.entrepriseSnapshot || null,
      senderType: "particulier",
      message,
      ...kindFields,
      ...(piecesClient.length ? { pieces: piecesClient } : {}),
      createdAt: now
    };
    db.chantierOffreMessages.push(entry);

    // Rendez-vous confirmé (maquette PRO-04) : les jetons réservés sont
    // débités, l'entreprise est prévenue, la visite entre dans son
    // calendrier et les coordonnées du client deviennent visibles.
    // L'entreprise est aussi prévenue quand le client écrit, refuse une
    // visite, propose un créneau ou débloque ses photos (lot C).
    if (kindFields.kind === "rdv_response" && kindFields.rdvStatus === "accepted") {
      const position = (db.chantierPositionnements || []).find((p) => p.offerId === id && p.entrepriseUserId === entrepriseUserId && p.status === "Active");
      const jetons = Number(position?.jetons) || 0;
      const quand = proposal?.rdvDate ? new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(proposal.rdvDate)) : "";
      notifierEntreprise(db, {
        userId: entrepriseUserId,
        type: "radar.rdv_confirme",
        title: `Le client a confirmé la visite${quand ? ` : ${quand}` : ""}`,
        message: `${fixText(offre.description || "").slice(0, 90)}${jetons ? ` · ${jetons} jeton${jetons > 1 ? "s" : ""} débité${jetons > 1 ? "s" : ""}` : ""} · coordonnées complètes disponibles`,
        offerId: id,
        actionUrl: `/marketplace/${id}`,
        actionLabel: "Ouvrir le fil"
      }, { maintenant: now });
      await confirmerVisite(db, { offre, entrepriseUserId, entrepriseName: existingThread.entrepriseSnapshot?.raisonSociale || "", rdvDate: proposal?.rdvDate || "", now });
    } else if (kindFields.kind === "rdv_response") {
      notifierEntreprise(db, notifVisiteRefusee(offre, { entrepriseUserId, rdvDate: proposal?.rdvDate || "" }), { particulierUserId: offre.userId, maintenant: now });
    } else if (kindFields.kind === "photo_grant") {
      notifierEntreprise(db, notifPhotosDebloquees(offre, { entrepriseUserId }), { particulierUserId: offre.userId, maintenant: now });
    } else {
      notifierEntreprise(db, notifMessageClient(offre, { entrepriseUserId, texte: message }), { particulierUserId: offre.userId, maintenant: now });
    }
    await writeDb(db);
    return ok({ message: publicMessage(entry, await liensDesPieces([entry])) }, 201);
  }

  return badRequest("Session expirée. Reconnectez-vous.", 401);
}
