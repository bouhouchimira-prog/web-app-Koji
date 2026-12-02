import { isAdminEmail } from "./auth";
import { droits } from "./droits.js";

// The shared `users` table has: id, email, is_pro, profession,
// is_profile_complete, is_business_info_complete, business_info JSONB, logo_url.
// Web-only profile data (personal info, professions list, account type, name)
// is kept inside business_info under _-prefixed keys so no schema change is
// needed; plain keys stay the business fields shown in the app.

// Formules payantes (lib/plan.js PLAN_LIMITS + anciens libellés) : tout sauf
// « trial » (compte gratuit / Start).
const PAID_PLANS = new Set(["pro", "business", "premium", "active", "subscribed"]);

export function splitBusinessInfo(businessInfo = {}) {
  const business = {};
  const extras = {};
  for (const [key, value] of Object.entries(businessInfo || {})) {
    if (key.startsWith("_")) extras[key] = value;
    else business[key] = value;
  }
  return { business, extras };
}

export function buildWebUser({ id, email, profile = null, accountTypeFallback = "entreprise", subscription = null }) {
  const { business, extras } = splitBusinessInfo(profile?.business_info);
  const personal = extras._personal || {};
  const professions = Array.isArray(extras._professions)
    ? extras._professions
    : profile?.profession
      ? [profile.profession]
      : [];
  const personalName = [personal.firstName, personal.lastName].filter(Boolean).join(" ").trim();
  const resolvedEmail = profile?.email || email || "";
  // Real plan tracking (see lib/stripe.js): a paid plan set by the Stripe
  // webhook always wins; accounts created before Stripe billing existed were
  // flagged _grandfathered (scripts/grandfather-existing-users.js) so they
  // keep unlimited access instead of suddenly hitting trial limits; anyone
  // else (new signups with no subscription yet) is on the trial plan.
  const billingPlan = extras._billingPlan || "";
  // Source unifiee (table subscriptions) : un abonnement actif l'emporte sur
  // le plan legacy stocke dans business_info. Voir lib/subscription-status.js.
  const subscriptionPlan = subscription && (subscription.status === "active" || subscription.status === "trial")
    ? subscription.plan
    : "";
  const plan = subscriptionPlan || billingPlan || (extras._grandfathered ? "pro" : "trial");
  // Droits de la note v3 (lib/droits.js) : formule effective, essai de Pro
  // de 30 jours pour un compte Start.
  const d = droits({ isAdmin: isAdminEmail(resolvedEmail), plan, trialStartedAt: extras._trialStartedAt || null, createdAt: profile?.created_at || "" });
  return {
    id,
    email: resolvedEmail,
    name: extras._name || personalName || resolvedEmail.split("@")[0] || "Utilisateur",
    accountType:
      extras._accountType || (profile && profile.is_pro === false ? "particulier" : accountTypeFallback),
    isActive: true,
    isAdmin: isAdminEmail(resolvedEmail),
    plan,
    // Suivi de l'essai (30 septembre) : ces 3 champs existaient deja cote
    // lib/plan.js (checkTrialSendLimit/checkTrialGenerateLimit/
    // checkTrialEditLimit) et components/Shell.jsx (banniere de compte
    // d'essai), mais n'etaient jamais exposes ici — les garde-fous lisaient
    // donc toujours des valeurs undefined et ne se declenchaient jamais.
    trialQuoteId: extras._trialQuoteId || null,
    trialSaveCount: Number(extras._trialSaveCount || 0),
    trialStartedAt: extras._trialStartedAt || null,
    billingInterval: subscription?.interval || extras._billingInterval || null,
    billingStatus: subscription?.status || extras._billingStatus || null,
    hasBillingAccount: Boolean(extras._stripeCustomerId || subscription?.externalId),
    addonWebsite: Boolean(extras._addonWebsite),
    // Outils de gestion (Calendrier, Factures, Contacts, Fournitures…) : inclus
    // dans les formules payantes Pro et Business depuis le modèle à 3 paliers
    // (24 oct.). Le webhook Stripe n'écrit plus _addonPremium (ancienne option
    // « Koji Premium », gardée pour les comptes qui l'avaient) : sans ce lien
    // avec la formule, un abonné Pro/Business restait verrouillé.
    premiumTools: Boolean(extras._addonPremium) || PAID_PLANS.has(plan) || d.gestion,
    formule: d.formule,
    essaiPro: d.essai,
    profileComplete: Boolean(profile?.is_profile_complete),
    businessInfoComplete: Boolean(profile?.is_business_info_complete),
    personalInfoComplete: Boolean(
      personal.firstName || personal.lastName || personal.phone || personal.address
    ),
    business,
    personal,
    professions,
    logoUrl: profile?.logo_url || "",
    createdAt: profile?.created_at || "",
    updatedAt: profile?.updated_at || ""
  };
}
