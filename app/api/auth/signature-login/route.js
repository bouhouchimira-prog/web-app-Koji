import { badRequest, ok } from "../../../../lib/http";
import { getSupabaseAdmin } from "../../../../lib/supabase";
import { mapQuote } from "../../../../lib/quote-mapping";
import { hashPassword, verifyHashedPassword } from "../../../../lib/password-hash";
import { checkRateLimit, clearRateLimit, rateLimitMessage, recordFailedAttempt } from "../../../../lib/rate-limit";
import { DEFAULT_TTL_MS, issueSignatureToken, signatureAccessExpired } from "../../../../lib/signature-session";
import { setSessionCookie } from "../../../../lib/session-cookies";
import { ancienAccesAppValide, extrasApresMigrationApp, origineDeRequete } from "../../../../lib/acces-signature";
import { finNouvelAcces } from "../../../../lib/nouveau-lien-signature";

const SCOPE = "signature-login";

// Ancien devis envoyé depuis l'app Koji Pro avant le lot A1 (1er déc. 2026) :
// son identifiant (KOJI-XXXXXX) et son mot de passe étaient dans les
// colonnes access_code / access_password, en clair, et le lien reçu menait
// à une page vide. Accepté une seule fois : le devis passe aussitôt au
// modèle du site (même identifiant, empreinte du mot de passe, jeton), et
// access_password est vidé dans la même écriture. Écriture conditionnelle :
// si deux connexions arrivent ensemble, la seconde relit la ligne migrée.
async function migrerAncienAccesApp(supabase, row, password, request) {
  const now = new Date().toISOString();
  const expiresAt = finNouvelAcces(mapQuote(row), now);
  const web_extras = extrasApresMigrationApp(row, { password, origin: origineDeRequete(request), now, expiresAt });
  const { data, error } = await supabase
    .from("quotes")
    .update({ web_extras, access_password: null })
    .eq("id", row.id)
    .not("access_password", "is", null)
    .select();
  if (error) throw new Error(error.message);
  if (data?.length) return { row: data[0], migre: true };
  // Déjà migré entre-temps : le mot de passe est vérifié sur l'empreinte.
  const { data: relu } = await supabase.from("quotes").select("*").eq("id", row.id).maybeSingle();
  return { row: relu || null, migre: false };
}

// Same as the other public signature routes: the client isn't a Koji session,
// so this looks the quote up across all users via the service_role key.
export async function POST(request) {
  const body = await request.json();
  const identifier = String(body.identifier || "").trim();
  const password = String(body.password || "").trim();

  if (!identifier || !password) return badRequest("Identifiant et mot de passe obligatoires.");

  const limit = await checkRateLimit(SCOPE, identifier);
  if (!limit.allowed) return ok({ error: rateLimitMessage(limit.retryAfterSeconds) }, 429);

  // Echappe les metacaracteres ILIKE (% et _) dans l'identifiant saisi — sans
  // ca, un identifiant contenant ces caracteres fait du filtrage par motif au
  // lieu d'une comparaison exacte (insensible a la casse).
  const escapedIdentifier = identifier.replace(/[\\%_]/g, (char) => `\\${char}`);

  const supabase = getSupabaseAdmin();
  let { data: row, error } = await supabase
    .from("quotes")
    .select("*")
    .ilike("web_extras->>signatureAccessIdentifier", escapedIdentifier)
    .maybeSingle();
  if (error) return badRequest(`Lecture impossible: ${error.message}`, 500);

  let ancienAccesVerifie = false;
  if (!row) {
    const { data: ancien, error: ancienErreur } = await supabase
      .from("quotes")
      .select("*")
      .ilike("access_code", escapedIdentifier)
      .limit(1)
      .maybeSingle();
    if (ancienErreur) return badRequest(`Lecture impossible: ${ancienErreur.message}`, 500);
    if (ancienAccesAppValide(ancien, identifier, password)) {
      try {
        const migration = await migrerAncienAccesApp(supabase, ancien, password, request);
        row = migration.row;
        ancienAccesVerifie = migration.migre;
      } catch (err) {
        return badRequest(`Lecture impossible: ${err.message}`, 500);
      }
    }
  }

  if (!row) {
    await recordFailedAttempt(SCOPE, identifier);
    return badRequest("Identifiant ou mot de passe incorrect.", 401);
  }

  const quote = mapQuote(row);
  const hasHash = Boolean(quote.signatureAccessPasswordHash && quote.signatureAccessPasswordSalt);
  const validHash = hasHash && verifyHashedPassword(password, quote.signatureAccessPasswordSalt, quote.signatureAccessPasswordHash);
  // Legacy plaintext access (predating hashing): accept once, then migrate
  // this quote's row to a hash and drop the plaintext field.
  const validLegacyPlaintext = !hasHash && Boolean(quote.signatureAccessPassword) && quote.signatureAccessPassword === password;
  if (!validHash && !validLegacyPlaintext && !ancienAccesVerifie) {
    await recordFailedAttempt(SCOPE, identifier);
    return badRequest("Identifiant ou mot de passe incorrect.", 401);
  }
  await clearRateLimit(SCOPE, identifier);

  if (validLegacyPlaintext) {
    const { salt, hash } = hashPassword(password);
    await supabase
      .from("quotes")
      .update({
        web_extras: {
          ...row.web_extras,
          signatureAccessPassword: "",
          signatureAccessPasswordHash: hash,
          signatureAccessPasswordSalt: salt
        }
      })
      .eq("id", row.id);
  }

  // Fin d'accès = fin de validité du devis ; un devis signé reste ouvert
  // jusqu'à la fin du délai de rétractation (lot B, lib/signature-session.js).
  if (signatureAccessExpired(quote)) {
    return badRequest("Ce lien a expiré. Demandez un nouveau lien à votre artisan.", 410);
  }

  // Session de 2 h au plus (audit n° 63), jamais au-delà de l'accès.
  const expiresAt = Date.parse(quote.signatureClientAccess?.expiresAt || "");
  const reste = Number.isFinite(expiresAt) ? expiresAt - Date.now() : DEFAULT_TTL_MS;
  const ttlMs = reste > 0 ? Math.min(DEFAULT_TTL_MS, reste) : DEFAULT_TTL_MS;
  const sessionToken = issueSignatureToken(quote.signatureToken, ttlMs);
  if (!sessionToken) return badRequest("Session de signature indisponible.", 500);

  const response = ok({ signatureToken: quote.signatureToken, quoteNumber: quote.quoteNumber });
  setSessionCookie(response, "signature", sessionToken);
  return response;
}
