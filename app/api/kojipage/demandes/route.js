import { badRequest, ok } from "../../../../lib/http";
import { addHistory, readDb, writeDb } from "../../../../lib/db";
import { loadEntrepriseProfile, resolveEntreprise } from "../../../../lib/entreprise-auth";
import { getSupabaseAdmin } from "../../../../lib/supabase";
import { sendClientMessageEmail } from "../../../../lib/mailer";
import { fixText } from "../../../../lib/text";
import { ETATS_DEMANDE, MOTIFS_DECLIN, budgetCompatibilite, clientAffiche, etatDemande, offreKojiPage, radarSansReponse, sourceDemande, texteProjet } from "../../../../lib/kojipage";
import { demandesDe, messageDevisGuide, preparerBaseDevis, siteDe, urlsPhotos } from "../../../../lib/kojipage-serveur";
import { notifierParticuliers } from "../../../../lib/notifications-particulier";
import { notifReponseKojiPage } from "../../../../lib/fils-client";
import { lirePiece, texteDePiece } from "../../../../lib/pieces-radar";
import { enregistrerPieceKojiPage } from "../../../../lib/pieces-radar-serveur";

// Demandes reçues par la KojiPage (maquette PRO-13.1) : réservées à
// l'entreprise, sans jeton. Coordonnées complètes après la première
// réponse. GET (liste, ?id= fiche) · POST { action: repondre | appele |
// decliner | visite | preparer | devis, id }.

const texte = (v, max) => fixText(String(v ?? "")).trim().slice(0, max);

function ligne(d) {
  const etat = etatDemande(d);
  const client = clientAffiche(d);
  const budget = budgetCompatibilite(d.budget, d.base?.ttc);
  return {
    id: d.id,
    titre: d.titre || d.prestation || (d.projet?.piece ? `${d.projet.piece}${d.projet.surface ? `, ${d.projet.surface} m²` : ""}` : "Demande de devis"),
    client: client.nom,
    ville: d.city || "",
    createdAt: d.createdAt,
    source: d.source || "page",
    sourceTexte: sourceDemande(d.source),
    etat,
    etatTexte: ETATS_DEMANDE[etat],
    budget: budget ? (budget.compatible ? "budget compatible" : budget.texte) : "",
    declinMotif: d.declineeMotif ? MOTIFS_DECLIN[d.declineeMotif] || d.declineeMotif : "",
    quoteNumber: d.quoteNumber || "",
    // Note v3 : délai avant que Koji propose au client le Radar.
    radar: radarSansReponse(d),
    radarPublieLe: d.radarPublieLe || ""
  };
}

async function devisEnvoyes(demandes) {
  const ids = demandes.map((d) => d.quoteId).filter(Boolean);
  if (!ids.length) return;
  const { data } = await getSupabaseAdmin().from("quotes").select("id,status,reference,web_extras").in("id", ids);
  const parId = new Map((data || []).map((q) => [q.id, q]));
  for (const d of demandes) {
    const q = parId.get(d.quoteId);
    if (!q) continue;
    d.quoteNumber = q.reference || "";
    d.devisEnvoye = ["Envoye", "Signe"].includes(q.status) || ["Envoye", "Signe"].includes(q.web_extras?.signatureStatus);
  }
}

async function contexte(request, body = null) {
  const entreprise = await resolveEntreprise(request, body);
  if (!entreprise) return { erreur: badRequest("Session expirée. Reconnectez-vous.", 401) };
  const webUser = await loadEntrepriseProfile(entreprise);
  return { entreprise, webUser, userId: entreprise.userId, offre: offreKojiPage(webUser) };
}

export async function GET(request) {
  const c = await contexte(request);
  if (c.erreur) return c.erreur;
  const db = await readDb();
  const demandes = demandesDe(db, c.userId);
  await devisEnvoyes(demandes).catch(() => null);
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return ok({ demandes: demandes.map(ligne), offre: c.offre });
  const d = demandes.find((x) => x.id === id);
  if (!d) return badRequest("Demande introuvable.", 404);
  const client = clientAffiche(d);
  const urls = await urlsPhotos(d.photos || []);
  const budget = budgetCompatibilite(d.budget, d.base?.ttc);
  return ok({
    demande: {
      ...ligne(d),
      client,
      message: d.message || "",
      projet: d.projet || null,
      projetTexte: d.projet ? texteProjet(d.projet) : "",
      photos: (d.photos || []).map((r) => urls[r]).filter(Boolean),
      base: d.base || null,
      budgetDetail: budget,
      budgetChoix: budget && !budget.compatible ? d.budgetChoix || "" : "",
      messages: d.messages || [],
      visite: d.visite || null,
      // Lot C : le client a un espace Koji (il répond et confirme la visite
      // dans Koji) ; adresse exacte donnée à la confirmation de la visite.
      espaceKoji: Boolean(d.clientUserId),
      adresseExacte: d.visite?.confirmeeLe ? d.adresseExacte || "" : "",
      quoteId: d.quoteId || "",
      messageDevis: messageDevisGuide(d)
    },
    offre: c.offre
  });
}

