import { actionsNotification, cleFil } from "./notifications-client.js";
import { paireBloquee } from "./blocages.js";

// Koji Client · notifications hors de l'app (maquettes CLI-04 et CLI-06).
// Règles pures : à quelle famille appartient une notification, les réglages
// du particulier (Profil › Paramètres › Notifications), ce qui part sur le
// téléphone et par e-mail, et le contenu de l'un et de l'autre.
//
// Quatre familles, réglables une à une : Devis et propositions, Chantier,
// Messages, Paiements. Sur le téléphone, elles sont actives par défaut :
// c'est l'autorisation des notifications du téléphone qui vaut accord, et
// chaque famille se coupe ici. L'e-mail est coupé par défaut : « Par e-mail
// aussi » ne s'active que si le particulier le choisit (rien n'est activé
// sans le dire). Jamais de publicité : seuls les types ci-dessous partent.

export const FAMILLES_NOTIFICATIONS = [
  { cle: "devis", titre: "Devis et propositions", detail: "devis à signer, nouvelle version, devis bientôt expiré, devis signé, rétractation enregistrée, entreprise positionnée" },
  { cle: "chantier", titre: "Chantier", detail: "démarrage, ouvrage à valider, photo du jour, signalement pris en compte, réserve levée, fin de chantier et avis" },
  { cle: "messages", titre: "Messages", detail: "message ou réponse d'une entreprise" },
  { cle: "paiements", titre: "Paiements", detail: "facture à payer, paiement reçu" }
];

const FAMILLE_DU_TYPE = {
  "devis.a_signer": "devis",
  "devis.nouvelle_version": "devis",
  "devis.expiration": "devis",
  // Audit 5, n° 67 : confirmation de signature et de rétractation.
  "devis.signe": "devis",
  "devis.retractation": "devis",
  "radar.positionnement": "devis",
  "task.started": "chantier",
  "task.pending_validation": "chantier",
  "photo.apres": "chantier",
  "reserve.recue": "chantier",
  "reserve.levee": "chantier",
  "cloture.dossier_remis": "chantier",
  "cloture.avis_demande": "chantier",
  "radar.message": "messages",
  "company.reply": "messages",
  "company.note": "messages",
  "facture.emise": "paiements",
  "paiement.recu": "paiements"
};

/** Famille d'une notification du particulier ; « urgence » pour les
 *  urgences (toujours sur le téléphone) ; nulle : elle reste dans Koji. */
export function familleDuType(type = "") {
  const t = String(type || "");
  if (t.startsWith("urgence.")) return "urgence";
  return FAMILLE_DU_TYPE[t] || null;
}
// « Visite confirmée » n'a pas de famille : c'est le particulier lui-même
// qui vient de confirmer la visite, la lui renvoyer sur le téléphone ne lui
// apprendrait rien. Elle reste dans la liste de Koji.

export const PREFERENCES_DEFAUT = Object.freeze({
  devis: true,
  chantier: true,
  messages: true,
  paiements: true,
  email: false,
  masquerContenu: false
});

const CLES = Object.keys(PREFERENCES_DEFAUT);

/** Réglages complets d'un compte particulier (db.users), défauts compris. */
export function preferencesNotifications(user = {}) {
  const enregistres = user && typeof user.notifications === "object" && user.notifications ? user.notifications : {};
  const prefs = {};
  for (const cle of CLES) prefs[cle] = typeof enregistres[cle] === "boolean" ? enregistres[cle] : PREFERENCES_DEFAUT[cle];
  return prefs;
}

/** Résumé de la ligne « Notifications » de Profil (maquette CLI-03 :
 *  « messages, paiements, chantier · téléphone et e-mail »), d'après les
 *  réglages réels : familles actives, puis où elles partent. */
