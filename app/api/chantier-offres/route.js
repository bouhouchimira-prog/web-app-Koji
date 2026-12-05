import { badRequest, ok } from "../../../lib/http";
import { entreprisesAPrevenir } from "../../../lib/radar-diffusion";
import { notifierEntreprise, notifNouveauChantier } from "../../../lib/notifications-entreprise";
import { addHistory, makeToken, readDb, writeDb } from "../../../lib/db";
import { getVerifiedPortalUserId } from "../../../lib/portal-session";
import { getSupabaseAdmin } from "../../../lib/supabase";
import { mapQuote } from "../../../lib/quote-mapping";
import { resolveAdminUserId, PRIMARY_ADMIN_EMAIL } from "../../../lib/admin-account";
import { sendExpertiseAlertEmail, sendNewOfferEmailToEntreprises } from "../../../lib/mailer";
import { fixObjectText, fixText } from "../../../lib/text";
import { maxLength, validateFields } from "../../../lib/validators";
import { MESSAGE_SUSPENDU, compteSuspendu } from "../../../lib/moderation";
import { budgetDonne, lieuDePublication } from "../../../lib/adresse-demande";
import { detailsPourEntreprises } from "../../../lib/radar-details";
import { getDraft, markDraftPublished } from "../../../lib/radar-offer-draft";

// V1 de Radar des Chantiers : cote particulier — creer/lister ses propres
// offres. Stocke dans le blob koji_web_state (db.chantierOffres), pas
// encore une vraie table Supabase.
// Cote particulier 100% gratuit (decision Bilal) : pas de quota, pas de
// supplement payant.
//
// Decisions du 4 septembre : plus de budget saisi par le client — la
// publication se fait a partir d'une expertise IA deja generee
// (app/api/expertise-koji/route.js), qui produit la liste des travaux/
// ouvrages prevus (ouvrages ci-dessous). La fourchette de prix qu'elle
// calculait aussi n'est plus utilisee depuis le 17 octobre (demande
// d'Amira) : chaque entreprise a son propre taux journalier, une
// fourchette calculee depuis la bibliotheque de prix n'a plus de sens a
// annoncer au client ni aux entreprises.

// Sans la durée estimée par l'IA : jamais montrée au particulier (audit D4).
function publicOffer(offer, hasArtisanReply) {
  const { delaiEstimeJours: _delai, ...reste } = offer;
  return { ...fixObjectText(reste), hasArtisanReply };
}

