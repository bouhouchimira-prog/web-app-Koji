import { readDb, writeDb } from "./db";
import { getSupabaseAdmin } from "./supabase";
import { mapQuote } from "./quote-mapping";
import { buildWebUser } from "./user-profile";
import { texteProjet } from "./kojipage";
import { chargerDevis, devisDuClient } from "./projets-client-serveur";
import { notifierParticuliersDuDevis } from "./notifications-particulier-serveur";
import { filDevis, filKojiPage, notifMessageDevisClient, premierMessageKojiPage } from "./fils-client";
import { liensDesPieces } from "./pieces-radar-serveur";

// Koji Client · fils « devis » et « KojiPage » (lot C), côté serveur. Les
// lectures passent par la clé de service : les devis et leurs messages
// appartiennent au compte de l'entreprise. Le contrôle d'accès est celui de
// toutes les lectures du client (lib/portal-acces.js, quoteBelongsToClient).

// Adresse et raison sociale des comptes Koji Pro.
export async function entreprisesParId(ids = []) {
  const uniques = [...new Set(ids.filter(Boolean))];
  if (!uniques.length) return new Map();
  const { data } = await getSupabaseAdmin().from("users").select("*").in("id", uniques);
  return new Map((data || []).map((p) => {
    const w = buildWebUser({ id: p.id, email: p.email || "", profile: p });
    return [p.id, { email: String(p.email || "").toLowerCase(), raisonSociale: String(w.business?.raisonSociale || "").trim() }];
  }));
}

async function signer(lignes) {
  const stockage = getSupabaseAdmin().storage.from("quote_attachments");
  for (const m of lignes) {
    for (const a of m.quote_message_attachments || []) {
      if (!a.file_path) continue;
      const { data } = await stockage.createSignedUrl(a.file_path, 3600).catch(() => ({ data: null }));
      a.signedUrl = data?.signedUrl || "";
    }
  }
}

/**
 * Les fils des devis du client : ceux qui ont des messages, plus celui
 * demandé (`filDemande` = id d'un devis du client), même vide.
 */
export async function filsDevisDuClient(db, user, { filDemande = "" } = {}) {
  const devis = devisDuClient(db, user, await chargerDevis()).filter((q) => q.id && !q.internalOnly);
  if (!devis.length) return [];
  const ids = devis.map((q) => q.id);
  const lignes = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await getSupabaseAdmin().from("quote_messages").select("*, quote_message_attachments(*)").in("quote_id", ids.slice(i, i + 200));
    lignes.push(...(data || []));
  }
  const avecMessages = new Set(lignes.map((m) => m.quote_id));
  const retenus = devis.filter((q) => avecMessages.has(q.id) || q.id === filDemande);
  if (!retenus.length) return [];
  await signer(lignes);
  const entreprises = await entreprisesParId(retenus.map((q) => q.userId));
  const nonLus = new Set((db.notifications || []).filter((n) => n.userId === user.id && n.type === "company.reply" && n.quoteId && !n.read).map((n) => n.quoteId));
  return retenus.map((q) => filDevis(q, lignes.filter((m) => m.quote_id === q.id), { emailEntreprise: entreprises.get(q.userId)?.email || "", nonLu: nonLus.has(q.id) }));
}

/** Les demandes KojiPage reliées au compte du client. */
export async function filsKojiPageDuClient(db, user) {
  const leads = (db.companySiteLeads || []).filter((d) => d.clientUserId && d.clientUserId === user.id);
  if (!leads.length) return [];
  const entreprises = await entreprisesParId(leads.map((d) => d.userId));
  const nonLus = new Set((db.notifications || []).filter((n) => n.userId === user.id && n.type === "company.reply" && n.leadId && !n.read).map((n) => n.leadId));
  // Pièces jointes du fil : liens signés d'une heure.
  const liens = await liensDesPieces(leads.flatMap((d) => (d.messages || []).filter((m) => m.pieces?.length)));
  return leads.map((d) => filKojiPage(d, { nomEntreprise: entreprises.get(d.userId)?.raisonSociale || "", premier: premierMessageKojiPage(d, texteProjet), nonLu: nonLus.has(d.id), liens }));
}

/**
 * L'entreprise vient d'écrire dans le fil d'un devis (Messages, PRO-12) :
 * le client est prévenu dans Koji Client (puis sur son téléphone, et par
 * e-mail s'il l'a choisi). Ne lève jamais d'erreur : le message est déjà
 * parti.
 */
export async function notifierMessageDevisAuClient(quoteId, texte) {
  try {
    const { data: row } = await getSupabaseAdmin().from("quotes").select("*").eq("id", String(quoteId || "")).maybeSingle();
    if (!row) return 0;
    const quote = mapQuote(row);
    const db = await readDb();
    const cle = `${quote.id}`;
    const n = await notifierParticuliersDuDevis(db, quote, notifMessageDevisClient(quote, { texte }), {
      // Une seule notification non lue par fil.
      remplace: (x) => x.type === "company.reply" && x.quoteId === cle
    });
    if (n) await writeDb(db);
    return n;
  } catch {
    return 0;
  }
}