export function resumeNotifications(prefs = PREFERENCES_DEFAUT) {
  const p = { ...PREFERENCES_DEFAUT, ...(prefs || {}) };
  const noms = { devis: "devis", chantier: "chantier", messages: "messages", paiements: "paiements" };
  const actives = FAMILLES_NOTIFICATIONS.filter((f) => p[f.cle] !== false).map((f) => noms[f.cle]);
  if (!actives.length) return "dans Koji seulement";
  return `${actives.join(", ")} · ${p.email ? "téléphone et e-mail" : "téléphone"}`;
}

/** Modification envoyée par le particulier : seulement les six réglages
 *  connus, en vrai/faux. { changements } ou { erreur }. */
export function lireModification(body = {}) {
  const source = body && typeof body.notifications === "object" && body.notifications ? body.notifications : body || {};
  const changements = {};
  for (const cle of CLES) {
    if (!(cle in source)) continue;
    if (typeof source[cle] !== "boolean") return { erreur: `Réglage « ${cle} » invalide.` };
    changements[cle] = source[cle];
  }
  if (!Object.keys(changements).length) return { erreur: "Aucun réglage à modifier." };
  return { changements };
}

/** Ce qui part hors de Koji pour cette notification : { push, email }. */
export function envoisPour(notif = {}, prefs = PREFERENCES_DEFAUT) {
  const famille = familleDuType(notif.type);
  if (!famille) return { push: false, email: false };
  // Urgence : l'artisan qui accepte, son arrivée… toujours sur le
  // téléphone (comme avant), jamais par e-mail (trop lent pour servir).
  if (famille === "urgence") return { push: true, email: false };
  const active = prefs[famille] !== false;
  return { push: active, email: active && prefs.email === true };
}

// L'action principale de la notification (le bouton de son détail). Un
// message vient d'arriver : son fil existe.
function actionPrincipale(n = {}) {
  const fils = n.type === "radar.message" && n.offerId && n.entrepriseUserId ? new Set([cleFil(n.offerId, n.entrepriseUserId)]) : new Set();
  return actionsNotification(n, fils).principale;
}

/** Lien de l'espace Koji Client que la notification ouvre. */
export const lienNotification = (n = {}) => actionPrincipale(n).lien;

