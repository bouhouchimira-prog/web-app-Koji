import { badRequest, ok } from "../../../lib/http";
import { addHistory, makeToken, readDb, writeDb, updateDb, DbConflictError } from "../../../lib/db";
import { fixObjectText, fixText } from "../../../lib/text";
import { applyQuoteTotals } from "../../../lib/quote-calculations";
import { getVerifiedAuth } from "../../../lib/server-auth";
import { isVerifiedUserAdmin } from "../../../lib/admin-account";
import { getSupabaseAdmin } from "../../../lib/supabase";
import { mapQuote, quoteToRow, nextQuoteNumberFor } from "../../../lib/quote-mapping";
import { creerAccesSignature, liensSignature, messagesAccesSignature, origineDeRequete, sansMotDePasse } from "../../../lib/acces-signature";
import { nomFichierDevis } from "../../../lib/devis-envoi";
import { avecProfil } from "../../../lib/document-profil.js";
import { figerVersion, versionEnvoyee } from "../../../lib/devis-fige.js";
import { assurerVersionFigee } from "../../../lib/devis-fige-serveur.js";
import { preuveDeRequete } from "../../../lib/signature-devis.js";
import { estRetracte } from "../../../lib/signature-lieu";
import { conserverExemplaire } from "../../../lib/exemplaire-signe.js";
import { avecLignesApp } from "../../../lib/devis-app-lignes.js";
import { finNouvelAcces } from "../../../lib/nouveau-lien-signature.js";

// Réponses TVA du devis (PRO-03.5) : seulement les valeurs connues.
function tvaPropre(v) {
  if (!v || typeof v !== "object") return null;
  const choix = (valeur, permis) => (permis.includes(valeur) ? valeur : "");
  return {
    client: choix(v.client, ["particulier", "entreprise", "sous-traitance"]),
    local: choix(v.local, ["logement-ancien", "logement-neuf", "professionnel"]),
    travaux: choix(v.travaux, ["renovation", "energetique", "construction"]),
    commande: fixText(String(v.commande || "")).slice(0, 60)
  };
}

const emailValide = (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || "").trim()) ? String(v).trim() : "");
import { ensureChantierForQuote, generateTasksForSignedQuote } from "../../../lib/quote-projects";
import { ensureClientPortalAccess } from "../../../lib/client-portal-access";
import { createPaiementEcheancesForQuote } from "../../../lib/chantier-paiements";
import { recordEstimationAccuracy } from "../../../lib/estimation-accuracy";
import { recordIaDevisOutcome } from "../../../lib/ia-devis-outcomes";
import { checkTrialSendLimit, checkTrialEditLimit, persistTrialPatch } from "../../../lib/plan";
import { buildWebUser } from "../../../lib/user-profile";
import { sendClientMessageEmail, sendQuoteToClientEmail } from "../../../lib/mailer";
import { cgvPourEnvoi } from "../../../lib/compte-serveur";
import { compterDevis, messageRelance } from "../../../lib/devis-liste";
import { acompteAPartirDu, finRetractation } from "../../../lib/signature-lieu";
import { estTauxReduit } from "../../../lib/tva";
import { buildQuotePdf } from "../../../lib/document-generator";
import { nomFichierDevis as nomPdfDevis } from "../../../lib/devis-envoi";
import { notifDevisEnvoye } from "../../../lib/notifications-particulier";
import { notifierParticuliersDuDevis } from "../../../lib/notifications-particulier-serveur";

// Quotes live in the shared `quotes` table used by the koji-main Flutter app
// (same table it reads via QuoteRepository), so both apps see the same devis.
// `rooms`/`items` stay a JSON blob on the row (like koji-web always stored
// them) instead of being split into the app's `quote_rooms`/`quote_tasks`
// tables, to avoid rewriting DevisEditor.jsx's data shape. Fields the mobile
// schema has no column for live in `web_extras` JSONB; fields the mobile app
// already reads (client, dates, company) are mirrored into `metadata` JSONB
// so a web-created devis also renders correctly on mobile.

const QUOTE_HISTORY_LABEL = {
  ready: (q) => `Devis prêt à envoyer : ${q.quoteNumber}`,
  send: (q) => `Lien de signature cree: ${q.quoteNumber}`,
  "accept-manually": (q) => `Devis accepte manuellement: ${q.quoteNumber}`,
  "signer-sur-place": (q) => `Devis signé sur place : ${q.quoteNumber}`,
  refuse: (q) => `Devis marque refuse: ${q.quoteNumber}`,
  archive: (q) => `Devis archive: ${q.quoteNumber}`,
  cancel: (q) => `Devis annule: ${q.quoteNumber}`,
  restore: (q) => `Devis restaure: ${q.quoteNumber}`
};

function normalizeEmail(value = "") {
  return String(value || "").trim().toLowerCase();
}

function normalizePhone(value = "") {
  return String(value || "").replace(/\D/g, "");
}

