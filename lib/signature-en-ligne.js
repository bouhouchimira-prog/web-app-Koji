import { addHistory, readDb, writeDb } from "./db.js";
import { choixParSignature } from "./choix-entreprise.js";
import { fixText } from "./text.js";
import { ensureChantierForQuote, generateTasksForSignedQuote } from "./quote-projects.js";
import { createPaiementEcheancesForQuote } from "./chantier-paiements.js";
import { recordEstimationAccuracy } from "./estimation-accuracy.js";
import { getSupabaseAdmin } from "./supabase.js";
import { mapQuote, ligneApresSignature } from "./quote-mapping.js";
import { sansMotDePasse } from "./acces-signature.js";
import { ensureClientPortalAccess, normalizeEmail } from "./client-portal-access.js";
import { sendClientMessageEmail } from "./mailer.js";
import { nomFichierDevis } from "./devis-envoi.js";
import { pdfDevisServeur } from "./devis-pdf-serveur.js";
import { champsSignes, erreurSignature, estDejaSigne, jourParis, preuveDeRequete } from "./signature-devis.js";
import { dateLongue } from "./chantier-client.js";
import { controleVersionLue, figerVersion, ligneVueParLeClient, modifieeDepuisEnvoi, restaurerContenuSigne, versionEnvoyee } from "./devis-fige.js";
import { conserverExemplaire } from "./exemplaire-signe.js";
import { avecLignesApp } from "./devis-app-lignes.js";
import { finValidite } from "./devis-liste.js";
import { MESSAGE_VALIDITE_DEPASSEE, accesProlonge, validiteDepassee } from "./signature-session.js";
import { acompteApresSignature } from "./signature-lieu.js";
import { MESSAGE_SIGNATURE_EN_COURS, rendreReservation, reserverSignature } from "./signature-verrou.js";
import { notifDevisSigne } from "./notifications-particulier.js";
import { notifierParticuliersDuDevis } from "./notifications-particulier-serveur.js";

// Signature en ligne d'un devis par le particulier (PRO-03.5/03.6/03.7,
// maquettes CLI-02 et CLI-07) : un seul enregistrement pour les deux
// chemins — le lien de signature reçu par e-mail (session de signature
// vérifiée, app/api/signatures/[token]) et l'espace Koji Client (session du
// particulier, app/api/client/chantier/[quoteId]/signer). Les règles sont
// dans lib/signature-devis.js.

const emailValide = (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || "").trim()) ? String(v).trim() : "");

