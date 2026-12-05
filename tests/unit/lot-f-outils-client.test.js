const assert = require("assert");
const fs = require("fs");
const path = require("path");

// Lot F de la mise en conformité (audit du 1er déc. 2026, outils du
// particulier) : règles pures seulement, rien ne part sur le réseau.

const { alerteChantier, reserveDuClient, signalementPossible, typeSignalement, TYPES_SIGNALEMENT } = require("../../lib/signalement-chantier");
const { reservesNonLevees } = require("../../lib/reserves");
const {
  notifPhotoApres,
  notifReserveRecue,
  notifDossierRemis,
  notifAvisDemande,
  notifDevisExpiration,
  devisAPrevenirExpiration
} = require("../../lib/notifications-particulier");
const { familleDuType, envoisPour, resumeNotifications, PREFERENCES_DEFAUT, FAMILLES_NOTIFICATIONS } = require("../../lib/notifications-particulier-envoi");
const { estPourClient, actionsNotification, titreCourt, iconeNotification } = require("../../lib/notifications-client");
const { compteClient } = require("../../lib/compte-client-navigateur");
const { vueChantier } = require("../../lib/chantier-client");

const racine = path.join(__dirname, "..", "..");
const lire = (f) => fs.readFileSync(path.join(racine, f), "utf8");

const devis = {
  id: "q_41",
  projectId: "p_7",
  userId: "ent-1",
  quoteNumber: "KJ-2026-041",
  totalTtc: 5798.54,
  company: { name: "ABL Expert Renov" },
  project: "Salle de bain"
};

describe("Lot F · « Signaler quelque chose » pendant les travaux (n° 17)", () => {
  it("avant la réception : toujours possible, comme une réserve proposée", () => {
    assert.deepStrictEqual(signalementPossible({ receptionLe: "" }), { pendantTravaux: true });
    assert.deepStrictEqual(signalementPossible({ receptionLe: "2026-12-04", finGarantie: "2027-12-04", aujourdhui: "2027-01-10" }), { pendantTravaux: false });
    assert.match(signalementPossible({ receptionLe: "2026-12-04", finGarantie: "2027-12-04", aujourdhui: "2028-01-10" }).erreur, /garantie de parfait achèvement est terminée/);
  });

  it("la réserve du client : proposée, numérotée, lieu tiré des ouvrages, type gardé", () => {
    const r = reserveDuClient({
      chantier: { id: "p_7", user_id: "ent-1" },
      reservesDuChantier: [{ numero: "R1" }, { numero: "R4" }],
      titre: "  Joint de la douche abîmé ",
      type: "fuite",
      ouvrages: ["Pose faïence", "Receveur"],
      auteur: "Sophie L.",
      pendantTravaux: true,
      maintenant: "2026-11-20T09:00:00.000Z",
      id: "res-1"
    });
    assert.strictEqual(r.numero, "R5");
    assert.strictEqual(r.statut, "proposee");
    assert.strictEqual(r.source, "client");
    assert.strictEqual(r.titre, "Joint de la douche abîmé");
    assert.strictEqual(r.lieu, "Pose faïence, Receveur");
    assert.strictEqual(r.type, "fuite");
    assert.strictEqual(r.pendantTravaux, true);
    assert.strictEqual(r.userId, "ent-1");
    // Type inconnu : « autre », non enregistré.
    const autre = reserveDuClient({ chantier: { id: "p", user_id: "u" }, titre: "x", type: "piratage", id: "r" });
    assert.strictEqual(autre.type, undefined);
    assert.strictEqual(typeSignalement("piratage"), "autre");
    assert.strictEqual(TYPES_SIGNALEMENT.length, 5);
  });

  it("l'alerte de l'entreprise garde sa forme (cloche Koji Pro) et pointe la réserve", () => {
    const { alert, notification, historique } = alerteChantier({ companyUserId: "ent-1", senderName: "Sophie", type: "fuite", message: "Fuite sous l'évier", projectId: "p_7", projectTitle: "Salle de bain", quoteId: "q_41", taskIds: ["t1"], taskLabels: ["Plomberie"], reserveId: "res-1", maintenant: "2026-11-20T09:00:00.000Z", suffixe: "abcd" });
    assert.strictEqual(alert.id, `ua-${Date.parse("2026-11-20T09:00:00.000Z")}-abcd`);
    assert.strictEqual(alert.reserveId, "res-1");
    assert.strictEqual(alert.status, "active");
    assert.strictEqual(notification.type, "urgent.alert");
    assert.strictEqual(notification.title, "🚨 Fuite — Salle de bain");
    assert.strictEqual(notification.message, "Sophie (client) : Fuite sous l'évier");
    assert.strictEqual(notification.actionUrl, "/chantiers?project=p_7");
    assert.strictEqual(historique.entityId, alert.id);
  });

  it("un signalement pendant les travaux non accepté ne va pas au procès-verbal", () => {
    const ouvertes = reservesNonLevees([
      { numero: "R1", statut: "a_faire" },
      { numero: "R2", statut: "proposee", pendantTravaux: true },
      { numero: "R3", statut: "proposee" },
      { numero: "R4", statut: "levee" }
    ]).map((r) => r.numero);
    assert.deepStrictEqual(ouvertes, ["R1", "R3"]);
  });

  it("le sous-titre du chantier reprend la maquette, et la route accepte avant la réception", () => {
    const vue = vueChantier({ ...devis, status: "Signe", signedAt: "2026-11-03T09:00:00.000Z", tasks: [] }, { maintenant: "2026-11-20T09:00:00.000Z" });
    assert.strictEqual(vue.signaler.mode, "alerte");
    assert.strictEqual(vue.signaler.sousTitre, "photo et message · l'entreprise vous répond, cela devient une réserve si besoin");
    const route = lire("app/api/client/reserves/route.js");
    assert.ok(!route.includes("Signaler un souci"), "le libellé inexistant a disparu");
    assert.ok(route.includes("signalementPossible"));
    const page = lire("app/client/chantier/[id]/page.jsx");
    assert.ok(page.includes('fetch("/api/client/reserves"'), "le site envoie une réserve proposée");
    assert.ok(!page.includes('"/api/urgent-alerts"'));
  });
});

