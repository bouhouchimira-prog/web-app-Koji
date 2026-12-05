import { badRequest, ok } from "../../../../lib/http";
import { readDb, writeDb } from "../../../../lib/db";
import { getVerifiedPortalUserId } from "../../../../lib/portal-session";
import { fixObjectText, fixText } from "../../../../lib/text";
import { titreOffre } from "../../../../lib/projets-client";
import { traductionPublique } from "../../../../lib/traduction-messages";
import { entreprisesBloqueesPar, refusEcriture } from "../../../../lib/blocages";
import { getSupabaseAdmin } from "../../../../lib/supabase";
import { mapQuote } from "../../../../lib/quote-mapping";
import { normalizeEmail, quoteBelongsToClient } from "../../../../lib/portal-acces";
import { MESSAGE_SUSPENDU, compteSuspendu } from "../../../../lib/moderation";
import { MESSAGE_ADRESSE_VISITE } from "../../../../lib/adresse-demande";
import { ecrireKojiPage, lireFil, messageDevis, messagesKojiPage, repondreVisiteKojiPage } from "../../../../lib/fils-client";
import { entreprisesParId, filsDevisDuClient, filsKojiPageDuClient } from "../../../../lib/fils-client-serveur";
import { notifierEntreprise, notifKojiPage, notifMessageDevis } from "../../../../lib/notifications-entreprise";
import { lirePiece, piecesPubliques, texteDePiece } from "../../../../lib/pieces-radar";
import { enregistrerPieceKojiPage, joindreAuMessageDevis, liensDesPieces } from "../../../../lib/pieces-radar-serveur";

// Boite de reception unifiee cote particulier (16 oct, maquette Artifact) —
// les conversations existent deja en vrai par offre (db.chantierOffreMessages,
// voir app/api/marketplace/offres/[id]/messages/route.js) mais n'etaient
// visibles qu'en ouvrant chaque offre une par une (app/client/radar/[id]).
// Cette route se contente de regrouper ce qui existe deja par (offre,
// entreprise), sans nouveau stockage.
//
// Lot C (2 déc.) : chaque fil a un `type` et une `cle`. En plus des fils
// Radar (« <demande>:<entreprise> », envoi par /api/marketplace/offres/[id]
// /messages), les fils des devis (« devis:<id> », table quote_messages :
// ce que l'entreprise écrit depuis Messages, PRO-12) et des demandes
// KojiPage (« kojipage:<id> ») ; on y écrit par le POST ci-dessous.
// GET ?fil=devis:<id> renvoie aussi ce fil s'il est encore vide.
function publicMessage(message, liens = new Map()) {
  return {
    id: message.id,
    offerId: message.offerId,
    senderType: message.senderType,
    message: message.message,
    kind: message.kind || "text",
    rdvDate: message.rdvDate || null,
    respondsToId: message.respondsToId || null,
    rdvStatus: message.rdvStatus || null,
    // CLI-03 : « traduit du portugais · voir l'original » ; { langue,
    // original, sens } ou null.
    traduction: traductionPublique(message),
    // Nom de la personne qui écrit, seulement s'il est enregistré avec le
    // message (aucun n'est inventé).
    auteur: String(message.auteur || "").trim(),
    // Photo ou PDF joint (fils Radar), lien signé d'une heure.
    ...(Array.isArray(message.pieces) && message.pieces.length ? { pieces: piecesPubliques(message.pieces, liens) } : {}),
    createdAt: message.createdAt
  };
}

