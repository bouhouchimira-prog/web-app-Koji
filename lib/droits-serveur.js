import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "./supabase";
import { buildWebUser } from "./user-profile";
import { ADMIN_SCOPE } from "./db";
import { chantierActif, devisEnvoyesCeMois, droits, facturesEmisesCeMois, refusStart } from "./droits";

// Droits d'une entreprise lus côté serveur (lot 2 de la note v3, voir
// lib/droits.js). Le profil est relu en base à chaque contrôle : la formule
// ne vient jamais de l'écran.
export async function droitsDuCompte(userId, maintenant = new Date().toISOString()) {
  if (!userId || userId === ADMIN_SCOPE) return { user: null, droits: droits({ isAdmin: true }, maintenant) };
  const { data: profile } = await getSupabaseAdmin()
    .from("users")
    .select("id, email, business_info, created_at")
    .eq("id", userId)
    .maybeSingle();
  const user = buildWebUser({ id: userId, email: profile?.email || "", profile });
  return { user, droits: droits(user, maintenant) };
}

// Devis de l'entreprise, juste ce qu'il faut pour compter les envois.
export async function devisPourCompteur(userId) {
  const { data } = await getSupabaseAdmin().from("quotes").select("id, web_extras").eq("user_id", userId);
  return (data || []).map((r) => ({
    id: r.id,
    sentAt: r.web_extras?.sentAt || "",
    premierEnvoiLe: r.web_extras?.premierEnvoiLe || "",
    chantierOffreId: r.web_extras?.chantierOffreId || "",
    internalOnly: Boolean(r.web_extras?.internalOnly)
  }));
}

export async function chantiersActifs(userId) {
  const { data } = await getSupabaseAdmin().from("chantiers").select("id, status, archived_at").eq("user_id", userId);
  return (data || []).filter(chantierActif).length;
}

// Compteurs du mois d'un compte Start (devis, factures, chantiers actifs).
export async function compteursStart(userId, db, maintenant = new Date().toISOString()) {
  const [devis, chantiers] = await Promise.all([devisPourCompteur(userId), chantiersActifs(userId)]);
  return {
    devisEnvoyes: devisEnvoyesCeMois(devis, maintenant),
    facturesEmises: facturesEmisesCeMois(db?.invoices || [], userId, maintenant),
    chantiersActifs: chantiers
  };
}

export const refus402 = (quoi) => NextResponse.json(refusStart(quoi), { status: 402 });

// Fournitures, bibliothèque (ouvrages propres), Mes prix, dépenses : non
// inclus dans Start. Refus 402 ou null.
export async function exigerGestion(userId, quoi = "gestion") {
  const { droits: d } = await droitsDuCompte(userId);
  return d.gestion ? null : refus402(quoi);
}
