import { NextResponse } from "next/server";
import { getStripe, planAndIntervalFromPriceId } from "../../../../lib/stripe";
import { getSupabaseAdmin } from "../../../../lib/supabase";
import { readDb, writeDb } from "../../../../lib/db";
import { estPionnier, jetonsActivation, nouveauPionnier } from "../../../../lib/pionniers";

// Called by Stripe, never by the browser — no session cookie to check here.
// Authenticity comes entirely from the signature verified below, so this
// route must read the raw request body (no request.json() before this).
async function updateUserBilling(userId, patch) {
  const supabase = getSupabaseAdmin();
  const { data: profile, error } = await supabase
    .from("users")
    .select("business_info")
    .eq("id", userId)
    .maybeSingle();
  if (error || !profile) return;
  const businessInfo = { ...(profile.business_info || {}), ...patch };
  await supabase.from("users").update({ business_info: businessInfo }).eq("id", userId);
}

// Unifie l'abonnement dans la table `subscriptions` (Option B, voir
// docs/BILLING_DECISION.md). Ecriture additive : l'ancien stockage dans
// business_info (_billingPlan, etc.) reste inchange pour compatibilite.
async function upsertSubscription(userId, { plan, status, interval, externalId, currentPeriodEnd }) {
  if (!userId) return;
  const supabase = getSupabaseAdmin();
  const row = {
    user_id: userId,
    plan: plan || "pro",
    status: status || "active",
    source: "stripe",
    interval: interval || null,
    external_id: externalId || null,
    current_period_end: currentPeriodEnd ? new Date(currentPeriodEnd * 1000).toISOString() : null,
    updated_at: new Date().toISOString()
  };
  await supabase.from("subscriptions").upsert(row, { onConflict: "user_id,source" });
}

async function enregistrerActivation(session) {
  const userId = session.metadata.kojiUserId;
  const formule = session.metadata.plan || "pro";
  const interval = session.metadata.interval || "month";
  const maintenant = new Date().toISOString();
  const db = await readDb();
  let change = false;
  const pionnier = session.metadata.pionnier === "1" && (formule === "pro" || formule === "business");
  if (pionnier && !estPionnier(db.pionniers || [], userId)) {
    db.pionniers = db.pionniers || [];
    db.pionniers.push(nouveauPionnier({ userId, formule, interval, metier: session.metadata.metier || "", departement: session.metadata.departement || "", maintenant }));
    change = true;
  }
  const offert = jetonsActivation({ achats: db.jetonsAchats || [], userId, formule, interval, pionnier, maintenant });
  if (offert) {
    db.jetonsAchats = db.jetonsAchats || [];
    db.jetonsAchats.push(offert);
    db.notifications = db.notifications || [];
    db.notifications.unshift({
      id: `notif-${offert.id}`,
      userId,
      type: "radar.jetons",
      title: `${offert.quantite} jetons offerts${pionnier ? " · bienvenue chez les pionniers" : ""}`,
      message: `À utiliser sur le Radar des chantiers avant le ${new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long" }).format(new Date(offert.expireLe))}.`,
      actionUrl: "/marketplace",
      actionLabel: "Voir le Radar",
      read: false,
      createdAt: maintenant
    });
    change = true;
  }
  if (change) await writeDb(db);
}

