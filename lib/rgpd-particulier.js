// Droits RGPD d'un particulier (app Koji et espace Koji du site) : export de
// ses données (art. 20) et suppression définitive de son compte (art. 17),
// faite depuis le back-office (admin.getkoji.io, page « Suppressions »).
//
// Règles pures, sans accès au stockage : l'appelant lit la base, les devis
// Supabase, les urgences, etc., et passe tout en paramètres. Testées dans
// tests/unit/rgpd-particulier.test.js avec des données inventées.
//
// Où vivent les données d'un particulier :
// - compte du site : db.users (accountType "particulier"), relié au compte
//   de l'app (Supabase Auth) par supabaseUserId (lib/lien-compte-app.js) ;
// - demandes du Radar : db.chantierOffres (userId), leurs messages
//   db.chantierOffreMessages (offerId), paiements db.chantierPaiements ;
// - notifications db.notifications (userId), conversation Radar
//   db.radarConversations (userId), blocages db.blocages, codes de connexion
//   db.particulierCodes, urgences (table urgences ou db.urgences, clientId) ;
// - avis db.avis (clientId), réserves signalées par le client db.reserves
//   (source "client", sur les chantiers de ses devis) ;
// - devis qui lui sont adressés : table quotes, au compte de l'entreprise.
//
// Ce qui est GARDÉ à la suppression : les devis et factures des entreprises
// (obligation de conservation, 10 ans), le dossier de leurs chantiers
// (réserves, photos, alertes, notes, visites), leurs fiches contact, les
// paiements (pièces comptables) et les positions des entreprises. Le code ne
// prévoit aucune anonymisation des devis côté entreprise : ils restent tels
// quels.

const s = (v) => String(v ?? "");
const norm = (v) => s(v).trim().toLowerCase();
const chiffres = (v) => s(v).replace(/\D/g, "");
// Numéro comparable : « +33 6 11… », « 0033 6… » et « 06 11… » donnent le même.
const numero = (v) => {
  const c = chiffres(v);
  return c.length >= 9 ? c.slice(-9) : "";
};

/** Remplace l'identifiant d'un compte supprimé dans ce qui est gardé. */
export const ID_SUPPRIME = "compte-supprime";
export const ETAT_SUPPRIME = "supprime";
export const NOM_SUPPRIME = "Client Koji (compte supprimé)";

const SECRETS = [
  "password", "passwordHash", "passwordSalt", "temporaryPassword",
  "portalPasswordHash", "portalPasswordSalt",
  "signatureAccessPassword", "signatureAccessPasswordHash", "signatureAccessPasswordSalt",
  "activationToken", "activationExpiresAt", "resetPasswordToken", "resetPasswordExpiresAt",
  "resetToken", "resetExpiresAt"
];

export function sansSecrets(record) {
  if (!record || typeof record !== "object") return record;
  const copie = { ...record };
  for (const cle of SECRETS) delete copie[cle];
  return copie;
}

const estParticulier = (u) => Boolean(u) && u.accountType === "particulier";
const liste = (v) => (Array.isArray(v) ? v : []);

// --- La demande de suppression ------------------------------------------------

/** Demande venue de l'app Koji ou de l'espace particulier du site. */
export function estDemandeParticulier(d = {}) {
  if (s(d.sessionKind) === "particulier") return true;
  if (s(d.sessionKind) === "ouvrier") return false;
  return ["particulier", "client", "portal"].includes(norm(d.accountType));
}

export const demandeTraitee = (d = {}) => [ETAT_SUPPRIME, "traite", "traitee", "refuse"].includes(norm(d.status));

/**
 * Identifiants à enregistrer avec la demande, tirés de la SESSION VÉRIFIÉE
 * (jamais d'un identifiant envoyé par le navigateur) : le compte particulier
 * du site et le compte de l'app. L'app Koji envoie sa session Supabase, que
 * le site classe « entreprise » : le compte du site est alors celui qui lui
 * est relié.
 */
export function idsDuDemandeur(session, users = []) {
  const vide = { particulierSiteId: "", supabaseUserId: "" };
  if (!session?.id) return vide;
  if (session.kind === "particulier") {
    const u = liste(users).find((x) => estParticulier(x) && x.id === session.id);
    return { particulierSiteId: s(session.id), supabaseUserId: s(u?.supabaseUserId) };
  }
  if (session.kind === "entreprise") {
    const u = liste(users).find((x) => estParticulier(x) && x.supabaseUserId === session.id);
    return { particulierSiteId: s(u?.id), supabaseUserId: s(session.id) };
  }
  return vide;
}

