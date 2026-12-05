// Pièces jointes des fils du Radar (maquette CLI-03 / PRO-12, audit du
// 1er déc., messagerie ligne 20) : une photo ou un PDF par message, envoyé
// en data URL (comme les photos de la fiche, sous la limite de 4,5 Mo de
// Vercel), rangé dans le même stockage privé que les photos de chantier
// (bucket quote_attachments) et lu par un lien signé d'une heure, des deux
// côtés du fil. Règles pures, testées dans tests/unit/lot-g2-messagerie.test.js ;
// l'enregistrement et les liens : lib/pieces-radar-serveur.js.

export const TYPES_PIECE = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
export const PIECE_MAX_OCTETS = 4 * 1024 * 1024;

const nomPropre = (nom = "", ext = "") => {
  const n = String(nom || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return n || (ext === "pdf" ? "document.pdf" : `photo.${ext || "jpg"}`);
};

/**
 * Lit { nom, dataUrl } : { type, ext, nom, octets } ou { erreur }.
 * `octets` est un Buffer (côté serveur).
 */
export function lirePiece(piece = null) {
  if (!piece || typeof piece !== "object") return { erreur: "Pièce jointe illisible." };
  const m = /^data:([\w/+.-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(piece.dataUrl || ""));
  if (!m) return { erreur: "Pièce jointe illisible." };
  const type = m[1].toLowerCase();
  const ext = TYPES_PIECE[type];
  if (!ext) return { erreur: "Joignez une photo (JPEG, PNG, WebP) ou un PDF." };
  const octets = Buffer.from(m[2].replace(/\s+/g, ""), "base64");
  if (!octets.length) return { erreur: "Pièce jointe vide." };
  if (octets.length > PIECE_MAX_OCTETS) return { erreur: "Pièce jointe trop lourde (4 Mo au plus)." };
  return { type, ext, nom: nomPropre(piece.nom, ext), octets };
}

/** Chemin dans le stockage : radar/<demande>/<entreprise>/<id>.<ext>. */
export function cheminPiece(offerId, entrepriseUserId, id, ext) {
  const propre = (s) => String(s || "").replace(/[^\w-]/g, "");
  return `radar-pieces/${propre(offerId)}/${propre(entrepriseUserId)}/${propre(id)}.${ext}`;
}

// Fils « devis » et « KojiPage » (même règles, même stockage privé) :
// quotes/<devis>/<message>/<id>.<ext>, comme la page de signature et l'app
// Koji Pro (table quote_message_attachments) ; kojipage-pieces/<demande>/….
const propreId = (s) => String(s || "").replace(/[^\w-]/g, "");

/** Chemin d'une pièce du fil d'un devis. */
export function cheminPieceDevis(quoteId, messageId, id, ext) {
  return `quotes/${propreId(quoteId)}/${propreId(messageId)}/${propreId(id)}.${ext}`;
}

/** Chemin d'une pièce du fil d'une demande KojiPage. */
export function cheminPieceKojiPage(leadId, id, ext) {
  return `kojipage-pieces/${propreId(leadId)}/${propreId(id)}.${ext}`;
}

/** Pièces d'un message de devis (lignes quote_message_attachments signées). */
export function piecesDevis(attachments = []) {
  return (Array.isArray(attachments) ? attachments : []).map((a) => ({
    nom: String(a.original_name || "pièce jointe"),
    type: String(a.mime_type || ""),
    url: String(a.signedUrl || "")
  }));
}

/** Texte du message quand seule la pièce est envoyée. */
export const texteDePiece = (nom = "") => `Pièce jointe : ${nom || "document"}`;

/** Ce que voit chaque partie : { nom, type, url } (url vide si le lien a échoué). */
export function piecesPubliques(pieces = [], liens = new Map()) {
  return (Array.isArray(pieces) ? pieces : []).map((p) => ({
    nom: String(p.nom || "pièce jointe"),
    type: String(p.type || ""),
    url: String(liens.get(p.path) || "")
  }));
}

/** Tous les chemins à signer d'une liste de messages. */
export function cheminsDesMessages(messages = []) {
  return [...new Set((messages || []).flatMap((m) => (Array.isArray(m.pieces) ? m.pieces : []).map((p) => p.path)).filter(Boolean))];
}