export async function POST(request) {
  const signature = request.headers.get("stripe-signature") || "";
  const rawBody = await request.text();

  let event;
  try {
    const stripe = getStripe();
    event = stripe.webhooks.constructEvent(rawBody, signature, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (error) {
    return NextResponse.json({ error: `Signature invalide: ${error.message}` }, { status: 400 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        if (session.mode === "subscription" && session.metadata?.kojiUserId) {
          await updateUserBilling(session.metadata.kojiUserId, {
            _stripeCustomerId: session.customer,
            _stripeSubscriptionId: session.subscription,
            _billingPlan: session.metadata.plan || "pro",
            _billingInterval: session.metadata.interval || null,
            _billingStatus: "active"
          });
          await upsertSubscription(session.metadata.kojiUserId, {
            plan: session.metadata.plan || "pro",
            status: "active",
            interval: session.metadata.interval || null,
            externalId: session.subscription,
            currentPeriodEnd: null
          });
          // Pionniers et jetons offerts (propositions d'Imed) : la place est
          // prise au paiement ; 10 jetons offerts en passant à Pro ou
          // Business, 10 ou 30 pour un pionnier (mensuel / annuel), une seule
          // fois par compte, avec une date limite.
          await enregistrerActivation(session);
        }
        // Jetons du Radar achetés (PRO-04) : crédités une seule fois par
        // paiement (Stripe peut rejouer l'événement).
        if (session.mode === "payment" && session.metadata?.radarJetons && session.metadata?.kojiUserId && session.payment_status === "paid") {
          const db = await readDb();
          db.jetonsAchats = db.jetonsAchats || [];
          if (!db.jetonsAchats.some((a) => a.sessionId === session.id)) {
            const quantite = Number(session.metadata.radarJetons) || 0;
            db.jetonsAchats.push({
              id: session.id,
              sessionId: session.id,
              userId: session.metadata.kojiUserId,
              quantite,
              montantTtc: (Number(session.amount_total) || 0) / 100,
              // Prix payé par jeton, HT et TTC (note v3 : conservés sur
              // chaque achat).
              prixJetonHt: Number(session.metadata.prixJetonHt) || null,
              prixJetonTtc: Number(session.metadata.prixJetonTtc) || null,
              pack: Number(session.metadata.pack) || null,
              le: new Date().toISOString()
            });
            db.notifications = db.notifications || [];
            db.notifications.unshift({
              id: `notif-jetons-${session.id}`,
              userId: session.metadata.kojiUserId,
              type: "radar.jetons",
              title: `${quantite} jetons ajoutés à votre solde`,
              message: "Paiement reçu. Vos jetons sont disponibles sur le Radar des chantiers.",
              actionUrl: "/marketplace",
              actionLabel: "Voir le Radar",
              read: false,
              createdAt: new Date().toISOString()
            });
            await writeDb(db);
          }
        }
        if (session.mode === "payment" && session.metadata?.chantierPaiementId) {
          const db = await readDb();
          const paiement = (db.chantierPaiements || []).find((p) => p.id === session.metadata.chantierPaiementId);
          if (paiement && paiement.status === "pending") {
            paiement.status = "paid_platform";
            paiement.stripePaymentIntentId = session.payment_intent || "";
            await writeDb(db);
          }
        }
        break;
      }
      case "customer.subscription.updated": {
        const subscription = event.data.object;
        const userId = subscription.metadata?.kojiUserId;
        if (userId) {
          const items = subscription.items?.data || [];
          const resolved = planAndIntervalFromPriceId(items[0]?.price?.id);
          const patch = {
            _stripeSubscriptionId: subscription.id,
            _billingStatus: subscription.status
          };
          if (resolved) {
            patch._billingPlan = resolved.plan;
            patch._billingInterval = resolved.interval;
          }
          await updateUserBilling(userId, patch);
          await upsertSubscription(userId, {
            plan: resolved?.plan || patch._billingPlan || "pro",
            status: subscription.status,
            interval: resolved?.interval || patch._billingInterval || null,
            externalId: subscription.id,
            currentPeriodEnd: subscription.current_period_end
          });
        }
        break;
      }
      case "customer.subscription.deleted": {
        const subscription = event.data.object;
        const userId = subscription.metadata?.kojiUserId;
        if (userId) {
          await updateUserBilling(userId, {
            _billingPlan: null,
            _billingStatus: "canceled"
          });
          // Résiliation : le statut pionnier est perdu, la place revient au
          // compteur.
          const db = await readDb();
          const p = (db.pionniers || []).find((x) => x.userId === userId && x.statut === "actif");
          if (p) {
            p.statut = "perdu";
            p.perduLe = new Date().toISOString();
            await writeDb(db);
          }
          await upsertSubscription(userId, {
            plan: "pro",
            status: "canceled",
            interval: null,
            externalId: subscription.id,
            currentPeriodEnd: subscription.current_period_end
          });
        }
        break;
      }
      default:
        break;
    }
  } catch (error) {
    console.error("Stripe webhook handling error:", error);
  }

  return NextResponse.json({ received: true });
}
