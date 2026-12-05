// « Bloquer » (App Store, règle 1.2), tenu par le serveur depuis le
// 30 novembre 2026 : avant, le blocage restait sur le téléphone (l'app
// masquait seulement les messages). Le signalement à l'équipe Koji
// (« Signaler », « [Blocage] ») ne change pas : lib/moderation.js.
//
// Portée : un particulier et une entreprise, pour TOUTES les demandes du
// particulier, comme le disent les apps (« Bloquer cette entreprise » côté
// Koji, « Bloquer ce contact » côté Koji Pro). `offerId` garde seulement le
// fil depuis lequel le blocage a été posé.
//
// db.blocages : { id, par: "particulier" | "entreprise", particulierUserId,
// entrepriseUserId, offerId, le }. Un blocage par sens et par paire.
//
// Ce que le blocage empêche (dans les deux sens, quel que soit l'auteur du
// blocage) : écrire dans le fil, proposer ou accepter une visite, se
// positionner sur une demande du particulier ; et ce qu'il masque : les
// messages et les notifications de la personne bloquée, chez celle qui a
// bloqué ; les demandes du particulier sur le Radar de l'entreprise. La
// personne bloquée n'est jamais prévenue ; à l'envoi, elle lit un message
// neutre.
//
// Logique pure (testée dans tests/unit/blocages.test.js sans base réelle).

import { nomCourt } from "./messages-pro";

export const MESSAGE_BLOQUE_POUR_ENTREPRISE = "Ce client n'accepte plus vos messages.";
export const MESSAGE_BLOQUE_POUR_PARTICULIER = "Cette entreprise n'accepte plus vos messages.";
export const MESSAGE_ENTREPRISE_BLOQUEE = "Vous avez bloqué cette entreprise. Débloquez-la pour lui écrire.";
export const MESSAGE_CLIENT_BLOQUE = "Vous avez bloqué ce client. Débloquez-le pour lui écrire.";

const s = (v) => String(v ?? "").trim();
const ID = /^[\w:.@-]{1,200}$/;
const idValide = (v) => ID.test(s(v));
const liste = (db) => (Array.isArray(db?.blocages) ? db.blocages : []);

// Le blocage posé par `par` sur cette paire, ou null.
export function blocage(db, { par, particulierUserId, entrepriseUserId }) {
  const p = s(particulierUserId);
  const e = s(entrepriseUserId);
  if (!p || !e) return null;
  return liste(db).find((b) => b.par === par && b.particulierUserId === p && b.entrepriseUserId === e) || null;
}

// Qui a bloqué qui, pour une paire.
export function etatBlocage(db, particulierUserId, entrepriseUserId) {
  return {
    parParticulier: Boolean(blocage(db, { par: "particulier", particulierUserId, entrepriseUserId })),
    parEntreprise: Boolean(blocage(db, { par: "entreprise", particulierUserId, entrepriseUserId }))
  };
}

export const paireBloquee = (db, particulierUserId, entrepriseUserId) => {
  const e = etatBlocage(db, particulierUserId, entrepriseUserId);
  return e.parParticulier || e.parEntreprise;
};

// Pose un blocage (idempotent). Modifie `db` ; l'appelant l'écrit ensuite.
// Le particulier qui bloque une entreprise voit ses notifications de cette
// entreprise passer en lues (elles sont aussi masquées, voir
// notificationsVisibles).
export function bloquer(db, { par, particulierUserId, entrepriseUserId, offerId = "", maintenant = new Date().toISOString() }) {
  if (par !== "particulier" && par !== "entreprise") return { ok: false, erreur: "Blocage inconnu." };
  const p = s(particulierUserId);
  const e = s(entrepriseUserId);
  if (!idValide(p) || !idValide(e)) return { ok: false, erreur: "Conversation introuvable." };
  const deja = blocage(db, { par, particulierUserId: p, entrepriseUserId: e });
  if (deja) return { ok: true, blocage: deja, nouveau: false };
  const entree = {
    id: `blocage-${par === "particulier" ? "p" : "e"}-${p}-${e}`.slice(0, 200),
    par,
    particulierUserId: p,
    entrepriseUserId: e,
    offerId: idValide(offerId) ? s(offerId) : null,
    le: maintenant
  };
  db.blocages = [...liste(db), entree];
  if (par === "particulier") {
    for (const n of db.notifications || []) {
      if (n.userId === p && n.entrepriseUserId === e && !n.read) {
        n.read = true;
        n.updatedAt = maintenant;
      }
    }
  }
  return { ok: true, blocage: entree, nouveau: true };
}

// Lève le blocage posé par `par` (sans effet sur celui de l'autre côté).
export function debloquer(db, { par, particulierUserId, entrepriseUserId }) {
  const avant = liste(db).length;
  const p = s(particulierUserId);
  const e = s(entrepriseUserId);
  db.blocages = liste(db).filter((b) => !(b.par === par && b.particulierUserId === p && b.entrepriseUserId === e));
  return db.blocages.length !== avant;
}

// Refus d'écrire (message, visite, accès aux photos, positionnement), ou ""
// si l'envoi est permis. `auteur` : « entreprise » ou « particulier ».
// La personne bloquée lit un message neutre ; celle qui a bloqué, comment
// débloquer.
export function refusEcriture(db, { auteur, particulierUserId, entrepriseUserId }) {
  const e = etatBlocage(db, particulierUserId, entrepriseUserId);
  if (auteur === "entreprise") {
    if (e.parParticulier) return MESSAGE_BLOQUE_POUR_ENTREPRISE;
    if (e.parEntreprise) return MESSAGE_CLIENT_BLOQUE;
    return "";
  }
  if (e.parParticulier) return MESSAGE_ENTREPRISE_BLOQUEE;
  if (e.parEntreprise) return MESSAGE_BLOQUE_POUR_PARTICULIER;
  return "";
}

