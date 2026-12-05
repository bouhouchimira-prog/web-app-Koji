// Remise à zéro du jour du lancement (décision du 5 déc. 2026) : tous les
// chantiers du Radar d'avant le lancement sont des tests ; le jour où
// Apple et Google acceptent les applications, on repart de 0.
//
// EFFACÉ : chantiers du Radar et tout ce qui s'y rattache (messages,
// positions, enchères, paiements échelonnés, visites, conversations de
// dépôt), jetons (achetés et offerts) et leur historique, places
// pionniers, alertes et masques du Radar, notifications du Radar.
// GARDÉ : comptes, profils, KojiPages, devis, factures, avenants,
// chantiers des entreprises, et les journaux qui servent à améliorer Koji
// (radarChatIncidents, estimationAccuracy, iaDevisOutcomes).
//
// Les compteurs de documents du mois ne sont pas stockés : ils se
// recalculent sur les envois du mois en cours (lib/droits.js).
//
// Ce module ne lit ni n'écrit rien : il reçoit la base, rend la base
// nettoyée et le détail de ce qui part. scripts/lancement-remise-a-zero.mjs
// fait la lecture, la sauvegarde et l'écriture.

export const COLLECTIONS_VIDEES = [
  ["chantierOffres", "chantiers du Radar"],
  ["chantierOffreMessages", "messages et rendez-vous des chantiers"],
  ["chantierPositionnements", "positions et mises aux enchères"],
  ["chantierPaiements", "paiements échelonnés du Radar"],
  ["chantierVisites", "visites de chantier du Radar"],
  ["radarConversations", "conversations de dépôt de projet"],
  ["jetonsAchats", "jetons achetés et offerts (historique)"],
  ["pionniers", "places pionniers"],
  ["radarAlertes", "alertes « nouveau chantier » envoyées"],
  ["radarAlertesPlace", "alertes « place libérée »"],
  ["radarMasques", "chantiers masqués par les entreprises"],
  ["marketplaceInterests", "intérêts de l'ancien Radar"]
];

export const notificationDuRadar = (n = {}) => String(n.type || "").startsWith("radar") || Boolean(n.offerId);

const liste = (v) => (Array.isArray(v) ? v : []);

export function planRemiseAZero(db = {}) {
  const nouveau = { ...db };
  const effaces = [];
  for (const [cle, libelle] of COLLECTIONS_VIDEES) {
    const n = liste(db[cle]).length;
    if (n) effaces.push({ cle, libelle, n });
    if (cle in db) nouveau[cle] = [];
  }
  const notifs = liste(db.notifications);
  const notifsRadar = notifs.filter(notificationDuRadar).length;
  if (notifsRadar) effaces.push({ cle: "notifications", libelle: "notifications du Radar", n: notifsRadar });
  if ("notifications" in db) nouveau.notifications = notifs.filter((n) => !notificationDuRadar(n));

  // À regarder avant de lancer : de l'argent réel a pu être payé.
  const jetonsPayes = liste(db.jetonsAchats).filter((a) => Number(a.montantTtc) > 0);
  const offres = liste(db.chantierOffres);
  const photos = offres.reduce((s, o) => s + liste(o.photos).length, 0);
  const alerte = {
    jetonsPayes: jetonsPayes.map((a) => ({ userId: a.userId, quantite: a.quantite, montantTtc: a.montantTtc, le: a.le })),
    pionniersActifs: liste(db.pionniers).filter((p) => p.statut === "actif").length,
    photosChantiers: photos
  };
  return { nouveau, effaces, alerte };
}
