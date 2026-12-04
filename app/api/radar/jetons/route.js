import { badRequest, ok } from "../../../../lib/http";
import { readDb } from "../../../../lib/db";
import { getAuth } from "../../../../lib/server-auth";
import { resolveEntreprise } from "../../../../lib/entreprise-auth";
import { avecTva, getStripe } from "../../../../lib/stripe";
import { getSupabaseAdmin } from "../../../../lib/supabase";
import { contexteRadar, jetonsPourPage } from "../../../../lib/radar-server";
import { achatJetons, ht } from "../../../../lib/jetons-tarifs";

// Jetons du Radar (maquette PRO-04, décision du 14 novembre ; prix de la
// note d'ABL v3 du 2 décembre, lib/jetons-tarifs.js) : GET le solde et ce
// que l'offre permet d'acheter ; POST { pack: 10 | 30 | 100 } (Pro et
// Business) ou { quantite: 1 à 99 } à l'unité (7 € TTC) ouvre un paiement
// Stripe (argent réel, prix TTC, TVA 20 % comprise). Les jetons sont
// crédités par le webhook Stripe une fois le paiement fait, avec le prix
// payé par jeton, HT et TTC.
export async function GET(request) {
  const entreprise = await resolveEntreprise(request);
  if (!entreprise) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const db = await readDb();
  const ctx = await contexteRadar(db, entreprise);
  return ok({ jetons: jetonsPourPage(ctx) });
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const auth = getAuth(request, body);
  const entreprise = await resolveEntreprise(request, body);
  if (!auth || !entreprise) return badRequest("Session expirée. Reconnectez-vous.", 401);

  const db = await readDb();
  const ctx = await contexteRadar(db, entreprise);
  const achat = achatJetons({ palier: ctx.palier, pack: body.pack, quantite: body.quantite });
  if (achat.erreur) return badRequest(achat.erreur);
  const prixJetonTtc = Math.round((achat.prixTtc / achat.quantite) * 100) / 100;
  const prixJetonHt = ht(prixJetonTtc);
  const virgule = (n) => String(n).replace(".", ",");

  let stripe;
  try {
    stripe = getStripe();
  } catch (error) {
    return badRequest(error.message, 500);
  }
  const admin = getSupabaseAdmin();
  const { data: profile } = await admin.from("users").select("email, business_info").eq("id", entreprise.userId).maybeSingle();
  const info = profile?.business_info || {};
  let customerId = info._stripeCustomerId || "";
  try {
    if (!customerId) {
      const customer = await stripe.customers.create({ email: profile?.email || "", metadata: { kojiUserId: entreprise.userId } });
      customerId = customer.id;
      await admin.from("users").update({ business_info: { ...info, _stripeCustomerId: customerId } }).eq("id", entreprise.userId);
    }
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin;
    const demande = String(body.retour || "/marketplace");
    const retour = demande.startsWith("/") && !demande.startsWith("//") ? demande : "/marketplace";
    const metadata = {
      kojiUserId: entreprise.userId,
      radarJetons: String(achat.quantite),
      prixJetonHt: String(prixJetonHt),
      prixJetonTtc: String(prixJetonTtc),
      pack: achat.pack ? String(achat.quantite) : "",
      palier: ctx.palier
    };
    const ligne = achat.pack
      ? {
          quantity: 1,
          price_data: {
            currency: "eur",
            unit_amount: Math.round(achat.prixTtc * 100),
            product_data: { name: `Pack de ${achat.quantite} jetons Radar des chantiers`, description: `${achat.prixTtc} € TTC (${virgule(ht(achat.prixTtc))} € HT, TVA 20 %) · ${virgule(prixJetonTtc)} € TTC le jeton · sans date limite` }
          }
        }
      : {
          quantity: achat.quantite,
          price_data: {
            currency: "eur",
            unit_amount: Math.round(prixJetonTtc * 100),
            product_data: { name: "Jeton Radar des chantiers", description: `${virgule(prixJetonTtc)} € TTC le jeton (${virgule(prixJetonHt)} € HT, TVA 20 %) · sans date limite` }
          }
        };
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer: customerId,
      line_items: [avecTva(ligne)],
      success_url: `${appUrl}${retour}${retour.includes("?") ? "&" : "?"}jetons=ok`,
      cancel_url: `${appUrl}${retour}`,
      payment_intent_data: { metadata },
      metadata
    });
    return ok({ url: session.url });
  } catch (error) {
    return badRequest(`Impossible de démarrer le paiement : ${error.message}`, 500);
  }
}
