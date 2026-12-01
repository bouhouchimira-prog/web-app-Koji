import { mapQuote } from "./quote-mapping.js";
import { figerVersion, ligneVueParLeClient, versionEnvoyee } from "./devis-fige.js";
import { estSigne } from "./projets-client.js";
import { getSupabaseAdmin } from "./supabase.js";
import { lireExemplaire } from "./exemplaire-signe.js";
import { pdfDevisServeur } from "./devis-pdf-serveur.js";

// Version envoyée figée, côté serveur (lot B, lib/devis-fige.js).

/**
 * Devis envoyé avant le lot B, sans instantané : il est figé maintenant, tel
 * qu'il est en base (au mieux la version envoyée), et enregistré
 * (web_extras seulement). Renvoie la ligne avec l'instantané.
 */
export async function assurerVersionFigee(supabase, row) {
  if (!row || versionEnvoyee(row)) return row;
  const q = mapQuote(row);
  if (q.status !== "Envoye" || estSigne(q) || !q.sentAt) return row;
  const version = await figerVersion(supabase, row, { now: q.sentAt });
  const web_extras = { ...(row.web_extras || {}), versionEnvoyee: version };
  await supabase.from("quotes").update({ web_extras }).eq("id", row.id);
  return { ...row, web_extras };
}

/**
 * PDF du devis pour le client : l'exemplaire signé conservé (empreinte
 * vérifiée) une fois signé, sinon la dernière version envoyée.
 */
export async function pdfDevisPourLeClient(row) {
  const stocke = await lireExemplaire(getSupabaseAdmin(), row).catch(() => null);
  if (stocke) return stocke;
  return pdfDevisServeur(ligneVueParLeClient(row));
}