// Entreprises bloquées par ce particulier.
export function entreprisesBloqueesPar(db, particulierUserId) {
  const p = s(particulierUserId);
  return new Set(liste(db).filter((b) => b.par === "particulier" && b.particulierUserId === p).map((b) => b.entrepriseUserId));
}

// Particuliers bloqués par cette entreprise.
export function particuliersBloquesPar(db, entrepriseUserId) {
  const e = s(entrepriseUserId);
  return new Set(liste(db).filter((b) => b.par === "entreprise" && b.entrepriseUserId === e).map((b) => b.particulierUserId));
}

// Particuliers liés à cette entreprise par un blocage, d'un côté ou de
// l'autre (leurs demandes quittent son Radar).
export function particuliersEnBlocage(db, entrepriseUserId) {
  const e = s(entrepriseUserId);
  return new Set(liste(db).filter((b) => b.entrepriseUserId === e).map((b) => b.particulierUserId));
}

// Messages d'un fil Radar vus par le particulier : ceux des entreprises
// qu'il a bloquées sont retirés (les siens restent).
export function messagesVisiblesParticulier(db, particulierUserId, messages) {
  const bloquees = entreprisesBloqueesPar(db, particulierUserId);
  if (!bloquees.size) return messages;
  return messages.filter((m) => !(m.senderType === "entreprise" && bloquees.has(m.entrepriseUserId)));
}

// Messages d'un fil Radar vus par l'entreprise : ceux des particuliers
// qu'elle a bloqués sont retirés. `proprietaire` : offerId → particulier.
export function messagesVisiblesEntreprise(db, entrepriseUserId, messages, proprietaire) {
  const bloques = particuliersBloquesPar(db, entrepriseUserId);
  if (!bloques.size) return messages;
  return messages.filter((m) => !(m.senderType === "particulier" && bloques.has(s(m.particulierUserId) || proprietaire(m.offerId))));
}

// Notifications d'un compte particulier : celles des entreprises qu'il a
// bloquées sont masquées.
export function notificationsVisibles(db, userId, notifications) {
  const bloquees = entreprisesBloqueesPar(db, userId);
  if (!bloquees.size) return notifications;
  return notifications.filter((n) => !(n.entrepriseUserId && bloquees.has(n.entrepriseUserId)));
}

// Une entreprise qui a écrit ou s'est positionnée sur une demande de ce
// particulier (on ne bloque que quelqu'un avec qui l'on a un fil).
export function entrepriseEnContact(db, particulierUserId, entrepriseUserId) {
  const p = s(particulierUserId);
  const e = s(entrepriseUserId);
  const offres = new Set((db.chantierOffres || []).filter((o) => o.userId === p).map((o) => o.id));
  return (db.chantierOffreMessages || []).some((m) => m.entrepriseUserId === e && offres.has(m.offerId))
    || (db.chantierPositionnements || []).some((x) => x.entrepriseUserId === e && offres.has(x.offerId));
}

const nomEntreprise = (db, entrepriseUserId) => {
  const sources = [...(db.chantierOffreMessages || []), ...(db.chantierPositionnements || [])]
    .filter((m) => m.entrepriseUserId === entrepriseUserId && m.entrepriseSnapshot?.raisonSociale);
  return s(sources.at(-1)?.entrepriseSnapshot?.raisonSociale) || "Entreprise";
};

// Ce que l'app Koji et le site lisent : les entreprises bloquées et les clés
// des fils concernés (« radar:<demande>:<entreprise> », toutes les demandes
// du particulier, celles à venir comprises au prochain chargement).
export function vueBlocagesParticulier(db, particulierUserId) {
  const p = s(particulierUserId);
  const offres = (db.chantierOffres || []).filter((o) => o.userId === p).map((o) => o.id);
  const mes = liste(db).filter((b) => b.par === "particulier" && b.particulierUserId === p);
  return {
    entreprises: mes.map((b) => ({ entrepriseUserId: b.entrepriseUserId, nom: nomEntreprise(db, b.entrepriseUserId), offerId: b.offerId || null, le: b.le })),
    cles: mes.flatMap((b) => offres.map((o) => `radar:${o}:${b.entrepriseUserId}`))
  };
}

// Ce que l'app Koji Pro lit : les clients bloqués (par une de leurs
// demandes, jamais leur identifiant) et les clés de ses fils Radar
// (« radar:<demande> ») de toutes leurs demandes.
export function vueBlocagesEntreprise(db, entrepriseUserId) {
  const e = s(entrepriseUserId);
  const mes = liste(db).filter((b) => b.par === "entreprise" && b.entrepriseUserId === e);
  const offres = db.chantierOffres || [];
  return {
    clients: mes.map((b) => {
      const o = offres.find((x) => x.id === b.offerId) || offres.find((x) => x.userId === b.particulierUserId);
      return { offerId: o?.id || null, nom: nomCourt(o?.clientName), le: b.le };
    }),
    cles: mes.flatMap((b) => offres.filter((o) => o.userId === b.particulierUserId).map((o) => `radar:${o.id}`))
  };
}