function filsRadar(db, userId, liens = new Map()) {
  const myOfferIds = new Set((db.chantierOffres || []).filter((o) => o.userId === userId).map((o) => o.id));
  const offresById = new Map((db.chantierOffres || []).map((o) => [o.id, o]));

  // Entreprises bloquées (lib/blocages.js) : le fil reste, marqué « bloque »
  // (pour pouvoir débloquer), sans les messages de l'entreprise.
  const bloquees = entreprisesBloqueesPar(db, userId);
  const byKey = new Map();
  for (const m of db.chantierOffreMessages || []) {
    if (!myOfferIds.has(m.offerId)) continue;
    const key = `${m.offerId}:${m.entrepriseUserId}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        type: "radar",
        cle: key,
        offerId: m.offerId,
        entrepriseUserId: m.entrepriseUserId,
        entrepriseSnapshot: m.entrepriseSnapshot || null,
        offre: fixObjectText({
          description: offresById.get(m.offerId)?.description || "",
          address: offresById.get(m.offerId)?.address || "",
          status: offresById.get(m.offerId)?.status || "",
          // Koji Client (CLI-03) : titre court du projet et présence de
          // photos (pour « Débloquer mes photos » dans le fil).
          titre: titreOffre(offresById.get(m.offerId) || {})
        }),
        aDesPhotos: (offresById.get(m.offerId)?.photos || []).length > 0,
        // « Vu » : l'entreprise a ouvert le fil (Messages Koji Pro) à cette date.
        vuParEntrepriseLe: db.messagesLus?.[m.entrepriseUserId]?.[`radar:${m.offerId}`] || "",
        bloque: bloquees.has(m.entrepriseUserId),
        messages: []
      });
    }
    const conv = byKey.get(key);
    if (conv.bloque && m.senderType === "entreprise") continue;
    conv.messages.push(publicMessage(m, liens));
    if (m.entrepriseSnapshot) conv.entrepriseSnapshot = m.entrepriseSnapshot;
  }

  const unreadOfferEntreprisePairs = new Set(
    (db.notifications || [])
      .filter((n) => n.userId === userId && n.type === "radar.message" && !n.read)
      .map((n) => `${n.offerId}:${n.entrepriseUserId}`)
  );
  return Array.from(byKey.values()).map((conv) => ({
    ...conv,
    messages: conv.messages.sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || ""))),
    unread: !conv.bloque && unreadOfferEntreprisePairs.has(`${conv.offerId}:${conv.entrepriseUserId}`)
  }));
}

export async function GET(request) {
  const userId = await getVerifiedPortalUserId(request);
  if (!userId) return ok({ conversations: [] });

  const db = await readDb();
  const user = (db.users || []).find((u) => u.id === userId) || { id: userId };
  const demande = lireFil(new URL(request.url).searchParams.get("fil") || "");
  // Un fil de devis ou de KojiPage illisible ne prive pas le client de ses
  // fils Radar.
  const [devis, kojipage] = await Promise.all([
    filsDevisDuClient(db, user, { filDemande: demande?.type === "devis" ? demande.id : "" }).catch(() => []),
    filsKojiPageDuClient(db, user).catch(() => [])
  ]);
  const mesOffres = new Set((db.chantierOffres || []).filter((o) => o.userId === userId).map((o) => o.id));
  const liens = await liensDesPieces((db.chantierOffreMessages || []).filter((m) => mesOffres.has(m.offerId) && m.pieces?.length));
  const conversations = [...filsRadar(db, userId, liens), ...devis, ...kojipage]
    .sort((a, b) => {
      const aLast = a.messages[a.messages.length - 1]?.createdAt || "";
      const bLast = b.messages[b.messages.length - 1]?.createdAt || "";
      return bLast.localeCompare(aLast);
    });

  return ok({ conversations });
}

// Écrire dans un fil « devis » ou « KojiPage » (les fils Radar passent par
// /api/marketplace/offres/[id]/messages) :
//   { fil, message }                                   → message texte
//   { fil, message?, piece: { nom, dataUrl } }         → photo ou PDF joint
//     (ligne 20 ; mêmes règles que le Radar : lib/pieces-radar.js)
//   { fil: "kojipage:…", kind: "rdv_response", respondsToId, rdvStatus, adresseExacte? }
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const userId = await getVerifiedPortalUserId(request, body);
  if (!userId) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const db = await readDb();
  const user = (db.users || []).find((u) => u.id === userId);
  if (!user) return badRequest("Profil client introuvable.", 404);

  // { action: "lu", fil: "<demande>:<entreprise>" } : le client a ouvert le
  // fil Radar ; l'entreprise voit « vu » sous son dernier message.
  if (body.action === "lu") {
    const cle = String(body.fil || "");
    const [offerId, entrepriseUserId] = cle.split(":");
    const offre = (db.chantierOffres || []).find((o) => o.id === offerId && o.userId === userId);
    if (!offre || !entrepriseUserId) return badRequest("Conversation introuvable.", 404);
    db.filsLusClient = db.filsLusClient || {};
    db.filsLusClient[userId] = { ...(db.filsLusClient[userId] || {}), [`${offerId}:${entrepriseUserId}`]: new Date().toISOString() };
    await writeDb(db);
    return ok({ lu: true });
  }
  if (compteSuspendu(user)) return badRequest(MESSAGE_SUSPENDU, 403);

  const fil = lireFil(body.fil);
  if (!fil || fil.type === "radar") return badRequest("Conversation introuvable.", 404);
  // Pièce jointe lue avant tout enregistrement : un fichier refusé n'écrit rien.
  const avecPiece = Boolean(body.piece) && body.kind !== "rdv_response";
  const lu = avecPiece ? lirePiece(body.piece) : null;
  if (lu?.erreur) return badRequest(lu.erreur);
  const texte = fixText(String(body.message || "")).trim().slice(0, 3000) || (lu ? texteDePiece(lu.nom) : "");
  const maintenant = new Date().toISOString();

  if (fil.type === "devis") {
    if (!texte) return badRequest("Écrivez un message.");
    const supabase = getSupabaseAdmin();
    const { data: row } = await supabase.from("quotes").select("*").eq("id", fil.id).maybeSingle();
    const quote = row ? mapQuote(row) : null;
    const { data: chantier } = quote?.projectId ? await supabase.from("chantiers").select("client_email").eq("id", quote.projectId).maybeSingle() : { data: null };
    if (!quote || quote.internalOnly || !quoteBelongsToClient(quote, { clientEmail: chantier?.client_email || "" }, user, normalizeEmail(user.email))) {
      return badRequest("Conversation introuvable.", 404);
    }
    const refus = refusEcriture(db, { auteur: "particulier", particulierUserId: user.id, entrepriseUserId: quote.userId });
    if (refus) return badRequest(refus, 403);
    const { data: ligne, error } = await supabase
      .from("quote_messages")
      .insert({ quote_id: quote.id, text: texte, author_name: fixText(user.name || "Client"), author_email: normalizeEmail(user.email) })
      .select()
      .single();
    if (error || !ligne) return badRequest("Le message n'est pas parti.", 500);
    let attachments = [];
    if (lu) {
      const r = await joindreAuMessageDevis(lu, { quoteId: quote.id, messageId: ligne.id });
      if (r.erreur) {
        await supabase.from("quote_messages").delete().eq("id", ligne.id).then(() => null, () => null);
        return badRequest(r.erreur, 500);
      }
      attachments = [{ original_name: r.piece.nom, mime_type: r.piece.type, signedUrl: r.piece.url }];
    }
    notifierEntreprise(db, notifMessageDevis(quote, { texte, client: user.name }), { particulierUserId: user.id, maintenant });
    await writeDb(db);
    const entreprise = (await entreprisesParId([quote.userId]).catch(() => new Map())).get(quote.userId);
    return ok({ message: messageDevis({ ...ligne, quote_message_attachments: attachments }, entreprise?.email || "") }, 201);
  }

  // Demande KojiPage reliée à ce compte.
  const lead = (db.companySiteLeads || []).find((d) => d.id === fil.id && d.clientUserId === user.id);
  if (!lead) return badRequest("Conversation introuvable.", 404);
  const refus = refusEcriture(db, { auteur: "particulier", particulierUserId: user.id, entrepriseUserId: lead.userId });
  if (refus) return badRequest(refus, 403);

  let entree;
  if (body.kind === "rdv_response") {
    const r = repondreVisiteKojiPage(lead, { respondsToId: body.respondsToId, rdvStatus: body.rdvStatus, adresseExacte: fixText(String(body.adresseExacte || "")), maintenant });
    if (r.erreur === "adresse_requise") return ok({ error: MESSAGE_ADRESSE_VISITE, code: "adresse_requise" }, 400);
    if (r.erreur) return badRequest(r.erreur, r.code);
    entree = r.entree;
    // La visite proposée était « Proposé » dans le calendrier de
    // l'entreprise : confirmée avec l'adresse exacte, ou annulée.
    if (r.proposition?.eventId) {
      const maj = body.rdvStatus === "accepted" ? { status: "Confirmé", address: lead.adresseExacte || lead.city || "" } : { status: "Annulé" };
      await getSupabaseAdmin().from("calendar_events").update(maj).eq("id", r.proposition.eventId).eq("user_id", lead.userId).then(() => null, () => null);
    }
    notifierEntreprise(db, notifKojiPage(lead, { visite: body.rdvStatus, rdvDate: r.proposition?.rdvDate || "" }), { particulierUserId: user.id, maintenant });
  } else {
    if (!texte) return badRequest("Écrivez un message.");
    let pieces = [];
    if (lu) {
      const r = await enregistrerPieceKojiPage(body.piece, { leadId: lead.id });
      if (r.erreur) return badRequest(r.erreur, 500);
      pieces = [r.piece];
    }
    entree = ecrireKojiPage(lead, texte, { maintenant, pieces });
    notifierEntreprise(db, notifKojiPage(lead, { texte }), { particulierUserId: user.id, maintenant });
  }
  await writeDb(db);
  const liens = entree.pieces?.length ? await liensDesPieces([entree]) : new Map();
  const message = messagesKojiPage(lead, { liens }).find((m) => m.id === entree.id) || null;
  return ok({ message }, 201);
}
