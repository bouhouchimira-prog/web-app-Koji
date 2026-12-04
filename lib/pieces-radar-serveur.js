import { randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "./supabase";
import { BUCKET_CHANTIER } from "./cloture-db";
import { cheminPiece, cheminsDesMessages, lirePiece } from "./pieces-radar";

// Pièces jointes des fils du Radar : enregistrement et liens signés
// (règles dans lib/pieces-radar.js).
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