/**
 * Les comptes visés par une demande : compte du site (objet ou null) et
 * identifiant du compte de l'app. Les demandes enregistrées avant l'ajout de
 * particulierSiteId sont résolues de la même façon à partir de la session
 * enregistrée (userId + sessionKind, vérifiés à l'époque). Jamais par
 * l'adresse e-mail seule.
 */
export function comptesDeLaDemande(demande = {}, users = []) {
  const derives = idsDuDemandeur({ kind: demande.sessionKind, id: demande.userId }, users);
  const siteId = s(demande.particulierSiteId) || derives.particulierSiteId;
  const supabaseUserId = s(demande.supabaseUserId) || derives.supabaseUserId;
  const particuliers = liste(users).filter(estParticulier);
  const site = (siteId && particuliers.find((u) => u.id === siteId))
    || (supabaseUserId && particuliers.find((u) => u.supabaseUserId === supabaseUserId))
    || null;
  return { site, siteId: s(site?.id), supabaseUserId: supabaseUserId || s(site?.supabaseUserId) };
}

/**
 * Le compte de l'app (Supabase) peut-il être supprimé ? Jamais un compte qui
 * a une activité d'entreprise (devis, chantiers, abonnement, raison
 * sociale) : un même compte peut servir dans Koji Pro et dans Koji.
 */
export function decisionCompteApp({ supabaseUserId = "", ligne = null, nbDevis = 0, nbChantiers = 0 } = {}) {
  if (!supabaseUserId) return { action: "aucun", raison: "Aucun compte de l'app relié." };
  if (nbDevis > 0 || nbChantiers > 0) {
    return { action: "garder", raison: `Ce compte de l'app a une activité d'entreprise (${nbDevis} devis, ${nbChantiers} chantiers) : à traiter à la main.` };
  }
  const info = (ligne && typeof ligne.business_info === "object" && ligne.business_info) || {};
  if (["active", "trialing", "past_due"].includes(norm(ligne?.subscription_status))) {
    return { action: "garder", raison: "Ce compte de l'app a un abonnement Koji Pro : à traiter à la main." };
  }
  if (s(info.raisonSociale).trim() || s(info.siret).trim() || (info._accountType && info._accountType !== "particulier")) {
    return { action: "garder", raison: "Ce compte de l'app porte une fiche entreprise : à traiter à la main." };
  }
  return { action: "supprimer", raison: ligne ? "Compte de l'app Koji sans activité d'entreprise." : "Compte de connexion seul (pas de profil)." };
}

/**
 * Les devis qui lui sont adressés (gardés par les entreprises) et ses
 * expertises Koji (estimations internes, au compte Koji, posées à son nom
 * par clientPortalUserId). Un devis interne retrouvé seulement par l'adresse
 * n'entre dans aucune des deux listes.
 */
export function separerDevis(devis = [], siteId = "") {
  const tous = liste(devis);
  return {
    devis: tous.filter((q) => !q.internalOnly),
    expertises: tous.filter((q) => q.internalOnly && siteId && s(q.clientPortalUserId) === s(siteId))
  };
}

/** Fichiers stockés à effacer : seulement sous le dossier du particulier. */
export function cheminsAEffacer(d) {
  const prefixe = `urgences/${d.siteId}/`;
  if (!d.siteId) return [];
  return [...new Set((d.urgences || []).map((u) => s(u.photo)).filter((p) => p.startsWith(prefixe) && !p.includes("..")))];
}

// --- Ce qui appartient au particulier -------------------------------------------

/**
 * Rassemble ce qui concerne le particulier dans la base du site.
 * externes : { devis (déjà filtrés : ceux qui lui sont adressés), urgences,
 *              email, telephone }.
 */
