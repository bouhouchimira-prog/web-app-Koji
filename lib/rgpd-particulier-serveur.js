import { readDb, updateDb } from "./db";
import { getSupabaseAdmin, hasSupabaseAdmin } from "./supabase";
import { chargerDevis, devisDuClient } from "./projets-client-serveur";
import { BUCKET_CHANTIER } from "./cloture-db";
import { modifierUrgence, ouvrirUrgences, tableManquante } from "./urgences-stock";
import {
  anonymiserUrgence, appliquerSuppression, cheminsAEffacer, comptesDeLaDemande, decisionCompteApp,
  demandeTraitee, donneesDuParticulier, estDemandeParticulier, exportParticulier, marquerDemandeTraitee,
  photosDuParticulier, planSuppression, separerDevis
} from "./rgpd-particulier";

// Lectures et écritures autour des règles pures de lib/rgpd-particulier.js :
// export « Télécharger mes données » d'un particulier, aperçu et exécution
// de la suppression de son compte (appelées par le back-office, route
// /api/interne/rgpd-suppression).

const DUREE_LIEN_S = 7 * 24 * 3600;
const message = (e) => String(e?.message || e || "").slice(0, 200);

// Urgences du particulier, en lecture seule : table urgences (une ligne par
// urgence), plus celles restées dans le bloc.
async function urgencesDuClient(db, siteId) {
  const bloc = (db.urgences || []).filter((u) => u?.clientId === siteId);
  if (!siteId || !hasSupabaseAdmin) return bloc;
  const { data, error } = await getSupabaseAdmin().from("urgences").select("donnees").eq("client_id", siteId);
  if (error) {
    if (tableManquante(error)) return bloc;
    throw error;
  }
  const parId = new Map(bloc.map((u) => [u.id, u]));
  for (const ligne of data || []) if (ligne?.donnees?.id) parId.set(ligne.donnees.id, ligne.donnees);
  return [...parId.values()];
}

/**
 * Tout ce qui vit hors de la base JSON du site, en lecture seule. Chaque
 * lecture qui échoue est notée dans `erreurs` (l'export la signale, la
 * suppression refuse de continuer).
 */
export async function chargerExternes(db, user, { avecContenu = true } = {}) {
  const siteId = user?.id || "";
  const erreurs = [];
  const r = { devis: [], expertises: [], urgences: [], conversationsIa: [], brouillons: [], erreurs };
  if (!siteId) return r;
  try {
    Object.assign(r, separerDevis(devisDuClient(db, user, await chargerDevis()), siteId));
  } catch (e) { erreurs.push(`devis : ${message(e)}`); }
  try {
    r.urgences = await urgencesDuClient(db, siteId);
  } catch (e) { erreurs.push(`urgences : ${message(e)}`); }
  if (!hasSupabaseAdmin) return r;
  const supabase = getSupabaseAdmin();
  const conv = await supabase.from("ai_conversations").select(avecContenu ? "id, kind, conversation_id, turns, started_at, updated_at" : "id").eq("particulier_user_id", siteId);
  if (conv.error) erreurs.push(`conversations : ${message(conv.error)}`); else r.conversationsIa = conv.data || [];
  const brouillons = await supabase.from("radar_offer_drafts").select(avecContenu ? "id, status, data, created_at, updated_at" : "id").eq("user_id", siteId);
  if (brouillons.error) erreurs.push(`brouillons : ${message(brouillons.error)}`); else r.brouillons = brouillons.data || [];
  return r;
}

/** Liens signés (7 jours) pour les photos rangées dans le stockage. */
export async function signerPhotos(photos, maintenant = Date.now()) {
  const chemins = photos.filter((p) => p.chemin).map((p) => p.chemin);
  if (!chemins.length || !hasSupabaseAdmin) return photos;
  const { data } = await getSupabaseAdmin().storage.from(BUCKET_CHANTIER).createSignedUrls(chemins, DUREE_LIEN_S);
  const liens = new Map((data || []).filter((x) => x?.signedUrl).map((x) => [x.path, x.signedUrl]));
  const expireLe = new Date(maintenant + DUREE_LIEN_S * 1000).toISOString();
  return photos.map((p) => (p.chemin && liens.has(p.chemin) ? { ...p, lien: liens.get(p.chemin), expireLe } : p));
}

