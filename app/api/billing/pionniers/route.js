import { badRequest, ok } from "../../../../lib/http";
import { readDb } from "../../../../lib/db";
import { resolveEntreprise } from "../../../../lib/entreprise-auth";
import { getSupabaseAdmin } from "../../../../lib/supabase";
import { pionnierPriceIdFor } from "../../../../lib/stripe";
import { departementDe, eligibilitePionnier, estPionnier, metierDe, placesRestantes } from "../../../../lib/pionniers";

// Programme pionniers (propositions d'Imed) : places restantes (un seul
// compteur) et, pour l'entreprise connectée, si elle peut prendre Pro ou
// Business au prix pionnier (quota de 10 par métier et département, 30
// places Business). Le paiement revérifie tout (app/api/billing/checkout).
export async function GET(request) {
  const entreprise = await resolveEntreprise(request);
  if (!entreprise) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const db = await readDb();
  const pionniers = db.pionniers || [];
  const { data: profile } = await getSupabaseAdmin().from("users").select("business_info, profession").eq("id", entreprise.userId).maybeSingle();
  const info = profile?.business_info || {};
  const metier = metierDe(Array.isArray(info._professions) && info._professions.length ? info._professions : [profile?.profession]);
  const departement = departementDe(info.postalCode);
  // Tant que le prix pionnier n'est pas créé dans Stripe, l'offre n'est pas
  // proposée (le bouton reste caché).
  const pour = (formule) => (pionnierPriceIdFor(formule, "month") || pionnierPriceIdFor(formule, "year")
    ? eligibilitePionnier({ pionniers, userId: entreprise.userId, formule, metier, departement })
    : { ok: false, raison: "prix", message: "" });
  const moi = pionniers.find((p) => p.userId === entreprise.userId && p.statut === "actif") || null;
  return ok({
    restantes: placesRestantes(pionniers),
    pionnier: estPionnier(pionniers, entreprise.userId) ? { formule: moi.formule, prixBloqueJusquA: moi.prixBloqueJusquA } : null,
    pro: pour("pro"),
    business: pour("business")
  });
}