const court = (t, max) => {
  const s = String(t || "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};

export const CONTENU_MASQUE = Object.freeze({ titre: "Koji", texte: "Vous avez une nouvelle notification." });

/** Titre et texte de la notification du téléphone. Contenu masqué : rien
 *  du projet, de l'entreprise ni des montants n'apparaît sur l'écran
 *  verrouillé ; la notification ouvre quand même le bon écran. */
export function contenuPush(n = {}, prefs = PREFERENCES_DEFAUT) {
  if (prefs.masquerContenu) return { ...CONTENU_MASQUE };
  return { titre: court(n.title || "Koji", 80), texte: court(n.message || n.texte || "", 160) };
}

/** Données jointes au push : l'app ouvre `lien` quand on touche la
 *  notification. Des chaînes seulement (FCM). */
export function donneesPush(n = {}) {
  return { type: String(n.type || ""), lien: lienNotification(n), notificationId: String(n.id || "") };
}

const echapper = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Prénom pour « Bonjour … » : celui du profil, sinon le nom du compte. */
function prenomDe(user = {}) {
  return String(user.personal?.firstName || user.name || "").trim().split(/\s+/)[0] || "";
}

/** E-mail « Par e-mail aussi » : court, en français, le lien vers Koji et
 *  la façon de l'arrêter. { subject, text, html }. */
export function emailNotification(n = {}, user = {}, { site = "https://getkoji.io" } = {}) {
  const base = String(site || "https://getkoji.io").replace(/\/+$/, "");
  const action = actionPrincipale(n);
  const lien = `${base}${action.lien}`;
  const reglages = `${base}/client/parametres`;
  const prenom = prenomDe(user);
  const titre = court(n.title || "Nouvelle notification", 120);
  const corps = String(n.texte || n.message || "").trim();
  const bouton = action.libelle || "Ouvrir dans Koji";
  const pourquoi = "Vous recevez cet e-mail parce que « Par e-mail aussi » est activé dans Koji, Paramètres › Notifications.";
  const text = [
    `Bonjour${prenom ? ` ${prenom}` : ""},`,
    "",
    titre,
    corps,
    "",
    `${bouton} : ${lien}`,
    "",
    pourquoi,
    `Pour ne plus les recevoir : ${reglages}`
  ].filter((l, i, t) => !(l === "" && t[i - 1] === "")).join("\n");
  const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#F8F6F1;font-family:'DM Sans',Arial,sans-serif;color:#101529">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px">
    <tr><td align="center">
      <table width="480" cellpadding="0" cellspacing="0" style="background:#FFFFFF;border:1px solid #E6E2DA">
        <tr><td style="background:#101529;padding:22px 32px">
          <span style="font-size:18px;font-weight:700;color:#E7D8C5;letter-spacing:4px">KOJI</span>
        </td></tr>
        <tr><td style="padding:32px 32px 28px">
          <p style="margin:0 0 12px;line-height:1.6">Bonjour${prenom ? ` ${echapper(prenom)}` : ""},</p>
          <h1 style="margin:0 0 12px;font-family:'Shippori Mincho',Georgia,serif;font-size:20px;font-weight:600;color:#101529">${echapper(titre)}</h1>
          ${corps ? `<p style="margin:0 0 20px;line-height:1.6">${echapper(corps)}</p>` : ""}
          <a href="${echapper(lien)}" style="display:inline-block;background:#101529;color:#FFFFFF;text-decoration:none;padding:12px 24px;font-weight:600;font-size:14px">${echapper(bouton)}</a>
          <p style="margin:24px 0 0;color:#6B6A66;font-size:12px;line-height:1.6">${echapper(pourquoi)} <a href="${echapper(reglages)}" style="color:#6B6A66">Ne plus recevoir ces e-mails</a>.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  return { subject: `Koji · ${titre}`, text, html };
}

// Une notification toute neuve (moins de 10 minutes) qui n'est pas encore
// passée par l'envoi hors de Koji.
const FRAICHEUR_MS = 10 * 60 * 1000;

/**
 * Notifications du particulier à envoyer hors de Koji, juste avant
 * l'écriture de la base. Marque chacune (`horsKoji`) pour qu'elle ne parte
 * qu'une fois, même si la base est réécrite ensuite. Renvoie la liste des
 * envois [{ notification, user, prefs, push, email }] ; rien n'est envoyé ici.
 */
export function envoisAPreparer(db = {}, maintenant = new Date().toISOString()) {
  const t = Date.parse(maintenant);
  const users = Array.isArray(db.users) ? db.users : [];
  const envois = [];
  for (const n of (Array.isArray(db.notifications) ? db.notifications : []).slice(0, 25)) {
    if (!n || n.horsKoji || n.accountType !== "particulier" || !n.userId) continue;
    if (!(t - Date.parse(n.createdAt || 0) < FRAICHEUR_MS)) continue;
    const user = users.find((u) => u && u.id === n.userId && u.accountType === "particulier") || null;
    const prefs = preferencesNotifications(user || {});
    // Rien hors de Koji de la part d'une entreprise bloquée (lib/blocages.js,
    // d'un côté ou de l'autre) : la notification reste masquée dans Koji.
    const bloquee = Boolean(n.entrepriseUserId) && paireBloquee(db, n.userId, n.entrepriseUserId);
    const { push, email } = bloquee ? { push: false, email: false } : envoisPour(n, prefs);
    const adresse = email && user && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(user.email || "").trim());
    n.horsKoji = { push, email: Boolean(adresse), le: maintenant };
    if (push || adresse) envois.push({ notification: n, user, prefs, push, email: Boolean(adresse) });
  }
  return envois;
}
