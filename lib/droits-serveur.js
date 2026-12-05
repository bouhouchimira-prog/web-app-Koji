import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "./supabase";
import { buildWebUser } from "./user-profile";
import { ADMIN_SCOPE, readDb } from "./db";
import { chantierActif, documentsCeMois, droits, refusStart } from "./droits";

// Droits d'une entreprise lus côté serveur (voir lib/droits.js). Le profil
// est relu en base à chaque contrôle : la formule ne vient jamais de
// l'écran.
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

// Documents du mois pour ses propres clients (devis envoyés, factures
// émises, avenants émis). [sans] : { devis, facture, avenant } — l'élément
// en cours d'émission, à ne pas compter deux fois.
export async function documentsDuMois(userId, db, { sans = {}, maintenant = new Date().toISOString() } = {}) {
  const base = db || (await readDb());
  const devis = (await devisPourCompteur(userId)).filter((q) => q.id !== sans.devis);
  return documentsCeMois({
    devis,
    factures: (base.invoices || []).filter((f) => f.id !== sans.facture),
    avenants: (base.avenants || []).filter((a) => a.id !== sans.avenant),
    userId,
    maintenant
  });
}

// Compteurs affichés (carte du compte).
export async function compteursStart(userId, db, maintenant = new Date().toISOString()) {
  return { documents: await documentsDuMois(userId, db, { maintenant }) };
}

// Le devis est-il celui d'un chantier trouvé sur Koji (réponse au Radar) ?
export async function estDevisKoji(quoteId) {
  if (!quoteId) return false;
  const { data } = await getSupabaseAdmin().from("quotes").select("web_extras").eq("id", quoteId).maybeSingle();
  return Boolean(data?.web_extras?.chantierOffreId);
}

export const refus402 =(quoi, formule = "start") => NextResponse.json(refusStart(quoi, formule), { status: 402 });

// Limite de documents de Start et Standard : refus 402, ou null. [koji] :
// le document concerne un chantier trouvé sur Koji (jamais limité).
export async function refusDocument(userId, { db = null, sans = {}, koji = false } = {}) {
  if (koji) return null;
  const { droits: d } = await droitsDuCompte(userId);
  if (!d.limites) return null;
  const n = await documentsDuMois(userId, db, { sans });
  return n >= d.limites.documentsMois ? refus402("document", d.formule) : null;
}

// Fournitures, bibliothèque (ouvrages propres), Mes prix, dépenses : non
// inclus dans Start ni Standard. Refus 402 ou null.
export async function exigerGestion(userId, quoi = "gestion") {
  const { droits: d } = await droitsDuCompte(userId);
  return d.gestion ? null : refus402(quoi, d.formule);
}
