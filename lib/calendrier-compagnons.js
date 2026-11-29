// Compagnons d'un événement du calendrier (T-54, 30 nov. 2026).
//
// Les événements vivent dans la table Supabase `calendar_events`, partagée
// par le site et l'app. Les compagnons, eux, sont ceux de la page Équipe
// (db.workers du site). L'ancienne table de liaison `calendar_event_workers`
// pointe vers une autre liste (`workers` de Supabase) : on ne s'en sert plus
// pour les nouveaux choix. Le lien événement → compagnons est gardé ici, dans
// db.compagnonsEvenements[eventId] = { userId, workerIds, chefId, le }.
// Même règle que equipeDe (lib/equipe-serveur.js), recopiée ici pour que ce
// fichier reste sans dépendance serveur (testable seul) : compagnons actifs
// de l'entreprise, sous-traitants exclus.
const estSousTraitant = (w = {}) => /sous.?traitant/i.test(String(w.type || ""));
const equipeDe = (db, userId) => (db.workers || []).filter((w) => w.userId === userId && !estSousTraitant(w) && w.active !== false);

/** Ne garde que des compagnons actifs de cette entreprise, sans doublon. */
export function compagnonsValides(db, userId, workerIds = [], chefId = "") {
  const equipe = new Set(equipeDe(db, userId).map((w) => w.id));
  const ids = [...new Set((Array.isArray(workerIds) ? workerIds : []).map(String))].filter((id) => equipe.has(id));
  return { workerIds: ids, chefId: ids.includes(String(chefId || "")) ? String(chefId) : "" };
}

/** Enregistre les compagnons d'un événement (l'appelant a vérifié l'événement). */
export function poserCompagnons(db, userId, eventId, workerIds, chefId, le = new Date().toISOString()) {
  const v = compagnonsValides(db, userId, workerIds, chefId);
  db.compagnonsEvenements = db.compagnonsEvenements || {};
  if (v.workerIds.length === 0) delete db.compagnonsEvenements[eventId];
  else db.compagnonsEvenements[eventId] = { userId, workerIds: v.workerIds, chefId: v.chefId, le };
  return v;
}

export function oublierEvenement(db, eventId) {
  if (db.compagnonsEvenements) delete db.compagnonsEvenements[eventId];
}

/** Ajoute workerIds et workers [{id, nom, metier, chef}] aux événements de cet utilisateur. */
export function enrichirEvenements(events = [], db = {}, userId = "") {
  const equipe = new Map((db.workers || []).filter((w) => w.userId === userId).map((w) => [w.id, w]));
  const liens = db.compagnonsEvenements || {};
  return events.map((e) => {
    const lien = liens[e.id];
    if (!lien || lien.userId !== userId) return e;
    const workers = lien.workerIds
      .filter((id) => equipe.has(id))
      .map((id) => ({ id, nom: equipe.get(id).name || "Compagnon", metier: equipe.get(id).profession || equipe.get(id).role || "", chef: id === lien.chefId }));
    return { ...e, workerIds: workers.map((w) => w.id), workers };
  });
}