export async function GET(request) {
  const userId = await getVerifiedPortalUserId(request);
  if (!userId) return ok({ offres: [] });

  const db = await readDb();
  const mine = (db.chantierOffres || [])
    .filter((offre) => offre.userId === userId)
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));

  // "Un artisan vous a écrit" (6 oct, badge de la liste "Mes demandes") : au
  // moins un message d'une entreprise sur cette offre — calcule ici plutot
  // que cote client pour eviter un appel /messages par offre.
  const repliedOfferIds = new Set(
    (db.chantierOffreMessages || [])
      .filter((m) => m.senderType === "entreprise")
      .map((m) => m.offerId)
  );

  return ok({ offres: mine.map((offre) => publicOffer(offre, repliedOfferIds.has(offre.id))) });
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const userId = await getVerifiedPortalUserId(request, body);
  if (!userId) return badRequest("Session expirée. Reconnectez-vous.", 401);

  const expertiseId = String(body.expertiseId || "");
  if (!expertiseId) return badRequest("Lancez d'abord une expertise avant de publier.");
  // Ville et code postal suffisent (maquette PRO-13.5) : l'adresse exacte
  // est demandée quand le particulier confirme une visite.
  const lieu = lieuDePublication(body);
  if (lieu.erreur) return badRequest(lieu.erreur);
  const address = fixText(lieu.address);
  const validationError = validateFields(body, {
    address: [(v) => maxLength(v, 200, "L'adresse du chantier")],
    description: [(v) => maxLength(v, 4000, "La description")],
    metier: [(v) => maxLength(v, 100, "Le métier")],
    city: [(v) => maxLength(v, 100, "La ville")],
    postalCode: [(v) => maxLength(v, 20, "Le code postal")]
  });
  if (validationError) return badRequest(validationError);

  const db = await readDb();
  const user = db.users.find((entry) => entry.id === userId);
  if (!user) return badRequest("Profil client introuvable.", 404);
  if (compteSuspendu(user)) return badRequest(MESSAGE_SUSPENDU, 403);

  const supabaseAdmin = getSupabaseAdmin();
  const { data: expertiseRow, error: fetchError } = await supabaseAdmin
    .from("quotes")
    .select("*")
    .eq("id", expertiseId)
    .maybeSingle();
  if (fetchError) return badRequest(`Lecture de l'expertise impossible: ${fetchError.message}`, 500);
  const expertise = expertiseRow ? mapQuote(expertiseRow) : null;
  if (!expertise || !expertise.internalOnly) return badRequest("Expertise introuvable.", 404);
  // L'expertise appartient administrativement au compte admin (voir
  // expertise-koji/route.js), donc le seul moyen de verifier qu'un
  // particulier publie SA propre expertise — et pas celle d'un autre, en
  // devinant/connaissant son id — est ce champ (pose a la creation).
  if (expertise.clientPortalUserId !== userId) return badRequest("Expertise introuvable.", 404);

  // Detail lisible des travaux (24 sept) : le particulier voit desormais
  // les intitules de postes groupes par lot — jamais les prix ni quantites,
  // qui restent internes (expertise.internalOnly) — plutot qu'un seul
  // paragraphe dense genere par l'IA.
  const ouvrages = (expertise.rooms || [])
    .map((room) => ({
      room,
      postes: (expertise.items || []).filter((it) => it.room === room).map((it) => it.label)
    }))
    .filter((r) => r.postes.length > 0);

  // Détails du projet : le récapitulatif relu et corrigé par le client
  // (`details`), sinon le brouillon de l'assistant (anciennes versions de
  // l'app). Le brouillon n'est lu que s'il appartient à ce particulier.
  let brouillon = null;
  const draftId = String(body.draftId || "").trim();
  if (draftId) {
    try {
      const lu = await getDraft(draftId);
      if (lu && lu.user_id === userId) brouillon = lu;
    } catch { /* la publication passe sans le brouillon */ }
  }
  const details = body.details && typeof body.details === "object" && !Array.isArray(body.details)
    ? body.details
    : (brouillon?.data || {});

  const selectedIds = new Set(Array.isArray(body.conseilsSelectionnes) ? body.conseilsSelectionnes.map(String) : []);
  const allConseils = expertise.expertiseConseils || [];
  // Fourchette de prix retiree (17 oct, demande d'Amira) : chaque
  // entreprise a son propre taux journalier (50€ a 600€), une fourchette
  // calculee depuis la bibliotheque de prix n'a plus de sens a annoncer.
  // Les artisans proposent desormais leur propre prix via leur devis,
  // aucune fourchette n'est plus ni calculee ni affichee ni utilisee comme
  // garde-fou (voir app/api/quotes/route.js, qui degrade deja
  // automatiquement des que priceRangeMin/Max sont absents).
  const priceRangeMin = null;
  const priceRangeMax = null;

  const now = new Date().toISOString();
  const offer = {
    id: `radar-${Date.now()}`,
    userId,
    clientName: fixText(user.name || user.email || "Particulier"),
    clientEmail: user.email || "",
    clientPhone: fixText(user.phone || user.personal?.phone || ""),
    photos: Array.isArray(body.photos) ? body.photos.slice(0, 8) : [],
    description: fixText(body.description || expertise.workDescription || ""),
    ouvrages,
    metier: fixText(body.metier || ""),
    address,
    city: fixText(lieu.city),
    postalCode: fixText(lieu.postalCode),
    // Budget facultatif (maquette PRO-13.5) : tel que le client l'a donné,
    // montré aux entreprises, sans effet sur aucun calcul.
    budget: fixText(budgetDonne(body.budget)),
    lat: typeof body.lat === "number" && Number.isFinite(body.lat) ? body.lat : null,
    lon: typeof body.lon === "number" && Number.isFinite(body.lon) ? body.lon : null,
    priceRangeMin,
    priceRangeMax,
    delaiEstimeJours: expertise.expertiseDelaiJours || null,
    conseilsSelectionnes: allConseils.filter((c) => selectedIds.has(c.id)),
    expertiseId,
    priceVisible: true,
    status: "Publiee",
    createdAt: now,
    updatedAt: now,
    publishedAt: now,
    // Preuve de l'accord donné à la publication (maquette CLI-01 : case
    // jamais pré-cochée). Vide pour une demande publiée avant le 18 nov.
    // ou depuis une version de l'app qui n'envoie pas encore l'accord.
    consentementLe: body.consentement === true ? now : "",
    // Tout ce que l'assistant a recueilli, relu par le client (audit A1) :
    // lu par les entreprises sur la fiche du Radar, sans identité ni adresse.
    details: detailsPourEntreprises(details, { nomClient: user.name || user.email || "" }),
    draftId: brouillon ? brouillon.id : ""
  };

  db.chantierOffres.unshift(offer);

  // Relie la conversation enregistree (2 oct, demande d'Amira) a l'offre
  // maintenant qu'elle existe — consultable cote admin sur /admin/clients.
  // Jamais bloquant : une conversation introuvable (log echoue, vieux
  // navigateur sans conversationId...) ne doit jamais empecher la
  // publication de l'offre elle-meme.
  // Audit B15 (5 déc.) : le lien passe par le brouillon (offer.draftId ↔
  // ai_conversations.draft_id, lu par app/api/admin/conversations). L'ancien
  // journal db.radarConversations n'est plus écrit ; il n'est relié ici que
  // pour une publication sans brouillon (ancienne page encore ouverte).
  const conversationId = String(body.conversationId || "").trim();
  if (!offer.draftId && conversationId && Array.isArray(db.radarConversations)) {
    const conversation = db.radarConversations.find((c) => c.id === conversationId && c.userId === userId);
    if (conversation) conversation.chantierOffreId = offer.id;
  }

  // Demande KojiPage restée sans réponse (note v3) : le client l'a soumise
  // ici ; l'entreprise le voit sur sa demande. Seulement la sienne.
  const depuisDemande = String(body.depuisDemande || "").trim();
  if (depuisDemande) {
    const lead = (db.companySiteLeads || []).find((l) => l.id === depuisDemande && l.clientUserId === userId);
    if (lead && !lead.radarPublieLe) {
      lead.radarPublieLe = now;
      lead.radarOffreId = offer.id;
    }
  }

  addHistory(db, {
    userId: "",
    type: "radar.offer_created",
    label: `Offre Radar des Chantiers publiée : ${offer.description.slice(0, 60)}`,
    entityId: offer.id,
    entityType: "chantier-offre",
    meta: { clientUserId: userId, metier: offer.metier, address: offer.address, priceRangeMin, priceRangeMax }
  });

  const adminUserId = await resolveAdminUserId();
  if (adminUserId) {
    db.notifications.unshift({
      id: makeToken("notif"),
      userId: adminUserId,
      accountType: "entreprise",
      type: "radar.expertise_publiee",
      title: "Nouvelle expertise Radar des Chantiers publiée",
      message: offer.description.slice(0, 100),
      offerId: offer.id,
      quoteId: expertiseId,
      read: false,
      createdAt: now
    });
  }

  // Alerte « nouveau chantier dans votre zone » (PRO-04, lot C) : seulement
  // les comptes Koji Pro de la zone et du métier (lib/radar-diffusion.js),
  // une notification `radar.offre` dans Koji (téléphone selon le réglage
  // « Un nouveau chantier dans votre zone »), et l'e-mail pour ceux qui
  // l'ont gardé. Jamais bloquant pour la publication.
  let aPrevenir = [];
  try {
    const { data: pros } = await supabaseAdmin.from("users").select("*").eq("is_pro", true);
    aPrevenir = entreprisesAPrevenir(pros || [], offer, db);
    for (const e of aPrevenir) {
      // L'e-mail part ci-dessous en un envoi groupé : la notification ne
      // repart pas par e-mail (canal déjà traité).
      notifierEntreprise(db, { ...notifNouveauChantier(offer, e.id), canal: e.parEmail ? "email-groupe" : "aucun" }, { maintenant: now });
    }
  } catch { /* la publication passe avant l'alerte */ }

  await writeDb(db);

  // Le brouillon publié quitte « Mes projets » (audit A3) ; jamais bloquant.
  if (brouillon) await markDraftPublished(brouillon.id, userId, offer.id).catch(() => {});

  // Relie le devis interne a l'offre maintenant qu'elle existe (pour le
  // retrouver depuis /devis, et pour app/api/estimer-devis/route.js qui en
  // copiera le contenu pour chaque entreprise qui se positionne).
  await supabaseAdmin
    .from("quotes")
    .update({ web_extras: { ...(expertiseRow.web_extras || {}), chantierOffreId: offer.id } })
    .eq("id", expertiseId);

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin;
  sendExpertiseAlertEmail({
    to: PRIMARY_ADMIN_EMAIL,
    offreId: offer.id,
    expertiseId,
    description: offer.description,
    devisUrl: `${appUrl}/devis?id=${expertiseId}`
  }).catch(() => {});

  // E-mail groupé aux entreprises prévenues qui gardent le réglage e-mail
  // (PRO-15.4) ; ne doit jamais faire échouer la publication.
  const emails = aPrevenir.filter((e) => e.parEmail && e.email).map((e) => e.email);
  if (emails.length) {
    sendNewOfferEmailToEntreprises({
      emails,
      metier: offer.metier,
      description: offer.description,
      offreId: offer.id,
      marketplaceUrl: `${appUrl}/marketplace/${offer.id}`
    }).catch(() => {});
  }

  return ok({ offre: publicOffer(offer) }, 201);
}