// Accès de signature : le même modèle que les devis envoyés depuis l'app
// (lib/acces-signature.js). Seule l'empreinte du mot de passe est
// enregistrée ; le brouillon d'envoi (mailOutbox / smsOutbox) ne le contient
// pas. Le mot de passe en clair n'est rendu qu'à l'appelant, pour l'e-mail
// et la réponse de l'API.
function buildSignatureAccess(db, quote, body, request, now) {
  const email = normalizeEmail(body.clientEmail || quote.clientEmail || "");
  const phone = fixText(body.clientPhone || quote.clientPhone || "");
  // Lot B : accès jusqu'à la fin de validité du devis ; nouvelle version =
  // nouveau jeton (l'ancien lien ne mène plus à rien, PRO-03.6).
  const { access, password, champs } = creerAccesSignature({ quote, email, phone, origin: origineDeRequete(request), now, validityDays: quote.validityDays, nouveauJeton: Boolean(quote.sentAt) });
  Object.assign(quote, champs);
  quote.clientEmail = email || quote.clientEmail || "";
  quote.clientPhone = phone || quote.clientPhone || "";

  db.mailOutbox = db.mailOutbox || [];
  db.smsOutbox = db.smsOutbox || [];
  const { mail, sms } = messagesAccesSignature({ quote, access, now, fixText });
  if (mail) db.mailOutbox.unshift(mail);
  if (sms) db.smsOutbox.unshift(sms);

  return { ...access, password };
}

function removeDraftNotification(db, quoteId, userId = "") {
  db.notifications = (db.notifications || []).filter((notification) => {
    if (notification.type !== "quote.draft" || notification.quoteId !== quoteId) return true;
    return userId && notification.userId && notification.userId !== userId;
  });
}

function syncDraftNotification(db, quote, userId = "") {
  const ownerId = quote.userId || userId || "";
  if (!quote.isCreationDraft || quote.status !== "Brouillon en cours") {
    removeDraftNotification(db, quote.id, ownerId);
    return;
  }

  const now = new Date().toISOString();
  const draftStep = Number(quote.draftStep || quote.draftData?.step || 1);
  const project = fixText(quote.project || quote.projectReference || "Brouillon");
  const existingIndex = (db.notifications || []).findIndex((notification) => (
    notification.type === "quote.draft" &&
    notification.quoteId === quote.id &&
    (notification.userId || "") === ownerId
  ));
  const existing = existingIndex === -1 ? null : db.notifications[existingIndex];
  const notification = {
    ...(existing || {}),
    id: existing?.id || `notif-draft-${quote.id}`,
    userId: ownerId,
    type: "quote.draft",
    title: "Devis en cours de création",
    message: "Un devis en cours de création a été détecté. Souhaitez-vous le reprendre ?",
    metaLabel: `${project} - étape ${draftStep}`,
    quoteId: quote.id,
    actionUrl: `/chantier/new?resumeDraft=${encodeURIComponent(quote.id)}`,
    actionLabel: "Continuer",
    secondaryAction: "delete-draft",
    read: existing?.read || false,
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };

  if (existingIndex === -1) db.notifications.unshift(notification);
  else db.notifications[existingIndex] = notification;
}

// Backfills the client portal password/identifier on quotes that were sent before these
// fields were stored on clientPortalAccess, so existing chantiers don't need a resend.
function withClientPortalAccess(quote, db) {
  if (!quote.clientPortalUserId) return quote;
  const hasPassword = quote.clientPortalAccess?.password;
  const hasIdentifier = quote.clientPortalAccess?.portalIdentifier;
  if (hasPassword && hasIdentifier) return quote;
  const clientUser = db.users.find((item) => item.id === quote.clientPortalUserId);
  if (!clientUser) return quote;
  return {
    ...quote,
    clientPortalAccess: {
      ...(quote.clientPortalAccess || {}),
      portalIdentifier: quote.clientPortalAccess?.portalIdentifier || clientUser.portalIdentifier || "",
      password: quote.clientPortalAccess?.password || clientUser.password || ""
    }
  };
}

export async function GET(request) {
  const auth = await getVerifiedAuth(request);
  const year = new Date().getFullYear();
  if (!auth) return ok({ quotes: [], nextQuoteNumber: `${year}_1049` });

  // Admin bypass (2026-11) : un compte admin voit les devis de tous les
  // utilisateurs, pas seulement les siens. RLS is_admin (migration 0004)
  // autorise la lecture cote base ; ici on utilise le client admin pour
  // court-circuiter le filtre user_id.
  const isAdmin = await isVerifiedUserAdmin(auth.userId);
  const client = isAdmin ? getSupabaseAdmin() : auth.supabase;
  let query = client.from("quotes").select("*").order("created_at", { ascending: false });
  if (!isAdmin) query = query.eq("user_id", auth.userId);
  const { data, error } = await query;
  if (error) return badRequest(`Lecture des devis impossible: ${error.message}`, 500);

  const db = await readDb();
  // Les devis internes de l'expertise Radar des Chantiers (internalOnly,
  // voir lib/quote-mapping.js) appartiennent administrativement au compte
  // admin tant qu'aucune entreprise ne s'est positionnee dessus — jamais a
  // afficher dans la liste de devis d'une entreprise, meme le compte admin
  // lui-meme quand il navigue son propre espace entreprise.
  const quotes = (data || [])
    .map((row) => withClientPortalAccess(mapQuote(row), db))
    .filter((quote) => !quote.internalOnly);

  // Badge Devis du menu (PRO-03) : seulement les compteurs, sur ses propres
  // devis (même pour un compte admin).
  if (new URL(request.url).searchParams.get("compteurs") === "1") {
    const miens = quotes.filter((q) => q.userId === auth.userId && q.status !== "Archive");
    return ok({ compteurs: compterDevis(miens, new Date().toISOString().slice(0, 10)) });
  }
  const nextQuoteNumber = await nextQuoteNumberFor(auth);

  return ok({ quotes, nextQuoteNumber });
}