export function donneesDuParticulier(db = {}, siteId = "", { supabaseUserId = "", devis = [], urgences = null, email = "", telephone = "" } = {}) {
  const id = s(siteId);
  const appId = s(supabaseUserId);
  const pour = (x) => Boolean(id) && s(x) === id;
  const offres = liste(db.chantierOffres).filter((o) => pour(o.userId));
  const offreIds = new Set(offres.map((o) => s(o.id)));
  const devisClient = liste(devis);
  const projetIds = new Set(devisClient.map((d) => s(d.projectId)).filter(Boolean));
  const reserves = liste(db.reserves).filter((r) => s(r.source) === "client" && projetIds.has(s(r.projectId)));
  const reserveIds = new Set(reserves.map((r) => s(r.id)));
  const mail = norm(email);
  const tel = numero(telephone);
  const codes = Object.entries(db.particulierCodes && typeof db.particulierCodes === "object" ? db.particulierCodes : {})
    .filter(([, v]) => pour(v?.userId))
    .map(([cle]) => cle);

  return {
    siteId: id,
    supabaseUserId: appId,
    offres,
    messages: liste(db.chantierOffreMessages).filter((m) => offreIds.has(s(m.offerId)) || pour(m.particulierUserId)),
    positions: liste(db.chantierPositionnements).filter((p) => offreIds.has(s(p.offerId))),
    paiements: liste(db.chantierPaiements).filter((p) => offreIds.has(s(p.offerId)) || pour(p.particulierUserId)),
    visites: liste(db.chantierVisites).filter((v) => offreIds.has(s(v.offerId))),
    // Les notifications de l'app peuvent porter l'identifiant Supabase ;
    // seulement celles marquées « particulier » (le même identifiant sert
    // aux notifications d'une entreprise).
    notifications: liste(db.notifications).filter((n) => pour(n.userId) || (appId && s(n.userId) === appId && s(n.accountType) === "particulier")),
    conversationsRadar: liste(db.radarConversations).filter((c) => pour(c.userId)),
    blocages: liste(db.blocages).filter((b) => pour(b.particulierUserId)),
    codes,
    urgences: liste(urgences ?? db.urgences).filter((u) => pour(u.clientId)),
    avis: liste(db.avis).filter((a) => pour(a.clientId)),
    reserves,
    photosReserves: liste(db.chantierPhotos).filter((p) => reserveIds.has(s(p.reserveId))),
    alertesClient: liste(db.urgentAlerts).filter((a) => s(a.source) === "client" && projetIds.has(s(a.projectId))),
    notesClient: liste(db.projectDocuments).filter((d) => s(d.source) === "client" && projetIds.has(s(d.projectId))),
    signalements: liste(db.technicalReports).filter((r) => (pour(r.userId) && s(r.sessionKind) === "particulier") || (appId && s(r.userId) === appId && estDemandeParticulier(r))),
    contacts: liste(db.contacts).filter((c) => pour(c.linkedUserId)),
    historique: liste(db.history).filter((h) => pour(h.userId) || pour(h.entityId) || pour(h.meta?.clientUserId) || offreIds.has(s(h.entityId))),
    courriers: liste(db.mailOutbox).filter((m) => mail && norm(m.to) === mail),
    sms: liste(db.smsOutbox).filter((m) => tel && numero(m.to) === tel),
    devis: devisClient
  };
}

// --- Photos ----------------------------------------------------------------------

/**
 * Photos du particulier, en liens (jamais le fichier) : URL publique telle
 * quelle, chemin de stockage (à signer par l'appelant), ou photo incluse
 * dans la demande (enregistrée dans la demande elle-même).
 */
