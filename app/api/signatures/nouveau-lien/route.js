import { ok, badRequest } from "../../../../lib/http";
import { getSupabaseAdmin } from "../../../../lib/supabase";
import { mapQuote } from "../../../../lib/quote-mapping";
import { creerAccesSignature, origineDeRequete } from "../../../../lib/acces-signature";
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
    const devis = (lignes || []).map((row) => ({
      ...mapQuote(row),
      nouveauLienEnvoyeLe: row.web_extras?.nouveauLienEnvoyeLe || "",
      // Envoyé depuis l'app avant le lot A1 : pas encore de jeton.
      ancienEnvoiApp: !row.web_extras?.signatureToken && Boolean(row.access_code || row.web_extras?.signatureProvider === "koji-signature"),
      _extras: row.web_extras || {}
    }));
    const origine = origineDeRequete(request);
    for (const q of devisPourNouveauLien(devis, email, maintenant)) {
      await renvoyer(supabase, q, email, maintenant, origine).catch((err) => logger.error("nouveau lien de signature", { quoteId: q.id, error: String(err?.message || err) }));
    }
  } catch (err) {
    // Rien n'est dit à la personne : la réponse ne révèle pas si l'adresse existe.
    logger.error("nouveau lien de signature", { error: String(err?.message || err) });
  }
  return ok({ ok: true, message: MESSAGE_NOUVEAU_LIEN });
}

// Nouveaux accès (même jeton et même identifiant, nouveau mot de passe ;
// jusqu'à la fin de validité, ou de la rétractation pour un devis signé ;
// lien refait avec l'adresse de base actuelle), enregistrés avant l'envoi :
// les accès précédents ne marchent plus. Un devis envoyé depuis l'app avant
// le lot A1 reçoit ici son premier accès du site (lib/acces-signature.js),
// et son ancien mot de passe en clair (access_password) est effacé.
async function renvoyer(supabase, q, email, maintenant, origine) {
  const { access, password, champs } = creerAccesSignature({
    quote: { signatureToken: q.signatureToken, signatureAccessIdentifier: q.signatureAccessIdentifier || q.signatureClientAccess?.identifier || "" },
    email,
    phone: q.signatureClientAccess?.phone || q.clientPhone || "",
    origin: origine,
    now: maintenant,
    expiresAt: finNouvelAcces(q, maintenant),
    // Nouveau jeton aussi (audit 5, n° 63) : les sessions ouvertes avec
    // l'ancien lien (2 h au plus) se ferment tout de suite.
    nouveauJeton: true
  });
  const { error } = await supabase.from("quotes").update({
    web_extras: {
      ...q._extras,
      ...champs,
      signatureClientAccess: { ...access, renvoyeParLeClient: true },
      signatureProvider: q._extras.signatureProvider || "koji-signature",
      nouveauLienEnvoyeLe: maintenant
    },
    ...(q.ancienEnvoiApp ? { access_password: null } : {})
  }).eq("id", q.id);
  if (error) throw new Error(error.message);
  const identifier = access.identifier;
  const lien = access.loginUrl;

  const entreprise = fixText(q.company?.name || "l'entreprise");
  const client = fixText(q.client || "");
  await sendQuoteToClientEmail({
    to: email,
    subject: `Nouveau lien pour votre devis ${q.quoteNumber}`,
    message: [
      `Bonjour${client ? ` ${client}` : ""},`,
      q.signatureStatus === "Signe"
        ? `Vous avez demandé un nouveau lien pour consulter le devis signé ${q.quoteNumber} de ${entreprise}, et vous rétracter si vous le souhaitez, dans le délai.`
        : `Vous avez demandé un nouveau lien pour consulter et signer le devis ${q.quoteNumber} de ${entreprise}.`,
      "Les accès reçus avant ne fonctionnent plus. Si vous n'avez rien demandé, ignorez cet e-mail."
    ].join("\n"),
    quoteNumber: q.quoteNumber,
    signatureUrl: lien,
    identifier,
    password,
    includePdf: false,
    includeSignatureLink: true,
    includeCredentials: true,
    entreprise: q.company?.name ? entreprise : "",
    jusquau: access.expiresAt,
    replyTo: q.company?.email || undefined
  });
}
