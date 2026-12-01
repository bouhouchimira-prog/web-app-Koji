import { badRequest, ok } from "../../../../../lib/http";
import { addHistory, makeToken, readDb, writeDb } from "../../../../../lib/db";
import { getSupabaseAdmin } from "../../../../../lib/supabase";
import { mapQuote } from "../../../../../lib/quote-mapping";
import { fixObjectText, fixText } from "../../../../../lib/text";
import { codeLot, detailLigne, finDecalee, numeroCourt, recapAvenant, totalLigne } from "../../../../../lib/avenant-koji";
import { avenantExpire, champsAvenantSigne, refusSignatureAvenant, reglesAvenant } from "../../../../../lib/avenant-signature";
import { avecProfil } from "../../../../../lib/document-profil.js";
import { avenantDocumentFilename, buildAvenantPdf } from "../../../../../lib/document-generator";
import { conserverExemplaire } from "../../../../../lib/exemplaire-signe.js";
import { sendClientMessageEmail } from "../../../../../lib/mailer";

// Signature en ligne d'un avenant par le client (maquette PRO-05), comme le
// devis : lien unique envoyé par l'entreprise. GET : ce que le client lit
// (lignes et leur justification, nouveau total du marché, impact planning).
// POST : signature tracée, case non cochée à l'avance, preuve (horodatage,
// adresse de connexion, appareil), contenu figé à l'envoi (empreinte),
// exemplaire conservé et envoyé par e-mail. Le lien expire 30 jours après
// l'envoi (lib/avenant-signature.js, lot B). L'entreprise est prévenue.
async function charger(token) {
  const db = await readDb();
  const avenant = (db.avenants || []).find((a) => a.signatureToken && a.signatureToken === token);
  if (!avenant) return { db, avenant: null, quote: null };
  const { data: row } = await getSupabaseAdmin().from("quotes").select("*").eq("id", avenant.quoteId).maybeSingle();
  return { db, avenant, quote: row ? fixObjectText(mapQuote(row)) : null };
}

function vue(avenant, quote, db) {
  const lots = [...new Set((quote?.items || []).map((i) => i.room).filter(Boolean))];
  const autresSignes = (db.avenants || []).filter((a) => a.quoteId === avenant.quoteId && a.status === "Signe" && a.id !== avenant.id);
  const recap = recapAvenant({ devisHt: Number(quote?.totalHt) || 0, lignes: avenant.lignes || [], tauxTva: Number(avenant.vatRate ?? quote?.vatRate ?? 20), avenantsSignesHt: autresSignes.reduce((s, a) => s + Number(a.totalHtDelta || 0), 0) });
  const fin = String(quote?.endDate || quote?.finPrevue || "").slice(0, 10);
  return {
    numero: numeroCourt(avenant.numero),
    quoteNumber: avenant.quoteNumber,
    client: avenant.client,
    entreprise: fixText(quote?.company?.name || ""),
    chantier: fixText(quote?.project || avenant.chantierAddress || ""),
    message: avenant.message || "",
    status: avenant.status,
    signedAt: avenant.signedAt || "",
    signerName: avenant.signerName || "",
    signatureProvider: avenant.signatureProvider || "",
    impactJours: Number(avenant.impactJours) || 0,
    finPrevue: fin && avenant.impactJours ? finDecalee(fin, avenant.impactJours) : "",
    finAvant: fin,
    vatRate: Number(avenant.vatRate ?? 20),
    lignes: (avenant.lignes || []).map((l) => ({ type: l.type, label: l.label, lot: codeLot(l.room, lots), detail: detailLigne(l, lots), total: totalLigne(l) })),
    autresAvenants: autresSignes.length,
    // Lot B : empreinte du contenu envoyé (renvoyée à la signature), fin du
    // lien, règles de l'écran de signature, exemplaire envoyé ou non.
    empreinte: avenant.empreinteEnvoyee || "",
    expireLe: avenant.signatureExpiresAt || "",
    regles: avenant.status === "Signe" ? null : reglesAvenant({ numero: numeroCourt(avenant.numero) }),
    exemplaireEnvoye: avenant.exemplaireEnvoye === true,
    ...recap
  };
}