describe("Lot F · notifications manquantes (n° 45)", () => {
  it("photo « après », signalement pris en compte, dossier remis, avis demandé, devis bientôt expiré", () => {
    const photo = notifPhotoApres({ lot: "Carrelage", projectId: "p_7" }, devis);
    assert.strictEqual(photo.type, "photo.apres");
    assert.strictEqual(photo.actionUrl, "/client/chantier/q_41?onglet=chantier");
    assert.match(photo.texte, /photo « après » de l'étape Carrelage/);

    const recue = notifReserveRecue({ numero: "R2", titre: "Joint", pourLe: "2026-11-28", projectId: "p_7" }, devis);
    assert.strictEqual(recue.type, "reserve.recue");
    assert.strictEqual(recue.title, "Signalement pris en compte");
    assert.match(recue.texte, /signalement R2 « Joint » : c'est maintenant une réserve à faire, prévue pour le 28 novembre\./);

    const dossier = notifDossierRemis(devis);
    assert.strictEqual(dossier.type, "cloture.dossier_remis");
    assert.strictEqual(dossier.actionUrl, "/client/chantier/q_41?onglet=documents");

    const avis = notifAvisDemande(devis);
    assert.strictEqual(avis.type, "cloture.avis_demande");
    assert.strictEqual(avis.actionLabel, "Donner votre avis");

    const exp = notifDevisExpiration(devis, "2026-12-05");
    assert.strictEqual(exp.type, "devis.expiration");
    assert.strictEqual(exp.title, "Votre devis expire bientôt : le 5 décembre");
    assert.strictEqual(exp.actionUrl, "/client/chantier/q_41?onglet=devis");
    // Aucun prix calculé par Koji : le montant du devis seulement.
    assert.match(exp.message.replace(/\s/g, " "), /5 798,54 € TTC$/);
  });

  it("chaque nouveau type appartient à une famille de Paramètres et part comme les autres", () => {
    assert.strictEqual(familleDuType("devis.expiration"), "devis");
    for (const t of ["photo.apres", "reserve.recue", "cloture.dossier_remis", "cloture.avis_demande"]) {
      assert.strictEqual(familleDuType(t), "chantier", t);
      assert.ok(estPourClient({ type: t }), t);
      assert.notStrictEqual(titreCourt({ type: t }), "Notification", t);
    }
    assert.deepStrictEqual(envoisPour({ type: "photo.apres" }, { ...PREFERENCES_DEFAUT, chantier: false }), { push: false, email: false });
    assert.deepStrictEqual(envoisPour({ type: "devis.expiration" }, { ...PREFERENCES_DEFAUT, email: true }), { push: true, email: true });
    assert.match(FAMILLES_NOTIFICATIONS.find((f) => f.cle === "chantier").detail, /photo du jour, signalement pris en compte/);
    assert.strictEqual(iconeNotification("photo.apres"), "chantier");
    assert.strictEqual(actionsNotification(notifPhotoApres({}, devis)).principale.lien, "/client/chantier/q_41?onglet=chantier");
  });

  it("devis à prévenir : encore à signer, fin dans 3 jours au plus, une seule fois", () => {
    const liste = [
      { id: "a", fin: "2026-12-04", signer: true },
      { id: "b", fin: "2026-12-10", signer: true },
      { id: "c", fin: "2026-12-03", signer: false },
      { id: "d", fin: "2026-12-02", signer: true },
      { id: "e", fin: "2026-12-01", signer: true },
      { id: "f", fin: "2026-12-05", signer: true, internalOnly: true }
    ];
    const r = devisAPrevenirExpiration(liste, { aujourdhui: "2026-12-02", jours: 3, finDe: (q) => q.fin, aSigner: (q) => q.signer, dejaPrevenus: new Set(["d"]) });
    assert.deepStrictEqual(r.map((x) => x.q.id), ["a"]);
    // Les routes créent bien ces notifications par le chemin habituel.
    assert.ok(lire("app/api/reserves/route.js").includes("notifReserveRecue"));
    assert.ok(lire("app/api/chantier-photos/route.js").includes("notifPhotoApres"));
    assert.ok(lire("app/api/dossier-fin/route.js").includes("notifDossierRemis"));
    assert.ok(lire("lib/avis-serveur.js").includes("notifAvisDemande"));
    assert.ok(lire("app/api/cron/relances/route.js").includes("passerExpirationsDevisServeur"));
  });
});

describe("Lot F · Profil › Notifications et session du site (n° 48, 6)", () => {
  it("le résumé de Profil dit ce qui est vraiment réglé", () => {
    assert.strictEqual(resumeNotifications(PREFERENCES_DEFAUT), "devis, chantier, messages, paiements · téléphone");
    assert.strictEqual(resumeNotifications({ ...PREFERENCES_DEFAUT, devis: false, email: true }), "chantier, messages, paiements · téléphone et e-mail");
    assert.strictEqual(resumeNotifications({ devis: false, chantier: false, messages: false, paiements: false }), "dans Koji seulement");
    const profil = lire("app/client/profil/page.jsx");
    assert.ok(!profil.includes("pas encore par e-mail"), "plus d'information fausse");
    assert.ok(profil.includes("ClientReglagesNotifications"), "les vrais interrupteurs dans Profil");
  });

  it("sans copie dans le navigateur, le site décide de la session (profil lu, copie remise)", async () => {
    const appels = [];
    const ok = await compteClient({ lire: async (url) => { appels.push(url); return { ok: true, json: async () => ({ user: { id: "p1", name: "Sophie" } }) }; } });
    assert.deepStrictEqual(ok, { id: "p1", name: "Sophie" });
    assert.deepStrictEqual(appels, ["/api/client/profile"]);
    const refuse = await compteClient({ lire: async () => ({ ok: false, status: 401, json: async () => ({}) }) });
    assert.strictEqual(refuse, null);
    const panne = await compteClient({ lire: async () => { throw new Error("réseau"); } });
    assert.strictEqual(panne, null);
    for (const f of ["app/client/page.jsx", "app/client/notifications/page.jsx", "app/client/notifications/[id]/page.jsx", "app/client/messages/page.jsx", "app/client/parametres/page.jsx", "app/client/profil/page.jsx", "components/ClientTopbar.jsx"]) {
      assert.ok(!/if \(!compteLocal\(\)\?\.id\) \{ setEtat\("deconnecte"\)/.test(lire(f)), f);
    }
  });

  it("bandeau « Hors ligne » sur toutes les pages client (n° 66)", () => {
    assert.ok(lire("components/ClientTopbar.jsx").includes("<BandeauHorsLigne />"));
    assert.ok(lire("components/ClientHorsLigne.jsx").includes("navigator.onLine"));
  });
});

const { creerZip, crc32, nomsUniques } = require("../../lib/zip-simple");
const { documentsDuClient, facturesDuDevisClient, resumeDocuments } = require("../../lib/documents-client");
const { avisUrgence, nouvelAvisUrgence } = require("../../lib/urgences");
const { choixParSignature } = require("../../lib/choix-entreprise");

describe("Lot F · « Télécharger mes documents » avant de supprimer (n° 56)", () => {
  it("archive ZIP lisible : signatures, CRC, noms UTF-8 uniques", () => {
    assert.strictEqual(crc32(Buffer.from("123456789")), 0xcbf43926);
    assert.deepStrictEqual(nomsUniques(["a/Facture.pdf", "a/facture.pdf", "b:c.pdf"]), ["a/Facture.pdf", "a/facture (2).pdf", "b-c.pdf"]);
    const zip = creerZip([{ nom: "Salle de bain/Devis signé KJ-1.pdf", octets: Buffer.from("%PDF-1.4 devis") }, { nom: "Salle de bain/Facture F-1.pdf", octets: Buffer.from("%PDF-1.4 facture") }], { date: new Date(2026, 11, 2, 10, 0, 0) });
    assert.strictEqual(zip.readUInt32LE(0), 0x04034b50);
    const fin = zip.length - 22;
    assert.strictEqual(zip.readUInt32LE(fin), 0x06054b50);
    assert.strictEqual(zip.readUInt16LE(fin + 10), 2);
    const debutRepertoire = zip.readUInt32LE(fin + 16);
    assert.strictEqual(zip.readUInt32LE(debutRepertoire), 0x02014b50);
    // Premier fichier : nom en UTF-8, données stockées telles quelles.
    const longueurNom = zip.readUInt16LE(26);
    assert.strictEqual(zip.slice(30, 30 + longueurNom).toString("utf8"), "Salle de bain/Devis signé KJ-1.pdf");
    const taille = zip.readUInt32LE(18);
    assert.strictEqual(zip.slice(30 + longueurNom, 30 + longueurNom + taille).toString(), "%PDF-1.4 devis");
    assert.strictEqual(zip.readUInt32LE(14), crc32(Buffer.from("%PDF-1.4 devis")));
  });

  it("documents : devis signés (pas rétractés) et leurs factures envoyées, jamais les brouillons", () => {
    const signe = { id: "q1", userId: "e1", projectId: "p1", status: "Signe", signedAt: "2026-11-03T09:00:00Z", quoteNumber: "KJ-1", project: "Salle de bain" };
    const aSigner = { id: "q2", userId: "e1", status: "Envoye", quoteNumber: "KJ-2" };
    const retracte = { ...signe, id: "q3", retracteLe: "2026-11-05T09:00:00Z" };
    const factures = [
      { id: "f1", userId: "e1", quoteId: "q1", status: "Emise", invoiceNumber: "F-1" },
      { id: "f2", userId: "e1", projectId: "p1", status: "Brouillon", invoiceNumber: "F-2" },
      { id: "f3", userId: "e1", projectId: "p1", status: "Payee", invoiceNumber: "F-3", kind: "avoir" },
      { id: "f4", userId: "autre", quoteId: "q1", status: "Emise", invoiceNumber: "F-4" },
      { id: "f5", userId: "e1", quoteId: "q1", status: "Emise", invoiceNumber: "F-5", archived: true }
    ];
    assert.deepStrictEqual(facturesDuDevisClient(signe, factures).map((f) => f.id), ["f1", "f3"]);
    const docs = documentsDuClient([signe, aSigner, retracte], factures);
    assert.deepStrictEqual(docs.map((d) => d.nom), ["Salle de bain/Devis signé KJ-1.pdf", "Salle de bain/Facture F-1.pdf", "Salle de bain/Avoir F-3.pdf"]);
    assert.strictEqual(resumeDocuments(0), "aucun document pour le moment");
    assert.strictEqual(resumeDocuments(3, 2.5 * 1024 * 1024), "3 fichiers · 2,5 Mo");
    assert.strictEqual(resumeDocuments(1), "1 fichier");
    const ui = lire("components/ClientDonnees.jsx");
    assert.ok(ui.includes("/api/client/documents"), "proposé sur le site avant la suppression");
    assert.ok(ui.includes('"projets, devis, messages, en un fichier"'), "n° 57 : libellé exact");
  });
});

describe("Lot F · noter l'intervention après une urgence (n° 39)", () => {
  const u = { id: "urg-1", statut: "confirmee", interventionId: "i1", artisan: { userId: "art-1" } };
  it("possible une fois terminée, une seule fois", () => {
    assert.strictEqual(avisUrgence(u, { id: "i1", arriveLe: "x" }, []), null, "pas avant la fin");
    assert.deepStrictEqual(avisUrgence(u, { id: "i1", termineeLe: "2026-11-20T10:00:00Z" }, []), { possible: true });
    assert.deepStrictEqual(avisUrgence(u, { id: "i1", termineeLe: "x" }, [{ urgenceId: "urg-1", note: 4 }]), { donne: true, note: 4 });
  });
  it("l'avis va à l'entreprise de l'artisan, sans chantier lié", () => {
    const a = nouvelAvisUrgence({ u, i: { id: "i1" }, clientId: "p1", auteur: "Sophie L.", note: 5, texte: "  Rapide ", verifie: true, maintenant: "2026-11-20T11:00:00Z", id: "av-1" });
    assert.strictEqual(a.userId, "art-1");
    assert.strictEqual(a.projectId, null, "jamais confondu avec l'avis d'un chantier");
    assert.strictEqual(a.urgenceId, "urg-1");
    assert.strictEqual(a.texte, "Rapide");
    assert.strictEqual(a.verifie, true);
    assert.strictEqual(a.source, "urgence");
    const route = lire("app/api/client/urgences/route.js");
    assert.ok(route.includes('action === "noter"'));
  });
});

describe("Lot F · signer le devis d'une demande Radar choisit l'entreprise (suite du lot C)", () => {
  const base = () => ({
    chantierOffres: [{ id: "o1", userId: "p1", status: "Publiee", title: "Salle de bain" }],
    chantierPositionnements: [
      { id: "pos1", offerId: "o1", entrepriseUserId: "e1", status: "Active", jetons: 3, createdAt: "2026-11-01T09:00:00Z" },
      { id: "pos2", offerId: "o1", entrepriseUserId: "e2", status: "Active", jetons: 3, createdAt: "2026-11-01T10:00:00Z" }
    ],
    chantierOffreMessages: [],
    notifications: []
  });
  it("attribue la demande à l'entreprise du devis signé, prévient les autres", () => {
    const db = base();
    const r = choixParSignature(db, { id: "q1", chantierOffreId: "o1", userId: "e1" }, "2026-11-20T09:00:00Z");
    assert.strictEqual(r.ok, true);
    assert.strictEqual(db.chantierOffres[0].attribueeA, "e1");
    assert.strictEqual(db.chantierOffres[0].status, "Attribuee");
    assert.ok(db.notifications.some((n) => n.userId === "e2" && n.type === "radar.non_retenu"));
    assert.ok(lire("lib/signature-en-ligne.js").includes("choixParSignature(db, updated, now)"));
  });
  it("rien hors Radar, ni sur une demande déjà attribuée, ni sans position", () => {
    const db = base();
    assert.strictEqual(choixParSignature(db, { id: "q1", userId: "e1" }), null);
    assert.strictEqual(choixParSignature(db, { id: "q1", chantierOffreId: "o1", userId: "e9" }), null);
    db.chantierOffres[0].attribueeA = "e2";
    assert.strictEqual(choixParSignature(db, { id: "q1", chantierOffreId: "o1", userId: "e1" }), null);
    assert.strictEqual(db.chantierOffres[0].attribueeA, "e2");
  });
});