function signature(webUser) {
  const b = webUser.business || {};
  return [b.raisonSociale, b.phone].filter(Boolean).join(" · ");
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const c = await contexte(request, body);
  if (c.erreur) return c.erreur;
  const { webUser, userId, offre } = c;
  const db = await readDb();
  const d = (db.companySiteLeads || []).find((x) => x.id === body.id && x.userId === userId);
  if (!d) return badRequest("Demande introuvable.", 404);
  const maintenant = new Date().toISOString();
  const nom = webUser.business?.raisonSociale || "L'entreprise";
  const replyTo = webUser.business?.emailPro || webUser.email || undefined;
  d.messages = d.messages || [];

  // Lot C : demande reliée à l'espace Koji Client du client (clientUserId) :
  // il lit la réponse dans Koji (notification, push, e-mail selon ses
  // réglages) et répond depuis Koji ; l'e-mail direct garde le lien du fil.
  const espace = Boolean(d.clientUserId);
  const lienFil = `${process.env.NEXT_PUBLIC_SITE_URL || "https://getkoji.io"}/client/messages?fil=${encodeURIComponent(`kojipage:${d.id}`)}`;
  const piedKoji = espace ? `\n\nRépondez dans votre espace Koji : ${lienFil}` : "";
  const prevenirClient = (t, options = {}) => {
    if (espace) notifierParticuliers(db, [d.clientUserId], notifReponseKojiPage(d, { nomEntreprise: nom, texte: t, ...options }), maintenant);
  };

  if (body.action === "repondre") {
    // Photo ou PDF joint (audit messagerie n° 20) : seulement quand le
    // client a un espace Koji, où il la lit (un e-mail ne la porte pas).
    const lu = body.piece ? lirePiece(body.piece) : null;
    if (lu?.erreur) return badRequest(lu.erreur);
    if (lu && !espace) return badRequest("Ce client n'a pas d'espace Koji : la pièce jointe ne peut pas lui parvenir. Envoyez-la-lui par e-mail.");
    const t = texte(body.texte, 2000) || (lu ? texteDePiece(lu.nom) : "");
    if (!t) return badRequest("Écrivez votre réponse.");
    if (!d.email && !espace) return badRequest("Ce client a laissé seulement son téléphone : appelez-le, puis notez « Client appelé ».");
    let pieces = [];
    if (lu) {
      const r = await enregistrerPieceKojiPage(body.piece, { leadId: d.id });
      if (r.erreur) return badRequest(r.erreur, 500);
      pieces = [r.piece];
    }
    if (d.email) {
      const mention = pieces.length ? `\n\nPièce jointe : ${pieces[0].nom} (dans votre espace Koji)` : "";
      const envoi = await sendClientMessageEmail({ to: d.email, subject: `${nom} · votre demande de devis`, message: `${t}${mention}\n\n${signature(webUser)}${piedKoji}`, replyTo }).catch(() => null);
      if (envoi && envoi.ok === false && !espace) return badRequest("L'e-mail n'est pas parti. Réessayez.");
    }
    d.messages.push({ id: `${d.id}-${d.messages.length + 1}`, texte: t, le: maintenant, entreprise: true, ...(pieces.length ? { pieces } : {}) });
    d.reponduLe = d.reponduLe || maintenant;
    prevenirClient(t);
  } else if (body.action === "appele") {
    d.messages.push({ texte: "Client appelé.", le: maintenant, entreprise: true });
    d.reponduLe = d.reponduLe || maintenant;
  } else if (body.action === "decliner") {
    const motif = MOTIFS_DECLIN[body.motif] ? body.motif : "";
    if (!motif) return badRequest("Choisissez un motif.");
    const t = texte(body.texte, 1000);
    if (d.email) {
      await sendClientMessageEmail({
        to: d.email,
        subject: `${nom} · votre demande de devis`,
        message: `Bonjour,\n\nMerci pour votre demande. ${nom} ne peut pas la prendre en charge (${MOTIFS_DECLIN[motif]}).${t ? `\n\n${t}` : ""}\n\nVous pouvez décrire votre projet sur Koji pour trouver une autre entreprise : ${process.env.NEXT_PUBLIC_SITE_URL || "https://getkoji.io"}/particulier`,
        replyTo
      }).catch(() => null);
    }
    d.declineeLe = maintenant;
    d.declineeMotif = motif;
    d.reponduLe = d.reponduLe || maintenant;
    if (espace) {
      const declin = `${nom} ne peut pas prendre votre demande (${MOTIFS_DECLIN[motif]}).${t ? ` ${t}` : ""}`;
      d.messages.push({ id: `${d.id}-${d.messages.length + 1}`, texte: declin, le: maintenant, entreprise: true });
      prevenirClient(declin, { declinee: true });
    }
  } else if (body.action === "visite") {
    const quand = String(body.date || "");
    const debut = new Date(quand);
    if (Number.isNaN(debut.getTime()) || debut.getTime() < Date.now()) return badRequest("Choisissez une date et une heure à venir.");
    const lisible = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(debut).replace(":", " h ");
    const t = texte(body.texte, 1000);
    if (d.email) {
      // Avec un espace Koji, le client confirme dans Koji (adresse exacte
      // demandée à ce moment-là) ; sinon il répond à l'e-mail.
      const suite = espace ? `Confirmez ou refusez dans votre espace Koji : ${lienFil}` : "Répondez à cet e-mail pour confirmer ou proposer un autre moment.";
      const envoi = await sendClientMessageEmail({ to: d.email, subject: `${nom} · proposition de visite`, message: `Bonjour,\n\nPour préparer votre devis, je vous propose une visite le ${lisible}.${t ? `\n\n${t}` : ""}\n\n${suite}\n\n${signature(webUser)}`, replyTo }).catch(() => null);
      if (envoi && envoi.ok === false && !espace) return badRequest("L'e-mail n'est pas parti. Réessayez.");
    }
    const { data: evenement } = await getSupabaseAdmin().from("calendar_events").insert({
      user_id: userId, title: `Visite · ${d.name || "demande KojiPage"}`, event_type: "Visite technique", client_name: fixText(d.name || ""),
      address: fixText(d.adresseExacte || d.city || ""), start_at: debut.toISOString(), end_at: new Date(debut.getTime() + 3600000).toISOString(),
      all_day: false, status: "Proposé", progress: 0, notes: (d.projet ? texteProjet(d.projet) : d.message || "").slice(0, 1000)
    }).select("id").maybeSingle().then((r) => r, () => ({ data: null }));
    d.visite = { le: debut.toISOString(), proposeeLe: maintenant };
    // Une proposition que le client peut accepter ou refuser dans Koji ;
    // le calendrier passe alors à « Confirmé » (ou « Annulé »).
    d.messages.push({ id: `${d.id}-${d.messages.length + 1}`, texte: `Visite proposée le ${lisible}.${t ? ` ${t}` : ""}`, le: maintenant, entreprise: true, kind: "rdv_proposal", rdvDate: debut.toISOString(), ...(evenement?.id ? { eventId: evenement.id } : {}) });
    d.reponduLe = d.reponduLe || maintenant;
    prevenirClient(`Visite proposée le ${lisible}.${t ? ` ${t}` : ""}`, { visite: true });
  } else if (body.action === "preparer") {
    if (!offre.demandes) return badRequest("La base de devis préparée par Koji est incluse dans les offres Pro et Business.", 402);
    try {
      d.base = await preparerBaseDevis({ db, userId, business: webUser.business || {}, demande: d });
    } catch (e) {
      return badRequest(e.message || "Koji n'a pas pu préparer la base. Réessayez.", 502);
    }
  } else if (body.action === "devis") {
    d.quoteId = texte(body.quoteId, 80);
  } else {
    return badRequest("Action inconnue.");
  }
  addHistory(db, { userId, type: `kojipage.demande.${body.action}`, label: `Demande KojiPage : ${body.action}`, entityId: d.id, entityType: "lead" });
  await writeDb(db);
  return ok({ demande: ligne(d), base: d.base || null, client: clientAffiche(d), messages: d.messages });
}
