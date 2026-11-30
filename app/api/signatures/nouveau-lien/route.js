import { ok, badRequest } from "../../../../lib/http";
import { getSupabaseAdmin } from "../../../../lib/supabase";
import { mapQuote } from "../../../../lib/quote-mapping";
import { hashPassword } from "../../../../lib/password-hash";
import { makeTemporaryPassword } from "../../../../lib/secure-random";
import { sendQuoteToClientEmail } from "../../../../lib/mailer";
import { fixText } from "../../../../lib/text";
import { logger } from "../../../../lib/logger";
import { checkRateLimit, rateLimitMessage, recordFailedAttempt } from "../../../../lib/rate-limit";
import { devisPourNouveauLien, emailNormalise, finNouvelAcces, MESSAGE_NOUVEAU_LIEN } from "../../../../lib/nouveau-lien-signature";

// « Recevoir un nouveau lien » (maquette CLI-07). Sans session : la personne
// n'a qu'un lien qui ne marche plus. Les nouveaux accès partent seulement à
// l'e-mail inscrit sur un devis encore à signer (lib/nouveau-lien-signature.js),
// et la réponse est la même qu'un devis existe ou non. Chaque demande compte
// dans la limite par adresse IP (8 par quart d'heure).
const SCOPE = "signature-nouveau-lien";

export async function POST(request) {
  const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "inconnue";
  const limite = await checkRateLimit(SCOPE, ip);
  if (!limite.allowed) return badRequest(rateLimitMessage(limite.retryAfterSeconds), 429);
  await recordFailedAttempt(SCOPE, ip);

  const body = await request.json().catch(() => ({}));
  const email = emailNormalise(body.email);
  if (!email) return badRequest("Indiquez l'adresse e-mail donnée à l'entreprise.");

  try {
    const supabase = getSupabaseAdmin();
    const motif = email.replace(/[\\%_]/g, (c) => `\\${c}`);
    const { data: lignes, error } = await supabase
      .from("quotes")
      .select("*")
      .ilike("metadata->client->>email", motif)
      .limit(50);
    if (error) throw new Error(error.message);

    const maintenant = new Date().toISOString();
    const devis = (lignes || []).map((row) => ({ ...mapQuote(row), nouveauLienEnvoyeLe: row.web_extras?.nouveauLienEnvoyeLe || "", _extras: row.web_extras || {} }));
    for (const q of devisPourNouveauLien(devis, email, maintenant)) {
      await renvoyer(supabase, q, email, maintenant).catch((err) => logger.error("nouveau lien de signature", { quoteId: q.id, error: String(err?.message || err) }));
    }
  } catch (err) {
    // Rien n'est dit à la personne : la réponse ne révèle pas si l'adresse existe.
    logger.error("nouveau lien de signature", { error: String(err?.message || err) });
  }
  return ok({ ok: true, message: MESSAGE_NOUVEAU_LIEN });
}

// Nouveaux accès (même lien et même identifiant, nouveau mot de passe),
// enregistrés avant l'envoi : les accès précédents ne marchent plus.
async function renvoyer(supabase, q, email, maintenant) {
  const ancien = q.signatureClientAccess || {};
  const identifier = q.signatureAccessIdentifier || ancien.identifier;
  const lien = ancien.loginUrl || q.signatureUrl;
  if (!identifier || !lien) return;

  const password = makeTemporaryPassword();
  const { salt, hash } = hashPassword(password);
  const acces = {
    ...ancien,
    identifier,
    email,
    loginUrl: lien,
    expiresAt: finNouvelAcces(q, maintenant),
    createdAt: maintenant,
    status: "active",
    renvoyeParLeClient: true
  };
  const { error } = await supabase.from("quotes").update({
    web_extras: {
      ...q._extras,
      signatureClientAccess: acces,
      signatureAccessPassword: "",
      signatureAccessPasswordHash: hash,
      signatureAccessPasswordSalt: salt,
      nouveauLienEnvoyeLe: maintenant
    }
  }).eq("id", q.id);
  if (error) throw new Error(error.message);

  const entreprise = fixText(q.company?.name || "l'entreprise");
  const client = fixText(q.client || "");
  await sendQuoteToClientEmail({
    to: email,
    subject: `Nouveau lien pour votre devis ${q.quoteNumber}`,
    message: [
      `Bonjour${client ? ` ${client}` : ""},`,
      `Vous avez demandé un nouveau lien pour consulter et signer le devis ${q.quoteNumber} de ${entreprise}.`,
      "Les accès reçus avant ne fonctionnent plus. Si vous n'avez rien demandé, ignorez cet e-mail."
    ].join("\n"),
    quoteNumber: q.quoteNumber,
    signatureUrl: lien,
    identifier,
    password,
    includePdf: false,
    includeSignatureLink: true,
    includeCredentials: true,
    replyTo: q.company?.email || undefined
  });
}
