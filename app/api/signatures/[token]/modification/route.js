import { badRequest, ok } from "../../../../../lib/http";
import { getSupabaseAdmin } from "../../../../../lib/supabase";
import { mapQuote } from "../../../../../lib/quote-mapping";
import { getVerifiedSignatureToken, signatureAccessExpired } from "../../../../../lib/signature-session";
import { ligneVueParLeClient } from "../../../../../lib/devis-fige.js";
import { enregistrerDemandeModification } from "../../../../../lib/demande-modification-serveur";
import { confirmationDemande } from "../../../../../lib/demande-modification";

// « Demander une modification » depuis la page du lien de signature (audit
// 5, n° 31) : session de signature vérifiée, puis le même enregistrement
// que Koji Client (lib/demande-modification-serveur.js). La demande est
// signée du nom et de l'adresse du client du devis.
// POST { texte } → { ok, message, confirmation }.
export async function POST(request, context) {
  const { token } = await context.params;
  if (!token) return badRequest("Lien de signature invalide.", 404);
  if (!getVerifiedSignatureToken(request, token)) {
    return badRequest("Session de signature expirée. Reconnectez-vous avec vos identifiants.", 401);
  }
  const body = await request.json().catch(() => ({}));
  const supabase = getSupabaseAdmin();
  const { data: row, error } = await supabase
    .from("quotes")
    .select("*")
    .eq("web_extras->>signatureToken", token)
    .maybeSingle();
  if (error) return badRequest("La demande n'est pas partie. Réessayez.", 500);
  if (!row) return badRequest("Lien de signature invalide.", 404);
  const quote = mapQuote(ligneVueParLeClient(row));
  if (signatureAccessExpired(quote)) return badRequest("Ce lien a expiré. Demandez un nouveau lien à votre artisan.", 410);
  const r = await enregistrerDemandeModification({ quote, texte: body.texte, auteurNom: quote.client, auteurEmail: quote.clientEmail, supabase });
  if (r.erreur) return badRequest(r.erreur, r.code);
  return ok({ ok: true, message: r.message, confirmation: confirmationDemande(quote.company?.name) }, 201);
}