export function photosDuParticulier(d) {
  const photos = [];
  for (const o of d.offres || []) {
    liste(o.photos).forEach((p, i) => {
      const v = s(typeof p === "object" && p ? p.url || p.path : p);
      if (/^https?:\/\//i.test(v)) photos.push({ source: "demande", refId: s(o.id), numero: i + 1, lien: v });
      else if (v.startsWith("data:")) photos.push({ source: "demande", refId: s(o.id), numero: i + 1, incluse: true });
      else if (v) photos.push({ source: "demande", refId: s(o.id), numero: i + 1, chemin: v });
    });
  }
  for (const u of d.urgences || []) {
    if (s(u.photo)) photos.push({ source: "urgence", refId: s(u.id), numero: 1, chemin: s(u.photo) });
  }
  for (const p of d.photosReserves || []) {
    if (s(p.path)) photos.push({ source: "réserve", refId: s(p.reserveId), numero: 1, chemin: s(p.path) });
  }
  return photos;
}

// --- Export (art. 20) ----------------------------------------------------------------

// Nom d'une entreprise tel que le particulier l'a vu (instantané des
// messages ou des positions), même règle que lib/blocages.js.
function nomEntrepriseVu(db, entrepriseUserId) {
  const sources = [...liste(db.chantierOffreMessages), ...liste(db.chantierPositionnements)]
    .filter((m) => s(m.entrepriseUserId) === s(entrepriseUserId) && m.entrepriseSnapshot?.raisonSociale);
  return s(sources.at(-1)?.entrepriseSnapshot?.raisonSociale).trim() || "Entreprise";
}

/**
 * Blocages pour l'export : seulement ceux que le particulier a posés, avec
 * le nom de l'entreprise (pas son identifiant). Ceux posés par une
 * entreprise ne sortent pas : la personne bloquée n'en est jamais prévenue
 * (lib/blocages.js).
 */
export function blocagesPourExport(db, blocages = []) {
  return liste(blocages)
    .filter((b) => s(b.par) === "particulier")
    .map((b) => ({ entreprise: nomEntrepriseVu(db, b.entrepriseUserId), depuisLaDemande: b.offerId || null, le: b.le || "" }));
}

const sansPropositions = (u) => {
  const { propositions, ...reste } = u || {};
  return reste;
};

/**
 * Le fichier « Télécharger mes données » d'un particulier.
 * externes : { devis, expertises, urgences, brouillons, conversationsIa,
 * photos (liens signés, sinon photosDuParticulier), supabaseUserId }.
 */
export function exportParticulier(db = {}, user = null, externes = {}) {
  const d = donneesDuParticulier(db, user?.id, {
    supabaseUserId: externes.supabaseUserId || user?.supabaseUserId,
    devis: externes.devis,
    urgences: externes.urgences,
    email: user?.email
  });
  return {
    accountType: "particulier",
    profil: sansSecrets(user),
    offresRadarDesChantiers: d.offres,
    messages: d.messages,
    paiements: d.paiements,
    notifications: d.notifications,
    devis: d.devis.map(sansSecrets),
    expertisesKoji: liste(externes.expertises).map(sansSecrets),
    avis: d.avis,
    reserves: d.reserves,
    alertesEnvoyees: d.alertesClient,
    notesEnvoyees: d.notesClient,
    urgences: d.urgences.map(sansPropositions),
    conversationsRadar: d.conversationsRadar,
    brouillonsRadar: liste(externes.brouillons),
    conversationsAssistant: liste(externes.conversationsIa),
    entreprisesBloquees: blocagesPourExport(db, d.blocages),
    photos: liste(externes.photos ?? photosDuParticulier(d)),
    aSavoir: [
      "Les photos sont données en liens : un lien signé reste valable 7 jours ; une photo « incluse » est enregistrée dans la demande elle-même (offresRadarDesChantiers).",
      "Les devis sont ceux que les entreprises vous ont adressés ; ils restent aussi chez elles."
    ]
  };
}

// --- Suppression (art. 17) -------------------------------------------------------------

const ligneBilan = (cle, libelle, nombre, detail = "") => ({ cle, libelle, nombre, detail });
const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;

/**
 * Ce que la suppression va faire, pour l'afficher avant de confirmer.
 * externes : { expertises, conversationsIa, brouillons (lignes Supabase),
 *              compteApp (decisionCompteApp), stockage (chemins à effacer) }.
 */
export function planSuppression(d, { site = null, expertises = [], conversationsIa = [], brouillons = [], compteApp = { action: "aucun" }, stockage = [] } = {}) {
  const supprime = [
    site ? ligneBilan("compte", "Compte Koji du site (profil, connexion, accès aux devis)", 1, [site.name, site.email].filter(Boolean).join(" · ")) : null,
    ligneBilan("demandes", "Demandes du Radar (contenu, adresse, photos, description)", d.offres.length, "vidées puis retirées ; il reste une coquille sans aucune donnée personnelle pour que les entreprises positionnées gardent leurs jetons et leurs devis"),
    ligneBilan("messages", "Messages échangés sur ces demandes", d.messages.length, "des deux côtés du fil"),
    ligneBilan("notifications", "Notifications", d.notifications.length),
    ligneBilan("conversationsRadar", "Conversations avec l'assistant Radar (site)", d.conversationsRadar.length),
    ligneBilan("conversationsIa", "Conversations avec les assistants (journal)", liste(conversationsIa).length),
    ligneBilan("brouillons", "Brouillons de demande", liste(brouillons).length),
    ligneBilan("expertises", "Expertises Koji (estimations internes de ses projets)", liste(expertises).length),
    ligneBilan("avis", "Avis donnés aux entreprises", d.avis.length),
    ligneBilan("blocages", "Blocages (posés par lui ou par une entreprise contre lui)", d.blocages.length),
    ligneBilan("codes", "Codes de connexion en cours", d.codes.length),
    ligneBilan("courriers", "E-mails et SMS en file d'envoi", d.courriers.length + d.sms.length),
    ligneBilan("stockage", "Photos stockées (urgences)", liste(stockage).length),
    compteApp.action === "supprimer" ? ligneBilan("compteApp", "Compte de l'app Koji (connexion Apple, Google ou e-mail, profil, appareils)", 1, compteApp.raison) : null
  ].filter((l) => l && l.nombre > 0);

  const anonymise = [
    ligneBilan("urgences", "Urgences (nom, téléphone, adresse, photo effacés)", d.urgences.length, "l'urgence reste pour l'artisan qui l'a traitée"),
    ligneBilan("reserves", "Réserves signalées après réception", d.reserves.length, "nom remplacé ; la réserve reste dans le dossier du chantier (garantie de parfait achèvement)"),
    ligneBilan("paiements", "Échéances de paiement", d.paiements.length, "pièces comptables gardées, lien vers le compte retiré"),
    ligneBilan("signalements", "Signalements et messages au support", d.signalements.length, "nom et e-mail retirés"),
    ligneBilan("contacts", "Fiches contact chez les entreprises", d.contacts.length, "gardées par l'entreprise (ses clients), seul le lien vers le compte est retiré"),
    ligneBilan("historique", "Lignes du journal technique", d.historique.length, "libellé et détails effacés")
  ].filter((l) => l.nombre > 0);

  const garde = [
    ligneBilan("devis", "Devis et factures que les entreprises lui ont adressés", d.devis.length, "gardés tels quels chez chaque entreprise (obligation légale de conservation) ; le code ne prévoit pas de les anonymiser"),
    ligneBilan("positions", "Positions des entreprises sur ses demandes", d.positions.length, "jetons et historique des entreprises"),
    ligneBilan("visites", "Visites techniques faites par les entreprises", d.visites.length, "dossier de l'entreprise"),
    ligneBilan("dossierChantier", "Photos, alertes et notes du dossier de chantier", d.photosReserves.length + d.alertesClient.length + d.notesClient.length, "dossier de l'entreprise")
  ].filter((l) => l.nombre > 0);
  if (compteApp.action === "garder") garde.push(ligneBilan("compteApp", "Compte de l'app (Supabase)", 1, compteApp.raison));

  const bloquants = [];
  if (!site && compteApp.action !== "supprimer") bloquants.push("Aucun compte Koji du site ni compte de l'app supprimable n'a été retrouvé pour cette demande.");
  return { supprime, anonymise, garde, bloquants };
}

/** Une urgence sans ce qui identifie le particulier. */
export function anonymiserUrgence(u, maintenant = new Date().toISOString()) {
  return {
    ...u,
    clientId: ID_SUPPRIME,
    nomClient: NOM_SUPPRIME,
    email: "",
    telephone: "",
    adresse: "",
    complement: "",
    lat: null,
    lon: null,
    photo: "",
    anonymiseeLe: maintenant
  };
}

/**
 * Applique la suppression à la base du site (db modifiée sur place).
 * Renvoie le nombre d'éléments traités par catégorie.
 */
export function appliquerSuppression(db, d, { maintenant = new Date().toISOString() } = {}) {
  const id = d.siteId;
  const ensemble = (xs) => new Set(xs.map((x) => s(x.id)));
  const offreIds = ensemble(d.offres);
  const messageIds = ensemble(d.messages);
  const notifIds = ensemble(d.notifications);
  const bilan = {};

  if (id) {
    const avant = liste(db.users).length;
    db.users = liste(db.users).filter((u) => !(estParticulier(u) && u.id === id));
    bilan.compte = avant - db.users.length;
  }

  db.chantierOffres = liste(db.chantierOffres).map((o) => (offreIds.has(s(o.id))
    ? {
        id: o.id, userId: ID_SUPPRIME, metier: o.metier || "", status: "Supprimee",
        clientName: NOM_SUPPRIME, clientEmail: "", clientPhone: "", photos: [], description: "Demande supprimée à la demande du client.",
        ouvrages: [], conseilsSelectionnes: [], address: "", city: "", postalCode: "", budget: "", lat: null, lon: null,
        expertiseId: "", createdAt: o.createdAt, publishedAt: o.publishedAt || "", updatedAt: maintenant, supprimeeLe: maintenant
      }
    : o));
  bilan.demandes = offreIds.size;

  db.chantierOffreMessages = liste(db.chantierOffreMessages).filter((m) => !messageIds.has(s(m.id)));
  bilan.messages = messageIds.size;
  db.notifications = liste(db.notifications).filter((n) => !notifIds.has(s(n.id)));
  bilan.notifications = notifIds.size;

  const sans = (cleDb, xs) => {
    const ids = ensemble(xs);
    if (Array.isArray(db[cleDb])) db[cleDb] = db[cleDb].filter((x) => !ids.has(s(x.id)));
    return ids.size;
  };
  bilan.conversationsRadar = sans("radarConversations", d.conversationsRadar);
  bilan.avis = sans("avis", d.avis);
  bilan.blocages = sans("blocages", d.blocages);
  bilan.courriers = sans("mailOutbox", d.courriers) + sans("smsOutbox", d.sms);

  if (d.codes.length && db.particulierCodes && typeof db.particulierCodes === "object") {
    for (const cle of d.codes) delete db.particulierCodes[cle];
  }
  bilan.codes = d.codes.length;

  // Urgences encore dans le bloc (sans la table urgences).
  const urgIds = ensemble(d.urgences);
  if (Array.isArray(db.urgences)) db.urgences = db.urgences.map((u) => (urgIds.has(s(u.id)) ? anonymiserUrgence(u, maintenant) : u));
  bilan.urgences = urgIds.size;

  const resIds = ensemble(d.reserves);
  db.reserves = liste(db.reserves).map((r) => (resIds.has(s(r.id)) ? { ...r, signaleePar: "Client" } : r));
  bilan.reserves = resIds.size;

  const paiIds = ensemble(d.paiements);
  db.chantierPaiements = liste(db.chantierPaiements).map((p) => (paiIds.has(s(p.id)) ? { ...p, particulierUserId: ID_SUPPRIME } : p));
  bilan.paiements = paiIds.size;

  const sigIds = ensemble(d.signalements);
  db.technicalReports = liste(db.technicalReports).map((r) => (sigIds.has(s(r.id)) ? { ...r, userId: ID_SUPPRIME, reporterName: "", reporterEmail: "", reporterCompany: "" } : r));
  bilan.signalements = sigIds.size;

  const conIds = ensemble(d.contacts);
  db.contacts = liste(db.contacts).map((c) => (conIds.has(s(c.id)) ? { ...c, linkedUserId: "" } : c));
  bilan.contacts = conIds.size;

  const hisIds = ensemble(d.historique);
  db.history = liste(db.history).map((h) => (hisIds.has(s(h.id))
    ? { ...h, userId: s(h.userId) === id ? ID_SUPPRIME : h.userId, entityId: s(h.entityId) === id ? ID_SUPPRIME : h.entityId, label: "Données d'un compte particulier effacées (RGPD)", meta: {} }
    : h));
  bilan.historique = hisIds.size;
  return bilan;
}

/** La demande, marquée traitée : date, administrateur, bilan. */
export function marquerDemandeTraitee(demande, { par = "", maintenant = new Date().toISOString(), bilan = {}, erreurs = [] } = {}) {
  return {
    ...demande,
    status: ETAT_SUPPRIME,
    traiteeLe: maintenant,
    traiteePar: s(par).slice(0, 200),
    bilan,
    erreurs: liste(erreurs).map((e) => s(e).slice(0, 300))
  };
}

/** Résumé lisible d'un bilan (journal du back-office). */
export function resumeBilan(bilan = {}) {
  const parties = [
    bilan.compte ? "compte du site" : "",
    bilan.compteApp ? "compte de l'app" : "",
    bilan.demandes ? pluriel(bilan.demandes, "demande", "demandes") : "",
    bilan.messages ? pluriel(bilan.messages, "message", "messages") : "",
    bilan.notifications ? pluriel(bilan.notifications, "notification", "notifications") : "",
    bilan.avis ? pluriel(bilan.avis, "avis", "avis") : "",
    bilan.urgences ? pluriel(bilan.urgences, "urgence anonymisée", "urgences anonymisées") : "",
    bilan.photos ? pluriel(bilan.photos, "photo", "photos") : ""
  ].filter(Boolean);
  return parties.join(", ") || "rien à effacer";
}
