import { getSupabaseAdmin } from "./supabase.js";
import { mapQuote } from "./quote-mapping.js";
import { estASigner } from "./projets-client.js";
import { finValidite } from "./devis-liste.js";
import { jourParis } from "./signature-devis.js";
import { devisAPrevenirExpiration, notifDevisExpiration } from "./notifications-particulier.js";
import { notifierParticuliersDuDevis } from "./notifications-particulier-serveur.js";

// Tâche quotidienne (app/api/cron/relances) : « Votre devis expire
// bientôt » dans Koji Client (CLI-04, famille Devis de Paramètres, audit du
// 1er déc. 2026, n° 45). Trois jours avant la fin de validité d'un devis
// envoyé et encore à signer, une fois par devis. La notification suit le
// chemin habituel (db.notifications, puis téléphone et e-mail selon les
// réglages du particulier).

export const JOURS_AVANT_EXPIRATION = 3;

export async function passerExpirationsDevisServeur(db, { lireDevis, aujourdhui = jourParis(), maxEnvois = 200 } = {}) {
  const fait = { prevenus: [], erreurs: [] };
  const lire = lireDevis || (async () => {
    const { data, error } = await getSupabaseAdmin().from("quotes").select("*").eq("status", "Envoye");
    if (error) throw new Error(error.message);
    return (data || []).map((row) => mapQuote(row));
  });
  const devis = await lire();
  const dejaPrevenus = new Set((db.notifications || []).filter((n) => n?.type === "devis.expiration" && n.quoteId).map((n) => n.quoteId));
  const aPrevenir = devisAPrevenirExpiration(devis, { aujourdhui, jours: JOURS_AVANT_EXPIRATION, finDe: finValidite, aSigner: estASigner, dejaPrevenus });
  for (const { q, fin } of aPrevenir.slice(0, maxEnvois)) {
    const n = await notifierParticuliersDuDevis(db, q, notifDevisExpiration(q, fin));
    if (n) fait.prevenus.push(q.id);
  }
  return fait;
}
