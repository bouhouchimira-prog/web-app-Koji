import { sha256 } from "./devis-fige.js";

// Exemplaire signé conservé (audit du 1er déc. 2026, 5-signature n° 53 ;
// lot B). À la signature, le PDF du devis signé est fabriqué UNE fois, son
// empreinte SHA-256 calculée, et le fichier rangé dans le bucket privé
// quote_attachments (devis-signes/<entreprise>/<devis>/…). Ensuite, le
// client (lien, Koji Client, e-mail) et l'entreprise reçoivent ce fichier-là,
// jamais un PDF refabriqué depuis une ligne encore modifiable. Si le
// stockage échoue, l'empreinte reste enregistrée et l'instantané signé
// (web_extras.versionSignee, lib/devis-fige.js) permet de refaire le
// document à l'identique.

export const BUCKET_EXEMPLAIRES = "quote_attachments";

export function cheminExemplaire({ userId = "", quoteId = "", numero = "001", le = new Date().toISOString() } = {}) {
  const sur = (v) => String(v || "").replace(/[^A-Za-z0-9_-]/g, "") || "x";
  return `devis-signes/${sur(userId)}/${sur(quoteId)}/v${sur(numero)}-${le.replace(/[^0-9]/g, "").slice(0, 14)}.pdf`;
}

/**
 * Range l'exemplaire et renvoie { exemplaire, pdf } : `exemplaire` va dans
 * web_extras.exemplaireSigne ({ chemin, empreinte, octets, le, numero }, sans
 * `chemin` si le stockage a échoué), `pdf` est le Buffer, le même que celui
 * qui part par e-mail.
 */
export async function conserverExemplaire(supabase, { pdf, userId, quoteId, numero, le = new Date().toISOString() }) {
  const octets = Buffer.from(pdf);
  const exemplaire = { empreinte: sha256(octets), octets: octets.length, le, numero: String(numero || "001") };
  const chemin = cheminExemplaire({ userId, quoteId, numero, le });
  try {
    const { error } = await supabase.storage.from(BUCKET_EXEMPLAIRES).upload(chemin, octets, { contentType: "application/pdf", upsert: false });
    if (error) throw new Error(error.message);
    exemplaire.chemin = chemin;
  } catch (err) {
    exemplaire.erreurStockage = String(err?.message || err).slice(0, 200);
  }
  return { exemplaire, pdf: octets };
}

export const exemplaireDe = (row = {}) => {
  const e = row?.web_extras?.exemplaireSigne;
  return e && typeof e === "object" && e.empreinte ? e : null;
};

/**
 * Le PDF conservé, après contrôle de son empreinte ; null s'il n'y en a pas
 * ou s'il ne correspond plus (le fichier n'est alors jamais servi).
 */
export async function lireExemplaire(supabase, row = {}) {
  const e = exemplaireDe(row);
  if (!e?.chemin) return null;
  try {
    const { data, error } = await supabase.storage.from(BUCKET_EXEMPLAIRES).download(e.chemin);
    if (error || !data) return null;
    const octets = Buffer.from(await data.arrayBuffer());
    return sha256(octets) === e.empreinte ? octets : null;
  } catch {
    return null;
  }
}