/** Export complet d'un particulier (session du site déjà vérifiée). */
export async function exportCompletParticulier(db, portalUserId) {
  const user = (db.users || []).find((u) => u.id === portalUserId) || null;
  const ext = await chargerExternes(db, user);
  const contenu = exportParticulier(db, user, { ...ext, supabaseUserId: user?.supabaseUserId });
  contenu.photos = await signerPhotos(contenu.photos).catch(() => contenu.photos);
  if (ext.erreurs.length) contenu.incomplet = ext.erreurs;
  return contenu;
}

// --- Suppression ------------------------------------------------------------------

async function infosCompteApp(supabaseUserId) {
  const supabase = getSupabaseAdmin();
  const [ligne, devis, chantiers] = await Promise.all([
    supabase.from("users").select("id, email, is_pro, subscription_status, business_info").eq("id", supabaseUserId).maybeSingle(),
    supabase.from("quotes").select("id", { count: "exact", head: true }).eq("user_id", supabaseUserId),
    supabase.from("chantiers").select("id", { count: "exact", head: true }).eq("user_id", supabaseUserId)
  ]);
  const erreur = ligne.error || devis.error || chantiers.error;
  if (erreur) throw erreur;
  return { ligne: ligne.data || null, nbDevis: devis.count || 0, nbChantiers: chantiers.count || 0 };
}

/** Ce que la suppression ferait, sans rien modifier. */
export async function apercuSuppression(db, demande) {
  const { site, siteId, supabaseUserId } = comptesDeLaDemande(demande, db.users || []);
  const ext = await chargerExternes(db, site, { avecContenu: false });
  let compteApp = { action: "aucun", raison: "Aucun compte de l'app relié." };
  if (demandeTraitee(demande)) {
    compteApp = { action: "aucun", raison: "Demande déjà traitée." };
  } else if (supabaseUserId) {
    try {
      compteApp = decisionCompteApp({ supabaseUserId, ...(await infosCompteApp(supabaseUserId)) });
    } catch (e) {
      ext.erreurs.push(`compte de l'app : ${message(e)}`);
      compteApp = { action: "garder", raison: "Lecture du compte de l'app impossible." };
    }
  }
  const d = donneesDuParticulier(db, siteId, {
    supabaseUserId, devis: ext.devis, urgences: ext.urgences,
    email: site?.email, telephone: site?.personal?.phone || site?.phone
  });
  const stockage = cheminsAEffacer(d);
  const plan = planSuppression(d, { site, expertises: ext.expertises, conversationsIa: ext.conversationsIa, brouillons: ext.brouillons, compteApp, stockage });
  if (ext.erreurs.length) plan.bloquants.push(`Lecture incomplète (${ext.erreurs.join(" ; ")}) : réessayez avant de supprimer.`);
  if (!estDemandeParticulier(demande)) plan.bloquants.push("Demande d'un compte Koji Pro ou d'un ouvrier : hors de cet outil, à traiter à la main.");
  return {
    comptes: { siteId, supabaseUserId, nom: site?.name || demande.requesterName || "", email: site?.email || demande.requesterEmail || "" },
    plan,
    photos: photosDuParticulier(d).length,
    apple: demande.appleRevocation || null,
    interne: { d, ext, compteApp, stockage }
  };
}

/**
 * Exécute la suppression d'une demande. Les effacements hors de la base
 * JSON passent d'abord (chacun peut être rejoué sans risque), puis la base
 * est modifiée et la demande marquée traitée, en une seule écriture.
 * Renvoie { ok, bilan, erreurs } ou { erreur, statut }.
 */