export async function GET(_request, context) {
  const { token } = await context.params;
  const { db, avenant, quote } = await charger(token);
  if (!avenant || avenant.status === "Archive" || avenant.status === "Brouillon") return badRequest("Lien d'avenant invalide.", 404);
  if (avenantExpire(avenant)) return badRequest("Ce lien a expiré. Demandez à l'entreprise de vous renvoyer l'avenant.", 410);
  return ok({ avenant: vue(avenant, quote, db) });
}

export async function POST(request, context) {
  const { token } = await context.params;
  const body = await request.json().catch(() => ({}));
  const { db, avenant, quote } = await charger(token);
  if (avenant?.status === "Signe") return ok({ avenant: vue(avenant, quote, db) });
  const refus = refusSignatureAvenant(avenant, body);
  if (refus) return badRequest(refus.erreur, refus.code);

  const now = new Date().toISOString();
  Object.assign(avenant, champsAvenantSigne(avenant, body, { now, headers: request.headers, fixText }));
  const nom = avenant.signerName;

  // Exemplaire signé : fabriqué une fois, conservé avec son empreinte, envoyé.
  let pdf = null;
  try {
    await avecProfil(db, avenant.userId);
    const conserve = await conserverExemplaire(getSupabaseAdmin(), {
      pdf: buildAvenantPdf({ avenant: fixObjectText(avenant), quote, db }),
      userId: avenant.userId,
      quoteId: `${avenant.quoteId}-avenant-${avenant.id}`,
      numero: String(avenant.numero || "1"),
      le: now
    });
    pdf = conserve.pdf;
    avenant.exemplaireSigne = conserve.exemplaire;
  } catch {
    // L'empreinte du contenu signé (empreinteSignee) reste la référence.
  }
  const adresse = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(avenant.signerEmail || "") ? avenant.signerEmail : avenant.clientEmail;
  if (pdf && adresse) {
    const r = await sendClientMessageEmail({
      to: adresse,
      subject: `Votre avenant signé ${numeroCourt(avenant.numero)} · devis ${avenant.quoteNumber}`,
      message: [`Bonjour ${nom},`, "", `Voici votre exemplaire de l'avenant ${numeroCourt(avenant.numero)} au devis ${avenant.quoteNumber}, signé en ligne.`, "", fixText(quote?.company?.name || "")].join("\n").trim(),
      replyTo: quote?.company?.email || undefined,
      attachments: [{ filename: avenantDocumentFilename(avenant), content: pdf, contentType: "application/pdf" }]
    }).catch(() => ({ ok: false }));
    avenant.exemplaireEnvoye = Boolean(r?.ok);
  }

  db.notifications.unshift({
    id: makeToken("notif"),
    userId: avenant.userId,
    type: "avenant.signe",
    title: `Avenant ${numeroCourt(avenant.numero)} signé par ${nom}`,
    message: `Devis ${avenant.quoteNumber} · nouveau total du marché à jour${avenant.impactJours ? ` · planning ${avenant.impactJours > 0 ? "+" : ""}${avenant.impactJours} jour${Math.abs(avenant.impactJours) > 1 ? "s" : ""} à reporter` : ""}.`,
    actionUrl: `/avenant?id=${avenant.id}`,
    actionLabel: "Voir l'avenant",
    read: false,
    createdAt: now
  });
  addHistory(db, { userId: avenant.userId, type: "avenant.signe", label: `Avenant signé en ligne : ${avenant.numero} (devis ${avenant.quoteNumber})`, entityId: avenant.id, entityType: "avenant", meta: { ip: avenant.preuveSignature?.ip || "", empreinte: avenant.empreinteSignee } });
  await writeDb(db);
  return ok({ avenant: vue(avenant, quote, db) });
}