export async function POST(request) {
  const body = await request.json();
  const auth = await getVerifiedAuth(request, body);
  if (!auth) return badRequest("Session expirée. Reconnectez-vous.", 401);

  const now = new Date().toISOString();
  const quoteDate = body.quoteDate || body.createdAt || now.slice(0, 10);
  const quoteNumber = await nextQuoteNumberFor(auth);

  const draft = {
    id: "",
    userId: auth.userId,
    quoteNumber,
    versionNumber: body.versionNumber || "001",
    client: fixText(body.client || "Client"),
    clientReference: fixText(body.clientReference || ""),
    clientEmail: body.clientEmail || "",
    clientPhone: fixText(body.clientPhone || ""),
    clientType: body.clientType === "societe" ? "societe" : "particulier",
    clientFirstName: fixText(body.clientFirstName || ""),
    clientLastName: fixText(body.clientLastName || ""),
    clientCompanyName: fixText(body.clientCompanyName || ""),
    project: fixText(body.project || "Chantier"),
    projectId: body.projectId || "",
    projectReference: body.projectReference || "",
    contactId: body.contactId || "",
    chantierAddress: fixText(body.chantierAddress || ""),
    chantierAddressDetails: body.chantierAddressDetails ? fixObjectText(body.chantierAddressDetails) : null,
    startDate: body.startDate || "",
    expectedDuration: fixText(body.expectedDuration || ""),
    workDescription: fixText(body.workDescription || ""),
    validityDays: Number(body.validityDays || 30),
    company: fixObjectText(body.company || {}),
    quoteDate,
    status: fixText(body.status || "Brouillon"),
    signatureStatus: "Non envoye",
    rooms: fixObjectText(body.rooms || []),
    items: fixObjectText(body.items || []),
    notes: fixObjectText(body.notes || []),
    surcharges: fixObjectText(body.surcharges || []),
    situationFactors: fixObjectText(body.situationFactors || {}),
    vatRate: Number(body.vatRate ?? 20),
    tva: tvaPropre(body.tva),
    autoliquidation: body.autoliquidation === true,
    draftStep: Number(body.draftStep || 0),
    draftData: fixObjectText(body.draftData || null),
    isCreationDraft: Boolean(body.isCreationDraft),
    totalHt: Number(body.totalHt || 0),
    totalTtc: Number(body.totalTtc || 0),
    createdAt: quoteDate,
    createdAtIso: now,
    updatedAt: now
  };
  const computed = applyQuoteTotals(draft);
  const row = quoteToRow(computed, auth.userId);

  const { data: inserted, error } = await auth.supabase.from("quotes").insert(row).select().single();
  if (error) return badRequest(`Création du devis impossible: ${error.message}`, 500);

  const quote = mapQuote(inserted);

  if (quote.projectId) {
    await auth.supabase.from("chantiers").update({ status: "Devis genere" }).eq("id", quote.projectId);
  }

  // Verrouillage optimiste + retry automatique (P1-4) sur le blob partage.
  try {
    await updateDb((db) => {
      syncDraftNotification(db, quote, auth.userId);
      addHistory(db, {
        userId: auth.userId,
        type: "quote.created",
        label: `Devis enregistre: ${quote.quoteNumber}`,
        entityId: quote.id,
        entityType: "quote",
        meta: { totalTtc: quote.totalTtc }
      });
      return db;
    });
  } catch (e) {
    if (e instanceof DbConflictError) return badRequest("Conflit d'écriture, réessayez.", 409);
    throw e;
  }

  return ok({ quote }, 201);
}