// Exemplaire du client par e-mail : le devis signé (PDF, avec l'information
// et le formulaire de rétractation pour un particulier). `pdf` : l'exemplaire
// conservé (lib/exemplaire-signe.js), le même octet pour octet.
async function envoyerExemplaire(pdf, quote) {
  const adresse = emailValide(quote.signerEmail || quote.clientEmail);
  if (!adresse) return { envoye: false };
  const resultat = await sendClientMessageEmail({
    to: adresse,
    subject: `Votre devis signé ${quote.quoteNumber || ""}`.trim(),
    message: [
      `Bonjour ${quote.signerName || ""},`.replace(" ,", ","),
      "",
      `Voici votre exemplaire du devis ${quote.quoteNumber || ""}, signé en ligne le ${dateLongue(quote.signedAt, true)}.`,
      quote.retractationJusquau ? `Vous pouvez vous rétracter sans motif jusqu'au ${dateLongue(quote.retractationJusquau, true)} inclus : l'information et le formulaire sont à la fin du devis.` : "",
      "",
      fixText(quote.company?.name || "")
    ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n").trim(),
    replyTo: emailValide(quote.company?.email) || undefined,
    attachments: pdf ? [{ filename: nomFichierDevis(quote.quoteNumber, quote.signerName || quote.client), content: pdf, contentType: "application/pdf" }] : undefined
  }).catch(() => ({ ok: false }));
  return { envoye: Boolean(resultat?.ok) };
}

// Enregistre la signature. Renvoie { quote, clientAccess, exemplaire } ou
// { erreur, code }. `quote` est le devis lu par l'appelant (seul son `id`
// sert : la ligne est relue ici) ; l'appelant a vérifié le droit de signer
// (session). Lot B : la signature porte sur la version envoyée figée
// (lib/devis-fige.js) dont l'empreinte est contrôlée, la validité du devis
// est vérifiée, et l'exemplaire signé est conservé (lib/exemplaire-signe.js).
export async function signerDevisEnLigne({ quote: devisAppelant, body = {}, request, origine = "lien" }) {
  const supabase = getSupabaseAdmin();
  const { data: actuelle, error: lectureInitiale } = await supabase.from("quotes").select("*").eq("id", devisAppelant.id).maybeSingle();
  if (lectureInitiale || !actuelle) return { erreur: "Devis introuvable.", code: 404 };
  if (estDejaSigne(mapQuote(actuelle))) return { erreur: "Ce devis est déjà signé.", code: 409 };

  // Version lue : la dernière envoyée (figée à l'envoi, sinon maintenant pour
  // un devis envoyé avant le lot B).
  const controle = controleVersionLue(actuelle, body.empreinte);
  if (!controle.ok) return { erreur: controle.erreur, code: controle.code };
  const version = versionEnvoyee(actuelle) || await figerVersion(supabase, actuelle, { now: actuelle.web_extras?.sentAt || new Date().toISOString() });
  const avecVersion = { ...actuelle, web_extras: { ...(actuelle.web_extras || {}), versionEnvoyee: version } };
  const quote = await avecLignesApp(supabase, mapQuote(ligneVueParLeClient(avecVersion)));

  if (validiteDepassee(quote, finValidite(quote))) return { erreur: MESSAGE_VALIDITE_DEPASSEE, code: 410 };
  const erreur = erreurSignature(quote, body);
  if (erreur) return { erreur, code: 400 };

  const now = new Date().toISOString();
  // Deux signatures simultanées (audit n° 65) : une seule passe, avant toute
  // suite (chantier, tâches, échéances, notification).
  const reservation = await reserverSignature(supabase, actuelle, { maintenant: now });
  if (!reservation.ok) return { erreur: MESSAGE_SIGNATURE_EN_COURS, code: 409 };
  const echec = async (resultat) => {
    await rendreReservation(supabase, actuelle.id, now);
    return resultat;
  };
  const signes = champsSignes(quote, body, { now, preuve: preuveDeRequete(request.headers, now), origine, normalizeEmail, fixText });
  const updated = {
    ...quote,
    ...signes,
    // Acompte : après le délai, sauf démarrage anticipé demandé (CLI-07).
    acompteAPartirDu: acompteApresSignature(jourParis(now), "en-ligne", quote.clientType, { demandeExpresse: Boolean(signes.consentements?.demandeExpresse) }),
    signatureClientAccess: accesProlonge(quote.signatureClientAccess, signes.retractationJusquau),
    versionSignee: { numero: version.numero, empreinte: version.empreinte, envoyeeLe: version.envoyeeLe, signeeLe: now, confirmeeParLeClient: controle.confirmee }
  };

  const db = await readDb();
  // Devis d'une demande du Radar : la signature vaut choix de l'entreprise
  // (comme « Choisir cette entreprise », lib/choix-entreprise.js).
  choixParSignature(db, updated, now);
  updated.projectId = await ensureChantierForQuote(supabase, updated, now);
  generateTasksForSignedQuote(db, updated, now);
  createPaiementEcheancesForQuote(db, updated, now);
  recordEstimationAccuracy(db, updated, now);
  if (updated.projectId) {
    await supabase.from("chantiers").update({ status: "Signe" }).eq("id", updated.projectId);
  }

  db.notifications.unshift({
    id: `notif-quote-signed-${updated.id}-${Date.now()}`,
    userId: updated.userId || "",
    type: "quote.signed",
    title: "Devis signé",
    message: `Votre devis N° : ${updated.quoteNumber} a été signé par ${updated.signerName || updated.client || "votre client"}.`,
    quoteId: updated.id,
    projectId: updated.projectId || "",
    actionUrl: `/devis?id=${updated.id}`,
    actionLabel: "Voir le devis",
    meta: { signerName: updated.signerName || "", quoteNumber: updated.quoteNumber || "" },
    read: false,
    createdAt: now
  });

  addHistory(db, {
    userId: updated.userId || "",
    type: "quote.signed",
    label: `Devis signé : ${updated.quoteNumber}`,
    entityId: updated.id,
    entityType: "quote",
    meta: { signerName: updated.signerName, signerEmail: updated.signerEmail, origine }
  });

  const clientAccess = await ensureClientPortalAccess(db, updated, body, request, now);
  if (clientAccess) {
    updated.clientPortalUserId = clientAccess.userId;
    updated.clientPortalEmail = clientAccess.email;
    updated.clientPortalPhone = clientAccess.phone;
    updated.clientPortalLoginUrl = clientAccess.loginUrl;
    updated.clientPortalAccessSentAt = now;
    // Le mot de passe Koji Client part par e-mail (ensureClientPortalAccess)
    // et n'est enregistré nulle part en clair (lot A1).
    updated.clientPortalAccess = sansMotDePasse(clientAccess);

    db.notifications.unshift({
      id: `notif-client-access-${updated.id}-${Date.now()}`,
      userId: updated.userId || "",
      type: "client.access.sent",
      title: "Accès espace particulier envoyé",
      message: `L'identifiant ${clientAccess.portalIdentifier || ""} a été envoyé au client pour suivre le chantier.`,
      quoteId: updated.id,
      projectId: updated.projectId || "",
      actionUrl: updated.projectId ? `/chantiers?project=${updated.projectId}` : "",
      actionLabel: "Voir le chantier",
      meta: {
        portalIdentifier: clientAccess.portalIdentifier || "",
        email: clientAccess.email || "",
        phone: clientAccess.phone || "",
        loginUrl: clientAccess.loginUrl || "",
        quoteNumber: updated.quoteNumber || ""
      },
      read: false,
      createdAt: now
    });

    addHistory(db, {
      userId: updated.userId || "",
      type: "client.access.sent",
      label: `Acces client envoye: ${updated.quoteNumber}`,
      entityId: updated.id,
      entityType: "quote",
      meta: { clientUserId: clientAccess.userId, email: clientAccess.email, phone: clientAccess.phone }
    });
  }

  // Koji Client (audit 5, n° 67) : « Devis signé », confirmation au
  // particulier ; push et e-mail selon ses réglages (lib/db.js →
  // notifications-particulier-diffusion). Jamais bloquant.
  await notifierParticuliersDuDevis(db, updated, notifDevisSigne(updated), {
    maintenant: now,
    remplace: (n) => ["devis.a_signer", "devis.nouvelle_version", "devis.expiration"].includes(n.type) && n.quoteId === updated.id
  });

  await writeDb(db);

  // Écriture ciblée : les devis faits dans l'app gardent leur metadata
  // (recap, lots, mentions), voir ligneApresSignature. Relue juste avant
  // d'écrire : une signature arrivée entre-temps n'est pas écrasée.
  const { data: relue, error: lectureErreur } = await supabase.from("quotes").select("*").eq("id", updated.id).maybeSingle();
  if (lectureErreur || !relue) return echec({ erreur: `Enregistrement de la signature impossible: ${lectureErreur?.message || "devis introuvable"}`, code: 500 });
  if (estDejaSigne(mapQuote(relue))) return echec({ erreur: "Ce devis est déjà signé.", code: 409 });
  const rowVersion = { ...relue, web_extras: { ...(relue.web_extras || {}), versionEnvoyee: version } };
  const ecriture = ligneApresSignature(rowVersion, updated);
  ecriture.web_extras.versionEnvoyee = version;
  // La signature écrite lève la réservation.
  ecriture.web_extras.signatureEnCours = null;
  // La ligne a bougé depuis l'envoi (« Modifier » sans renvoi) : elle reprend
  // le contenu signé ; le brouillon écarté est gardé à part.
  const lignesActuelles = (await avecLignesApp(supabase, { id: relue.id, items: Array.isArray(relue.items) ? relue.items : [] })).items;
  if (modifieeDepuisEnvoi(rowVersion, { items: lignesActuelles })) {
    const restauree = restaurerContenuSigne(rowVersion, ecriture.web_extras, { now, items: lignesActuelles });
    Object.assign(ecriture, restauree, { metadata: { ...restauree.metadata, client: ecriture.metadata.client } });
  }
  const { data: updatedRow, error } = await supabase.from("quotes").update(ecriture).eq("id", updated.id).select().single();
  if (error) return echec({ erreur: `Enregistrement de la signature impossible: ${error.message}`, code: 500 });

  // Exemplaire signé : fabriqué une fois, conservé avec son empreinte, puis
  // envoyé tel quel au client.
  let signeRow = updatedRow;
  let pdf = null;
  try {
    const fabrique = await pdfDevisServeur(ligneVueParLeClient(updatedRow));
    const conserve = await conserverExemplaire(supabase, { pdf: fabrique, userId: updatedRow.user_id, quoteId: updatedRow.id, numero: version.numero, le: now });
    pdf = conserve.pdf;
    const { data: avecExemplaire } = await supabase.from("quotes")
      .update({ web_extras: { ...(updatedRow.web_extras || {}), exemplaireSigne: conserve.exemplaire } })
      .eq("id", updatedRow.id).select().single();
    if (avecExemplaire) signeRow = avecExemplaire;
  } catch {
    // L'instantané signé (versionSignee + versionEnvoyee) reste la référence.
  }

  const signe = mapQuote(ligneVueParLeClient(signeRow));
  const exemplaire = pdf ? await envoyerExemplaire(pdf, signe) : { envoye: false };
  return { quote: signe, clientAccess, exemplaire };
}

// Ce que le navigateur peut savoir de l'accès Koji Client créé à la signature.
export function publicClientAccess(access) {
  if (!access) return null;
  return {
    sentByEmail: access.sentByEmail === true,
    sentBySms: access.sentBySms === true,
    existingAccount: access.existingAccount === true,
    loginUrl: access.loginUrl || "",
    portalUrl: access.portalUrl || ""
  };
}
