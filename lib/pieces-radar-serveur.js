import { randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "./supabase";
import { BUCKET_CHANTIER } from "./cloture-db";
import { cheminPiece, cheminPieceDevis, cheminPieceKojiPage, cheminsDesMessages, lirePiece } from "./pieces-radar";

// Pièces jointes des fils du Radar, des devis et des demandes KojiPage :
// enregistrement dans le stockage privé et liens signés d'une heure (règles
// dans lib/pieces-radar.js). L'appelant a déjà vérifié que l'auteur
// appartient au fil.
const DUREE_LIEN = 3600;

/** Enregistre la pièce ; { piece: { nom, type, path } } ou { erreur }. */
export async function enregistrerPiece(piece, { offerId, entrepriseUserId }) {
  const lu = lirePiece(piece);
  if (lu.erreur) return { erreur: lu.erreur };
  const path = cheminPiece(offerId, entrepriseUserId, randomUUID(), lu.ext);
  const { error } = await getSupabaseAdmin().storage.from(BUCKET_CHANTIER).upload(path, lu.octets, { contentType: lu.type, upsert: false });
  if (error) return { erreur: "La pièce jointe n'a pas pu être enregistrée." };
  return { piece: { nom: lu.nom, type: lu.type, path } };
}

/** Liens signés des pièces de ces messages : Map chemin → url. */
export async function liensDesPieces(messages = []) {
  const chemins = cheminsDesMessages(messages);
  if (!chemins.length) return new Map();
  try {
    const { data } = await getSupabaseAdmin().storage.from(BUCKET_CHANTIER).createSignedUrls(chemins, DUREE_LIEN);
    return new Map((data || []).filter((x) => x?.signedUrl).map((x) => [x.path, x.signedUrl]));
  } catch {
    return new Map();
  }
}

/**
 * Pièce du fil d'un devis, une fois le message enregistré : le fichier dans
 * le stockage privé, puis sa ligne quote_message_attachments (même forme
 * que la page de signature et l'app Koji Pro). `lu` vient de lirePiece.
 * { piece: { nom, type, url } } ou { erreur }.
 */
export async function joindreAuMessageDevis(lu, { quoteId, messageId }) {
  const admin = getSupabaseAdmin();
  const path = cheminPieceDevis(quoteId, messageId, randomUUID(), lu.ext);
  const { error } = await admin.storage.from(BUCKET_CHANTIER).upload(path, lu.octets, { contentType: lu.type, upsert: false });
  if (error) return { erreur: "La pièce jointe n'a pas pu être enregistrée." };
  const { error: e2 } = await admin.from("quote_message_attachments").insert({
    message_id: messageId,
    bucket_id: BUCKET_CHANTIER,
    file_path: path,
    mime_type: lu.type,
    file_size: lu.octets.length,
    original_name: lu.nom
  });
  if (e2) {
    await admin.storage.from(BUCKET_CHANTIER).remove([path]).catch(() => null);
    return { erreur: "La pièce jointe n'a pas pu être enregistrée." };
  }
  const { data } = await admin.storage.from(BUCKET_CHANTIER).createSignedUrl(path, DUREE_LIEN).catch(() => ({ data: null }));
  return { piece: { nom: lu.nom, type: lu.type, url: data?.signedUrl || "" } };
}

/** Pièce du fil d'une demande KojiPage ; { piece: { nom, type, path } } ou { erreur }. */
export async function enregistrerPieceKojiPage(piece, { leadId }) {
  const lu = lirePiece(piece);
  if (lu.erreur) return { erreur: lu.erreur };
  const path = cheminPieceKojiPage(leadId, randomUUID(), lu.ext);
  const { error } = await getSupabaseAdmin().storage.from(BUCKET_CHANTIER).upload(path, lu.octets, { contentType: lu.type, upsert: false });
  if (error) return { erreur: "La pièce jointe n'a pas pu être enregistrée." };
  return { piece: { nom: lu.nom, type: lu.type, path } };
}

/** Signe les pièces de lignes quote_messages lues avec quote_message_attachments(*). */
export async function signerPiecesDevis(lignes = []) {
  const chemins = [...new Set(lignes.flatMap((m) => (m.quote_message_attachments || []).map((a) => a.file_path)).filter(Boolean))];
  if (!chemins.length) return;
  let liens = new Map();
  try {
    const { data } = await getSupabaseAdmin().storage.from(BUCKET_CHANTIER).createSignedUrls(chemins, DUREE_LIEN);
    liens = new Map((data || []).filter((x) => x?.signedUrl).map((x) => [x.path, x.signedUrl]));
  } catch {
    // Sans lien, le nom de la pièce reste affiché.
  }
  for (const m of lignes) for (const a of m.quote_message_attachments || []) a.signedUrl = liens.get(a.file_path) || a.signedUrl || "";
}