export async function PATCH(request) {
  const body = await request.json();
  const auth = await getVerifiedAuth(request, body);
  if (!auth) return badRequest("Session expirée. Reconnectez-vous.", 401);
  if (!body.id) return badRequest("Identifiant du devis manquant.");

  const { data: existingRow, error: fetchError } = await auth.supabase
    .from("quotes")
    .select("*")
    .eq("id", body.id)
    .eq("user_id", auth.userId)
    .maybeSingle();
  if (fetchError) return badRequest(`Lecture du devis impossible: ${fetchError.message}`, 500);
  if (!existingRow) return ok({ error: "Devis introuvable." }, 404);

  const now = new Date().toISOString();
  const quote = mapQuote(existingRow);
  const action = body.action || "update";

  // Garde-fous d'essai (30 sept) : uniquement sur les actions explicites
  // "ready" (Confirmer) et "send" (Envoyer) — jamais sur "update", qui est
  // aussi le chemin de la sauvegarde automatique de DevisEditor.jsx et se
  // declencherait a chaque frappe. checkTrialGenerateLimit/checkTrialEditLimit
  // couvrent deja Generer/Apercu, voir app/api/quotes/[id]/documents/route.js.
  if (action === "ready" || action === "send") {
    const { data: ownerProfile } = await auth.supabase.from("users").select("email, business_info").eq("id", auth.userId).maybeSingle();
    const actor = buildWebUser({ id: auth.userId, email: ownerProfile?.email || "", profile: ownerProfile });

    const editGate = checkTrialEditLimit(actor, quote.id);
    if (!editGate.allowed) return badRequest(editGate.reason, 402);

    let sendGate = { allowed: true, claim: false };
    if (action === "send") {
      sendGate = checkTrialSendLimit(actor, quote);
      if (!sendGate.allowed) return badRequest(sendGate.reason, 402);
    }

    await persistTrialPatch(auth.supabase, auth.userId, {
      ...(editGate.claim || editGate.nextCount > 0 ? { _trialQuoteId: quote.id, _trialSaveCount: editGate.nextCount } : {}),
      ...(sendGate.claim ? { _trialQuoteId: quote.id } : {})
    });
  }

  if (action === "ready") {
    quote.status = "Pret a envoyer";
    quote.readyAt = now;
  }

  let signatureAccess = null;
  let emailSendResult = null;
  const sideDb = await readDb();

  // Lot B (audit n° 9 et 53) : un devis signé (ou rétracté) ne se renvoie
  // plus et ne se modifie plus, sans contournement : toute modification passe
  // par un avenant (PRO-05).
  const signeOuRetracte = quote.signatureStatus === "Signe" || quote.status === "Signe" || quote.status === "accepte" || estRetracte(quote);
  if (action === "send" && signeOuRetracte) {
    return badRequest("Ce devis est signé : il ne se renvoie plus. Toute modification passe par un avenant.", 409);
  }
  if ((action === "accept-manually" || action === "signer-sur-place") && estRetracte(quote)) {
    return badRequest("Le client s'est rétracté : ce devis ne se signe plus. Envoyez-lui un nouveau devis.", 409);
  }
  if (action === "update" && signeOuRetracte) {
    return badRequest("Ce devis est signé : il ne se modifie plus. Toute modification passe par un avenant.", 409);
  }
  // Devis envoyé avant le lot B, sans version figée : figé tel qu'il est en
  // base AVANT la première modification (« Modifier » ne touche plus ce que
  // le client lit).
  let rowFige = existingRow;
  if (action === "update" && quote.status === "Envoye" && !versionEnvoyee(existingRow)) {
    rowFige = await assurerVersionFigee(getSupabaseAdmin(), existingRow).catch(() => existingRow);
  }

  // Déjà envoyé une fois : ce nouvel envoi est une nouvelle version (CLI-04).
  const dejaEnvoye = Boolean(quote.sentAt);
  if (action === "send") {
    if (!quote.signatureToken) quote.signatureToken = makeToken("sig");
    if (quote.sentAt) {
      const currentVer = parseInt(quote.versionNumber || "001", 10);
      quote.versionNumber = String(currentVer + 1).padStart(3, "0");
    }
    signatureAccess = buildSignatureAccess(sideDb, quote, body, request, now);
    quote.signatureProvider = "koji-signature";
    // Canaux de cet envoi, rappelés dans « Conditions envoyées » (PRO-03.3).
    quote.envoi = {
      kojiClient: body.includeSignatureLink !== false,
      email: body.sendEmail === true,
      sms: body.canalSms === true
    };
    quote.status = "Envoye";
    quote.signatureStatus = "En attente";
    quote.sentAt = now;
    quote.viewedAt = "";
    if (quote.projectId) {
      await auth.supabase.from("chantiers").update({ status: "En attente signature" }).eq("id", quote.projectId);
    }

    // Envoi reel au client (16 oct, fenetre "Envoyer le devis") — opt-in
    // explicite (body.sendEmail === true) pour ne jamais faire partir un
    // email depuis les appels existants (Regenerer les acces, etc.) qui ne
    // demandent que de nouveaux identifiants a copier-coller. Ne doit
    // jamais faire echouer l'envoi lui-meme : la reponse reste exploitable
    // (lien a partager a la main) meme si l'email echoue.
    if (body.sendEmail === true && signatureAccess.email) {
      let pdfBuffer = null;
      if (body.includePdf !== false) {
        try {
          const origin = new URL(request.url).origin;
          const pdfRes = await fetch(`${origin}/api/quotes/${quote.id}/documents?type=quote&format=pdf`, {
            headers: { authorization: `Bearer ${auth.token}` }
          });
          if (pdfRes.ok) pdfBuffer = Buffer.from(await pdfRes.arrayBuffer());
        } catch {
          // PJ manquante != envoi bloque — l'email part quand meme sans PDF.
        }
      }
      // Réponses du client : à l'e-mail de l'entreprise sur le devis, sinon
      // à celui du compte.
      const replyTo = emailValide(quote.company?.email)
        || emailValide((await auth.supabase.from("users").select("email").eq("id", auth.userId).maybeSingle()).data?.email)
        || undefined;
      const cgv = await cgvPourEnvoi(auth.supabase, auth.userId).catch(() => null);
      const mailResult = await sendQuoteToClientEmail({
        extraPdfs: cgv ? [cgv] : [],
        to: signatureAccess.email,
        subject: fixText(body.emailSubject || `Votre devis ${quote.quoteNumber}`),
        message: fixText(body.emailMessage || ""),
        quoteNumber: quote.quoteNumber,
        pdfBuffer,
        pdfFilename: nomFichierDevis(quote.quoteNumber, quote.client),
        replyTo,
        signatureUrl: signatureAccess.loginUrl,
        identifier: signatureAccess.identifier,
        password: signatureAccess.password,
        includePdf: body.includePdf !== false && Boolean(pdfBuffer),
        includeSignatureLink: body.includeSignatureLink !== false,
        includeCredentials: body.includeCredentials !== false
      }).catch((err) => ({ ok: false, error: err.message }));
      emailSendResult = mailResult;

      if (body.sendCopyToSelf === true) {
        const { data: ownerProfile2 } = await auth.supabase.from("users").select("email").eq("id", auth.userId).maybeSingle();
        if (ownerProfile2?.email) {
          await sendQuoteToClientEmail({
            to: ownerProfile2.email,
            subject: `[Copie] ${fixText(body.emailSubject || `Votre devis ${quote.quoteNumber}`)}`,
            message: fixText(body.emailMessage || ""),
            quoteNumber: quote.quoteNumber,
            pdfBuffer,
            pdfFilename: nomFichierDevis(quote.quoteNumber, quote.client),
            signatureUrl: signatureAccess.loginUrl,
            identifier: signatureAccess.identifier,
            password: signatureAccess.password,
            includePdf: body.includePdf !== false && Boolean(pdfBuffer),
            includeSignatureLink: body.includeSignatureLink !== false,
            includeCredentials: body.includeCredentials !== false
          }).catch(() => {});
        }
      }
    }
  }

  // Signature sur place (maquette PRO-03.7) : le client signe sur l'appareil
  // de l'entreprise, chez lui ou dans les locaux. Cases cochées par lui,
  // horodatées ; rétractation, acompte et démarrage calculés selon le lieu.
  let surPlace = false;
  // Mot de passe Koji Client créé à l'acceptation : rendu une fois dans la
  // réponse, jamais enregistré.
  let motDePassePortail = "";
  if (action === "signer-sur-place") {
    if (quote.signatureStatus === "Signe") return badRequest("Ce devis est déjà signé.", 409);
    const image = String(body.signature || "");
    if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image) || image.length > 400000) return badRequest("La signature du client manque.");
    const lieu = body.lieu === "locaux" ? "locaux" : "domicile";
    const c = body.consentements && typeof body.consentements === "object" ? body.consentements : {};
    const reduit = !quote.autoliquidation && (estTauxReduit(quote.vatRate) || (quote.items || []).some((item) => estTauxReduit(item.tauxTva)));
    if (reduit && !c.mentionTva) return badRequest("Pour la TVA à taux réduit, le client doit certifier la mention avant de signer.");
    const horodate = (coche, le) => (coche ? (Number.isFinite(new Date(le).getTime()) && Math.abs(Date.now() - new Date(le).getTime()) < 3 * 3600000 ? new Date(le).toISOString() : now) : "");
    const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date(now));
    quote.status = "Signe";
    quote.signatureStatus = "Signe";
    quote.signatureProvider = "sur-place";
    quote.signatureLieu = lieu;
    quote.signerName = fixText(body.signerName || quote.client || "Client");
    quote.signedAt = now;
    quote.signatureImage = image;
    quote.consentements = {
      demandeExpresse: horodate(c.demandeExpresse, c.demandeExpresseLe),
      mentionTva: horodate(c.mentionTva, c.mentionTvaLe),
      exemplaireEmail: horodate(c.exemplaireEmail, c.exemplaireEmailLe)
    };
    if (reduit) {
      quote.mentionTva = true;
      quote.mentionTvaLe = quote.consentements.mentionTva;
    }
    quote.retractationJusquau = finRetractation(jour, lieu, quote.clientType);
    quote.acompteAPartirDu = acompteAPartirDu(jour, lieu, quote.clientType);
    quote.demarrageDemande = c.demandeExpresse ? String(quote.startDate || "").slice(0, 10) : "";
    // Preuve (audit n° 36) : heure du serveur, adresse et appareil de
    // l'entreprise, sur lequel le client a signé.
    quote.preuveSignature = { ...preuveDeRequete(request.headers, now), origine: "sur place, appareil de l'entreprise" };
    surPlace = true;
  }

  if ((action === "accept-manually" && quote.signatureStatus !== "Signe") || surPlace) {
    if (!surPlace) {
      quote.status = "Signe";
      quote.signatureStatus = "Signe";
      quote.signatureProvider = "manuel";
      quote.acceptanceReason = body.acceptanceReason === "acompte" ? "acompte" : "verbal";
      quote.acceptanceNote = fixText(body.acceptanceNote || "");
      quote.signerName = fixText(body.signerName || quote.client || "Client");
      quote.signedAt = now;
      // Lot B (audit n° 40) : un particulier garde son droit de rétractation
      // quel que soit le chemin. Lieu donné par l'entreprise (domicile,
      // locaux) ; sans réponse, accord à distance : 14 jours (la règle la
      // plus protectrice, PRO-03.7).
      const lieuAccord = ["domicile", "locaux"].includes(body.lieu) ? body.lieu : "en-ligne";
      const jourAccord = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date(now));
      quote.signatureLieu = lieuAccord;
      quote.retractationJusquau = finRetractation(jourAccord, lieuAccord, quote.clientType);
      quote.acompteAPartirDu = acompteAPartirDu(jourAccord, lieuAccord, quote.clientType);
    }
    quote.projectId = await ensureChantierForQuote(auth.supabase, quote, now);
    generateTasksForSignedQuote(sideDb, quote, now);
    createPaiementEcheancesForQuote(sideDb, quote, now);
    recordEstimationAccuracy(sideDb, quote, now);
    if (quote.projectId) {
      await auth.supabase.from("chantiers").update({ status: "Signe" }).eq("id", quote.projectId);
    }

    // A devis accepted manually (in person, verbally) never goes through the
    // client-facing signature form, so it needs its own client-portal-access
    // creation — otherwise, unlike a Koji-Signature devis, it would never get
    // one at all. Uses whatever email/phone is already on the devis.
    const manualAccess = await ensureClientPortalAccess(sideDb, quote, body, request, now);
    motDePassePortail = manualAccess?.password || "";
    if (manualAccess) {
      quote.clientPortalUserId = manualAccess.userId;
      quote.clientPortalEmail = manualAccess.email;
      quote.clientPortalPhone = manualAccess.phone;
      quote.clientPortalLoginUrl = manualAccess.loginUrl;
      quote.clientPortalAccessSentAt = now;
      // Jamais le mot de passe en clair sur le devis enregistré (lot A1).
      quote.clientPortalAccess = sansMotDePasse(manualAccess);

      sideDb.notifications.unshift({
        id: `notif-client-access-${quote.id}-${Date.now()}`,
        userId: auth.userId,
        type: "client.access.sent",
        title: "Accès espace particulier envoyé",
        message: `L'identifiant ${manualAccess.portalIdentifier || ""} a été envoyé au client pour suivre le chantier.`,
        quoteId: quote.id,
        projectId: quote.projectId || "",
        actionUrl: quote.projectId ? `/chantiers?project=${quote.projectId}` : "",
        actionLabel: "Voir le chantier",
        meta: {
          portalIdentifier: manualAccess.portalIdentifier || "",
          email: manualAccess.email || "",
          phone: manualAccess.phone || "",
          loginUrl: manualAccess.loginUrl || "",
          quoteNumber: quote.quoteNumber || ""
        },
        read: false,
        createdAt: now
      });

      addHistory(sideDb, {
        userId: auth.userId,
        type: "client.access.sent",
        label: `Acces client envoye: ${quote.quoteNumber}`,
        entityId: quote.id,
        entityType: "quote",
        meta: { clientUserId: manualAccess.userId, email: manualAccess.email, phone: manualAccess.phone }
      });
    }
  }

  // Marque explicitement un devis comme refuse par le client (15 oct,
  // tableau de bord Devis d'Amira) — distinct de "cancel"/"Annule", qui
  // sert a l'entreprise a reinitialiser un devis (voir DevisEditor.jsx).
  if (action === "refuse" && quote.signatureStatus !== "Signe") {
    quote.status = "Refuse";
    quote.refusedAt = now;
    quote.refusalReason = fixText(body.refusalReason || "");
  }

  // Relance d'un devis envoyé sans réponse (maquette PRO-03) : e-mail au
  // client avec le lien de signature ; le mot de passe reste celui du premier
  // envoi (il n'est jamais stocké en clair). Le lien est refait à partir du
  // jeton (adresse de base actuelle), pas relu sur le devis.
  // Un devis envoyé depuis l'app avant le lot A1 n'a pas encore d'accès du
  // site : il est créé ici, et ce nouveau mot de passe part avec la relance.
  // Écriture ciblée (web_extras seulement) : la réécriture complète
  // (quoteToRow) effacerait metadata.recap, lots… des devis de l'app.
  if (action === "relancer") {
    if (quote.status !== "Envoye" || quote.signatureStatus === "Signe") return badRequest("Seul un devis envoyé, pas encore signé, se relance.");
    if (!quote.clientEmail) return badRequest("Pas d'e-mail client sur ce devis.");
    const origine = origineDeRequete(request);
    const sansAcces = !quote.signatureToken || !quote.signatureAccessIdentifier || !quote.signatureAccessPasswordHash;
    let extras = { ...(existingRow.web_extras || {}) };
    let nouvelAcces = null;
    if (sansAcces) {
      nouvelAcces = creerAccesSignature({ quote, email: normalizeEmail(quote.clientEmail), phone: quote.clientPhone || "", origin: origine, now, expiresAt: finNouvelAcces(quote, now) });
      extras = { ...extras, ...nouvelAcces.champs, signatureProvider: extras.signatureProvider || "koji-signature" };
      // Enregistré avant l'envoi : le client ne reçoit jamais un accès inconnu.
      const { error: accesErreur } = await auth.supabase.from("quotes")
        .update({ web_extras: extras, access_password: null, updated_at: now })
        .eq("id", body.id).eq("user_id", auth.userId);
      if (accesErreur) return badRequest("La relance n'a pas pu préparer le lien de signature.", 500);
    }
    const identifiant = nouvelAcces ? nouvelAcces.access.identifier : quote.signatureAccessIdentifier;
    const lienSignature = nouvelAcces
      ? nouvelAcces.access.loginUrl
      : liensSignature({ origin: origine, signatureToken: quote.signatureToken, identifier: identifiant }).signatureUrl;
    const message = fixText(String(body.message || "").trim()) || messageRelance(quote, { entreprise: quote.company?.name || "" });
    const lien = [
      "",
      `Consulter et signer le devis : ${lienSignature}`,
      nouvelAcces
        ? `Identifiant : ${identifiant}\nMot de passe provisoire : ${nouvelAcces.password}`
        : `Identifiant : ${identifiant} (mot de passe reçu avec le premier envoi).`
    ].join("\n");
    const envoi = await sendClientMessageEmail({
      to: quote.clientEmail,
      subject: `Votre devis ${quote.quoteNumber}`,
      message: `${message}\n${lien}`,
      replyTo: quote.company?.email || undefined
    });
    if (!envoi.ok) return badRequest(`La relance n'est pas partie : ${envoi.error}`, 502);
    extras = { ...extras, relances: [...(Array.isArray(extras.relances) ? extras.relances : []), { le: now, canal: "email" }] };
    const { data: relanceRow, error: relanceErreur } = await auth.supabase.from("quotes")
      .update({ web_extras: extras, updated_at: now })
      .eq("id", body.id).eq("user_id", auth.userId)
      .select().single();
    if (relanceErreur) return badRequest(`Relance envoyée, mais non enregistrée : ${relanceErreur.message}`, 500);
    return ok({ quote: mapQuote(relanceRow) });
  }

  if (action === "archive") {
    quote.status = "Archive";
    quote.archivedAt = now;
  }

  if (action === "cancel") {
    quote.status = "Annule";
    quote.cancelledAt = now;
  }

  if (action === "restore") {
    // Jamais « Signe » sans signature (audit n° 64).
    const demande = ["Signe", "accepte"].includes(body.status) && quote.signatureStatus !== "Signe" ? "" : body.status;
    quote.status = demande || (quote.signatureStatus === "Signe" ? "Signe" : "Brouillon");
    quote.archivedAt = "";
    quote.restoredAt = now;
  }

  if (action === "delete") {
    // PRO-19.1 : un devis signé ne se supprime jamais (nouvelle version ou avenant).
    if (quote.status === "Signe" || quote.signatureStatus === "Signe") return badRequest("Un devis signé ne se supprime pas : faites une nouvelle version ou un avenant.", 409);
    const { error: delError } = await auth.supabase.from("quotes").delete().eq("id", body.id);
    if (delError) return badRequest(`Suppression impossible: ${delError.message}`, 500);
    removeDraftNotification(sideDb, quote.id, auth.userId);
    addHistory(sideDb, {
      userId: auth.userId,
      type: "quote.deleted",
      label: `Devis supprime: ${quote.quoteNumber}`,
      entityId: quote.id,
      entityType: "quote"
    });
    recordIaDevisOutcome(sideDb, quote, action, now);
    try {
      await writeDb(sideDb);
    } catch (e) {
      if (e instanceof DbConflictError) return badRequest("Conflit d'écriture, réessayez.", 409);
      throw e;
    }
    return ok({ quote: { ...quote, deleted: true } });
  }

  if (action === "update") {
    const allowed = ["client", "clientReference", "clientEmail", "clientPhone", "clientType", "clientFirstName", "clientLastName", "clientCompanyName", "project", "projectId", "projectReference", "contactId", "chantierAddress", "chantierAddressDetails", "startDate", "expectedDuration", "workDescription", "validityDays", "company", "quoteDate", "createdAt", "rooms", "items", "notes", "surcharges", "situationFactors", "vatRate", "totalHt", "totalTtc", "status", "draftStep", "draftData", "isCreationDraft", "paymentMilestones", "tva", "autoliquidation"];
    for (const key of allowed) {
      if (Object.prototype.hasOwnProperty.call(body, key)) {
        if (key === "draftStep") quote[key] = Number(body[key] || 0);
        else if (key === "validityDays") quote[key] = Number(body[key] || 30);
        else if (key === "isCreationDraft") quote[key] = Boolean(body[key]);
        // paymentMilestones ne passe pas par fixObjectText (les libelles
        // libres de l'entreprise n'ont pas besoin de la correction
        // orthographique appliquee aux textes deja rediges) — juste une
        // whitelist de forme, meme principe que quote-mapping.js.
        else if (key === "paymentMilestones") quote[key] = Array.isArray(body[key]) ? body[key] : null;
        else if (key === "tva") quote[key] = tvaPropre(body[key]);
        else if (key === "autoliquidation") quote[key] = body[key] === true;
        // Le statut « signé » ne s'écrit que par une signature (audit n° 64).
        else if (key === "status" && ["Signe", "accepte"].includes(body[key]) && body[key] !== quote.status) continue;
        else quote[key] = fixObjectText(body[key]);
      }
    }
    // Le numéro de version n'augmente qu'à l'envoi (audit n° 30) : un
    // enregistrement manuel n'est pas une version envoyée.
  }

  syncDraftNotification(sideDb, quote, auth.userId);
  if (QUOTE_HISTORY_LABEL[action]) {
    addHistory(sideDb, {
      userId: auth.userId,
      type: `quote.${action}`,
      label: QUOTE_HISTORY_LABEL[action](quote),
      entityId: quote.id,
      entityType: "quote",
      meta: action === "send" ? {
        signatureUrl: quote.signatureUrl,
        localSignatureUrl: quote.localSignatureUrl,
        identifier: signatureAccess?.identifier,
        sentByEmail: Boolean(signatureAccess?.email),
        sentBySms: Boolean(normalizePhone(signatureAccess?.phone || ""))
      } : undefined
    });
  }
  recordIaDevisOutcome(sideDb, quote, action, now);
  try {
    await writeDb(sideDb);
  } catch (e) {
    if (e instanceof DbConflictError) return badRequest("Conflit d'écriture, réessayez.", 409);
    throw e;
  }

  const recalculated = applyQuoteTotals(quote);
  recalculated.updatedAt = now;
  // PRO-03.6 : instantané de ce qui part chez le client, pour montrer les
  // écarts entre versions (la version précédente reste consultable).
  if (action === "send") {
    const snapshot = {
      number: recalculated.versionNumber,
      sentAt: now,
      totalHt: recalculated.totalHt,
      totalTtc: recalculated.totalTtc,
      lines: (recalculated.calculatedItems || []).map((item) => ({
        id: String(item.id || ""),
        label: fixText(item.label || item.name || item.designation || "Ligne"),
        room: fixText(item.room || ""),
        quantity: Number(item.quantity || 0),
        unit: item.unit || "",
        totalHt: Number(item.totalHt || 0)
      }))
    };
    recalculated.versions = [...quote.versions.filter((version) => version.number !== snapshot.number), snapshot].slice(-10);
  }
  const complet = quoteToRow(recalculated, auth.userId);
  // Les champs que quoteToRow ne connaît pas sont gardés (lot B) : version
  // figée, exemplaire signé, brouillon écarté, et metadata.recap / lots /
  // mentions des devis faits dans l'app.
  const row = {
    ...complet,
    metadata: { ...(rowFige.metadata || {}), ...complet.metadata },
    web_extras: { ...(rowFige.web_extras || {}), ...complet.web_extras }
  };
  if (signeOuRetracte) {
    // Devis signé (archivage, annulation, restauration…) : le contenu signé
    // n'est jamais réécrit (totaux recalculés, lignes de l'app absentes de
    // `items`) ; la base le refuse aussi (migration 0021).
    for (const colonne of ["rooms", "items", "total_ht", "total_ttc", "tva_rate"]) delete row[colonne];
  }
  if (action === "send") {
    // Version envoyée figée (PRO-03.6, lib/devis-fige.js) : ce que le client
    // lit et signe, jusqu'au prochain envoi.
    row.web_extras.versionEnvoyee = await figerVersion(getSupabaseAdmin(), { ...row, id: body.id }, { numero: recalculated.versionNumber, now });
    delete row.web_extras.brouillonEcarte;
  }
  if (surPlace) {
    // Signé sur ce que l'entreprise a montré : la ligne courante.
    const signee = await figerVersion(getSupabaseAdmin(), { ...row, id: body.id }, { numero: recalculated.versionNumber, now });
    row.web_extras.versionEnvoyee = signee;
    row.web_extras.versionSignee = { numero: signee.numero, empreinte: signee.empreinte, envoyeeLe: signee.envoyeeLe, signeeLe: now, confirmeeParLeClient: true };
  }
  let { data: updatedRow, error: updateError } = await auth.supabase
    .from("quotes")
    .update(row)
    .eq("id", body.id)
    .select()
    .single();
  if (updateError) return badRequest(`Mise à jour du devis impossible: ${updateError.message}`, 500);

  // Exemplaire signé sur place, conservé avec son empreinte (lot B).
  let pdfSurPlace = null;
  if (surPlace) {
    try {
      await avecProfil(sideDb, updatedRow.user_id);
      const conserve = await conserverExemplaire(getSupabaseAdmin(), {
        pdf: buildQuotePdf({ quote: await avecLignesApp(getSupabaseAdmin(), mapQuote(updatedRow)), project: null, db: sideDb }),
        userId: updatedRow.user_id, quoteId: updatedRow.id, numero: updatedRow.web_extras?.versionNumber, le: now
      });
      pdfSurPlace = conserve.pdf;
      const { data: avecExemplaire } = await auth.supabase.from("quotes")
        .update({ web_extras: { ...(updatedRow.web_extras || {}), exemplaireSigne: conserve.exemplaire } })
        .eq("id", body.id).select().single();
      if (avecExemplaire) updatedRow = avecExemplaire;
    } catch {
      // L'instantané signé (versionSignee) reste la référence.
    }
  }

  const responseQuote = mapQuote(updatedRow);
  // Koji Client (CLI-04) : le particulier qui a un compte voit le devis à
  // signer, ou la nouvelle version, dans ses notifications. Un devis renvoyé
  // remplace la notification non lue du précédent envoi.
  if (action === "send") {
    const ajoutees = await notifierParticuliersDuDevis(sideDb, responseQuote, notifDevisEnvoye(responseQuote, { nouvelleVersion: dejaEnvoye }), {
      remplace: (n) => n.quoteId === responseQuote.id && String(n.type || "").startsWith("devis."),
      maintenant: now
    });
    if (ajoutees) await writeDb(sideDb).catch(() => null);
  }
  // Exemplaire du client (PRO-03.7) : par e-mail s'il l'a demandé en cochant
  // la case, avec le devis signé (information et formulaire de rétractation).
  let exemplaire = null;
  if (surPlace && responseQuote.consentements?.exemplaireEmail && responseQuote.clientEmail) {
    try {
      await avecProfil(sideDb, responseQuote.userId);
      const pdf = pdfSurPlace || buildQuotePdf({ quote: responseQuote, project: null, db: sideDb });
      const sent = await sendClientMessageEmail({
        to: responseQuote.clientEmail,
        subject: `Votre devis signé ${responseQuote.quoteNumber}`,
        message: [
          `Bonjour ${responseQuote.signerName || responseQuote.client || ""},`.trim(),
          "",
          `Voici votre exemplaire du devis ${responseQuote.quoteNumber}, signé le ${new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" }).format(new Date(responseQuote.signedAt))}.`,
          responseQuote.retractationJusquau ? "Vous y trouverez l'information sur votre droit de rétractation et le formulaire à utiliser si vous souhaitez annuler." : "",
          "",
          responseQuote.company?.name || ""
        ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n").trim(),
        replyTo: responseQuote.company?.email || undefined,
        attachments: [{ filename: nomPdfDevis(responseQuote.quoteNumber, responseQuote.client), content: Buffer.from(pdf), contentType: "application/pdf" }]
      });
      exemplaire = { email: Boolean(sent?.ok), erreur: sent?.ok ? "" : sent?.error || "" };
    } catch (error) {
      exemplaire = { email: false, erreur: error.message || "Envoi impossible" };
    }
  }
  // Surface the one-time plaintext password in this response only — it was
  // never written to the row (see buildSignatureAccess), so mapQuote(updatedRow)
  // alone wouldn't have it.
  if (action === "send" && signatureAccess?.password) {
    responseQuote.signatureClientAccess = { ...responseQuote.signatureClientAccess, password: signatureAccess.password };
  }
  if (motDePassePortail && responseQuote.clientPortalAccess) {
    responseQuote.clientPortalAccess = { ...responseQuote.clientPortalAccess, password: motDePassePortail };
  }
  return ok({ quote: responseQuote, emailSent: emailSendResult?.ok ?? null, emailError: emailSendResult?.ok === false ? emailSendResult.error : null, ...(exemplaire ? { exemplaire } : {}) });
}