export async function executerSuppression(requestId, { par = "", maintenant = new Date().toISOString() } = {}) {
  const db = await readDb();
  const demande = (db.accountDeletionRequests || []).find((r) => r.id === requestId);
  if (!demande) return { erreur: "Demande introuvable.", statut: 404 };
  if (demandeTraitee(demande)) return { erreur: "Cette demande est déjà traitée.", statut: 409 };
  const ap = await apercuSuppression(db, demande);
  if (ap.plan.bloquants.length) return { erreur: ap.plan.bloquants.join(" "), statut: 409 };

  const { d, ext, compteApp, stockage } = ap.interne;
  const supabase = getSupabaseAdmin();
  const erreurs = [];
  const externe = { urgences: 0, photos: 0, conversationsIa: 0, brouillons: 0, expertises: 0, compteApp: 0 };

  // Urgences rangées dans la table : anonymisées ligne par ligne (version).
  if (d.siteId && d.urgences.length) {
    try {
      const base = {};
      const stock = await ouvrirUrgences(base, { pour: d.siteId, maintenant });
      for (const u of (base.urgences || []).filter((x) => x.clientId === d.siteId)) {
        const r = await modifierUrgence(stock, base, u.id, (x) => { Object.assign(x, anonymiserUrgence(x, maintenant)); return ""; });
        if (r.erreur) erreurs.push(`urgence ${u.id} : ${r.erreur}`); else externe.urgences += 1;
      }
    } catch (e) { erreurs.push(`urgences : ${message(e)}`); }
  }
  if (stockage.length) {
    const { error } = await supabase.storage.from(BUCKET_CHANTIER).remove(stockage);
    if (error) erreurs.push(`photos : ${message(error)}`); else externe.photos = stockage.length;
  }
  const effacer = async (cle, table, colonne, valeur) => {
    const { error } = await supabase.from(table).delete().eq(colonne, valeur);
    if (error) erreurs.push(`${cle} : ${message(error)}`); else externe[cle] = (ext[cle] || []).length;
  };
  if (d.siteId && ext.conversationsIa.length) await effacer("conversationsIa", "ai_conversations", "particulier_user_id", d.siteId);
  if (d.siteId && ext.brouillons.length) await effacer("brouillons", "radar_offer_drafts", "user_id", d.siteId);
  if (ext.expertises.length) {
    const { error } = await supabase.from("quotes").delete().in("id", ext.expertises.map((q) => q.id));
    if (error) erreurs.push(`expertises : ${message(error)}`); else externe.expertises = ext.expertises.length;
  }

  // Compte de l'app : appareils, profil, puis compte de connexion.
  if (compteApp.action === "supprimer" && d.supabaseUserId) {
    const id = d.supabaseUserId;
    const jetons = await supabase.from("device_tokens").delete().eq("user_id", id);
    if (jetons.error) erreurs.push(`appareils : ${message(jetons.error)}`);
    const profil = await supabase.from("users").delete().eq("id", id);
    if (profil.error) erreurs.push(`profil de l'app : ${message(profil.error)}`);
    const { error } = await supabase.auth.admin.deleteUser(id);
    if (error && !/not.?found/i.test(error.message || "")) erreurs.push(`compte de l'app : ${message(error)}`);
    else externe.compteApp = 1;
  }

  // Base JSON du site : relue à chaque essai, la règle est rejouée.
  let bilan = {};
  await updateDb((frais) => {
    const k = (frais.accountDeletionRequests || []).findIndex((r) => r.id === requestId);
    if (k === -1 || demandeTraitee(frais.accountDeletionRequests[k])) throw new Error("Demande déjà traitée entre-temps.");
    const dem = frais.accountDeletionRequests[k];
    const { site, siteId, supabaseUserId } = comptesDeLaDemande(dem, frais.users || []);
    const donnees = donneesDuParticulier(frais, siteId, {
      supabaseUserId, devis: ext.devis,
      email: site?.email, telephone: site?.personal?.phone || site?.phone
    });
    const json = appliquerSuppression(frais, donnees, { maintenant });
    bilan = { ...json, ...externe, urgences: json.urgences + externe.urgences, apple: dem.appleRevocation?.statut || "sans objet" };
    frais.accountDeletionRequests[k] = marquerDemandeTraitee(dem, { par, maintenant, bilan, erreurs });
    return frais;
  });
  return { ok: true, bilan, erreurs, comptes: ap.comptes };
}
