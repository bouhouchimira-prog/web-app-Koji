import assert from "node:assert/strict";
import {
  ID_SUPPRIME, anonymiserUrgence, appliquerSuppression, cheminsAEffacer, comptesDeLaDemande, decisionCompteApp,
  demandeTraitee, donneesDuParticulier, estDemandeParticulier, exportParticulier, idsDuDemandeur, marquerDemandeTraitee,
  photosDuParticulier, planSuppression, resumeBilan, separerDevis
} from "../../lib/rgpd-particulier.js";

// Droits RGPD d'un particulier (1er déc. 2026) : export complet et
// suppression depuis le back-office. Données inventées uniquement.

const MAINTENANT = "2026-12-01T10:00:00.000Z";

function base() {
  return {
    users: [
      { id: "c1", accountType: "particulier", name: "Karine Leroy", email: "karine@exemple.fr", supabaseUserId: "sb-1", passwordHash: "h", passwordSalt: "s", resetToken: "t", personal: { phone: "06 11 22 33 44" } },
      { id: "c2", accountType: "particulier", name: "Autre Client", email: "autre@exemple.fr" }
    ],
    chantierOffres: [
      { id: "radar-1", userId: "c1", clientName: "Karine Leroy", clientEmail: "karine@exemple.fr", clientPhone: "0611223344", address: "3 rue des Lilas", city: "Lyon", postalCode: "69003", description: "Refaire la salle de bain", metier: "plomberie", photos: ["data:image/jpeg;base64,AAAA", "https://cdn.exemple.fr/p.jpg"], lat: 45.7, lon: 4.8, status: "Publiee", createdAt: "2026-11-01T00:00:00Z", expertiseId: "q-exp" },
      { id: "radar-2", userId: "c2", description: "Peinture", status: "Publiee" }
    ],
    chantierOffreMessages: [
      { id: "m1", offerId: "radar-1", senderType: "particulier", particulierUserId: "c1", message: "Bonjour" },
      { id: "m2", offerId: "radar-1", senderType: "entreprise", entrepriseUserId: "e1", entrepriseSnapshot: { raisonSociale: "Plomberie Martin" }, message: "Je passe mardi" },
      { id: "m3", offerId: "radar-2", senderType: "particulier", particulierUserId: "c2", message: "Autre" }
    ],
    chantierPositionnements: [{ id: "pos-1", offerId: "radar-1", entrepriseUserId: "e1", jetons: 3 }],
    chantierPaiements: [{ id: "pay-1", offerId: "radar-1", particulierUserId: "c1", entrepriseUserId: "e1", amountTtc: 300 }],
    chantierVisites: [{ id: "v1", offerId: "radar-1", entrepriseUserId: "e1" }],
    notifications: [
      { id: "n1", userId: "c1", accountType: "particulier", title: "Message" },
      { id: "n2", userId: "sb-1", accountType: "particulier", title: "Push app" },
      { id: "n3", userId: "sb-1", accountType: "entreprise", title: "Même id, autre espace" },
      { id: "n4", userId: "c2", title: "Autre" }
    ],
    radarConversations: [{ id: "conv-1", userId: "c1", turns: [] }, { id: "conv-2", userId: "c2", turns: [] }],
    blocages: [
      { id: "b1", par: "particulier", particulierUserId: "c1", entrepriseUserId: "e1", offerId: "radar-1", le: "2026-11-30T08:00:00Z" },
      { id: "b2", par: "entreprise", particulierUserId: "c1", entrepriseUserId: "e7", le: "2026-11-30T08:30:00Z" },
      { id: "b3", par: "particulier", particulierUserId: "c2", entrepriseUserId: "e1" }
    ],
    particulierCodes: { cleA: { userId: "c1", empreinte: "x" }, cleB: { userId: "c2" } },
    avis: [{ id: "avis-1", userId: "e1", projectId: "ch-1", clientId: "c1", auteur: "Karine L.", note: 5 }, { id: "avis-2", userId: "e1", projectId: "ch-2", clientId: "c2" }],
    reserves: [
      { id: "r1", userId: "e1", projectId: "ch-1", source: "client", signaleePar: "Karine L.", photoId: "ph-1" },
      { id: "r2", userId: "e1", projectId: "ch-1", source: "entreprise", signaleePar: "Chef" }
    ],
    chantierPhotos: [{ id: "ph-1", userId: "e1", projectId: "ch-1", reserveId: "r1", path: "chantier-photos/e1/ch-1/ph-1.jpg" }],
    urgentAlerts: [{ id: "ua-1", userId: "e1", projectId: "ch-1", source: "client", message: "Fuite" }],
    projectDocuments: [{ id: "doc-1", projectId: "ch-1", source: "client", notes: "Question" }],
    urgences: [{ id: "urg-1", clientId: "c1", nomClient: "Karine Leroy", email: "karine@exemple.fr", telephone: "0611223344", adresse: "3 rue des Lilas", lat: 45.7, lon: 4.8, photo: "urgences/c1/urg-1.jpg", propositions: [{ userId: "e5", distanceKm: 2 }], statut: "confirmee" }],
    technicalReports: [{ id: "rep-1", sessionKind: "particulier", userId: "c1", reporterName: "Karine Leroy", reporterEmail: "karine@exemple.fr", message: "Bug" }],
    contacts: [{ id: "ct-1", userId: "e1", linkedUserId: "c1", firstName: "Karine" }],
    history: [
      { id: "h1", userId: "", type: "particulier.signup", label: "Nouveau compte : karine@exemple.fr", entityId: "c1", meta: { email: "karine@exemple.fr" } },
      { id: "h2", userId: "", type: "radar.offer_created", label: "Offre publiée", entityId: "radar-1", meta: { clientUserId: "c1", address: "3 rue des Lilas" } },
      { id: "h3", userId: "e1", type: "devis", label: "Autre", entityId: "q-9", meta: {} }
    ],
    mailOutbox: [{ id: "mail-1", to: "Karine@Exemple.fr", text: "Mot de passe provisoire" }, { id: "mail-2", to: "autre@exemple.fr" }],
    smsOutbox: [{ id: "sms-1", to: "+33 6 11 22 33 44" }],
    accountDeletionRequests: [{ id: "del-req-1", sessionKind: "entreprise", userId: "sb-1", accountType: "client", status: "nouveau", createdAt: "2026-11-30T09:00:00Z" }]
  };
}

const DEVIS = [
  { id: "q-1", userId: "e1", projectId: "ch-1", clientPortalUserId: "c1", status: "signé" },
  { id: "q-exp", userId: "admin", projectId: "", clientPortalUserId: "c1", internalOnly: true },
  { id: "q-int-mail", userId: "admin", internalOnly: true, clientPortalUserId: "" }
];

describe("RGPD particulier — la demande", () => {
  it("reconnaît une demande de l'app Koji ou de l'espace du site, pas Koji Pro ni ouvrier", () => {
    assert.equal(estDemandeParticulier({ sessionKind: "entreprise", accountType: "client" }), true);
    assert.equal(estDemandeParticulier({ sessionKind: "particulier", accountType: "particulier" }), true);
    assert.equal(estDemandeParticulier({ sessionKind: "entreprise", accountType: "entreprise" }), false);
    assert.equal(estDemandeParticulier({ sessionKind: "ouvrier", accountType: "client" }), false);
    assert.equal(demandeTraitee({ status: "supprime" }), true);
    assert.equal(demandeTraitee({ status: "nouveau" }), false);
  });

  it("enregistre les identifiants depuis la session vérifiée (site ou app)", () => {
    const users = base().users;
    assert.deepEqual(idsDuDemandeur({ kind: "particulier", id: "c1" }, users), { particulierSiteId: "c1", supabaseUserId: "sb-1" });
    assert.deepEqual(idsDuDemandeur({ kind: "entreprise", id: "sb-1" }, users), { particulierSiteId: "c1", supabaseUserId: "sb-1" });
    assert.deepEqual(idsDuDemandeur({ kind: "entreprise", id: "sb-inconnu" }, users), { particulierSiteId: "", supabaseUserId: "sb-inconnu" });
    assert.deepEqual(idsDuDemandeur({ kind: "ouvrier", id: "w1" }, users), { particulierSiteId: "", supabaseUserId: "" });
    assert.deepEqual(idsDuDemandeur(null, users), { particulierSiteId: "", supabaseUserId: "" });
  });

  it("retrouve les comptes d'une ancienne demande sans particulierSiteId, jamais par l'e-mail seul", () => {
    const users = base().users;
    const r = comptesDeLaDemande({ sessionKind: "entreprise", userId: "sb-1" }, users);
    assert.equal(r.siteId, "c1");
    assert.equal(r.supabaseUserId, "sb-1");
    const parEmail = comptesDeLaDemande({ sessionKind: "entreprise", userId: "sb-2", requesterEmail: "karine@exemple.fr" }, users);
    assert.equal(parEmail.siteId, "");
    assert.equal(comptesDeLaDemande({ particulierSiteId: "c2", supabaseUserId: "" }, users).siteId, "c2");
  });

  it("ne supprime jamais un compte de l'app qui a une activité d'entreprise", () => {
    assert.equal(decisionCompteApp({}).action, "aucun");
    assert.equal(decisionCompteApp({ supabaseUserId: "sb-1", ligne: { is_pro: false }, nbDevis: 2 }).action, "garder");
    assert.equal(decisionCompteApp({ supabaseUserId: "sb-1", ligne: { is_pro: true }, nbChantiers: 1 }).action, "garder");
    assert.equal(decisionCompteApp({ supabaseUserId: "sb-1", ligne: { subscription_status: "active" } }).action, "garder");
    assert.equal(decisionCompteApp({ supabaseUserId: "sb-1", ligne: { business_info: { raisonSociale: "Plomberie Martin" } } }).action, "garder");
    assert.equal(decisionCompteApp({ supabaseUserId: "sb-1", ligne: { business_info: { _accountType: "entreprise" } } }).action, "garder");
    assert.equal(decisionCompteApp({ supabaseUserId: "sb-1", ligne: { is_pro: true, business_info: {} } }).action, "supprimer");
    assert.equal(decisionCompteApp({ supabaseUserId: "sb-1", ligne: null }).action, "supprimer");
  });
});

describe("RGPD particulier — ce qui lui appartient", () => {
  it("sépare les devis gardés des expertises Koji", () => {
    const { devis, expertises } = separerDevis(DEVIS, "c1");
    assert.deepEqual(devis.map((q) => q.id), ["q-1"]);
    assert.deepEqual(expertises.map((q) => q.id), ["q-exp"]);
    assert.deepEqual(separerDevis(DEVIS, "").expertises, []);
  });

  it("rassemble ses données et rien de celles des autres", () => {
    const d = donneesDuParticulier(base(), "c1", { supabaseUserId: "sb-1", devis: separerDevis(DEVIS, "c1").devis, email: "karine@exemple.fr", telephone: "06 11 22 33 44" });
    assert.deepEqual(d.offres.map((o) => o.id), ["radar-1"]);
    assert.deepEqual(d.messages.map((m) => m.id), ["m1", "m2"]);
    assert.deepEqual(d.notifications.map((n) => n.id), ["n1", "n2"]);
    assert.deepEqual(d.conversationsRadar.map((c) => c.id), ["conv-1"]);
    assert.deepEqual(d.codes, ["cleA"]);
    assert.deepEqual(d.avis.map((a) => a.id), ["avis-1"]);
    assert.deepEqual(d.reserves.map((r) => r.id), ["r1"]);
    assert.deepEqual(d.urgences.map((u) => u.id), ["urg-1"]);
    assert.deepEqual(d.courriers.map((m) => m.id), ["mail-1"]);
    assert.deepEqual(d.sms.map((m) => m.id), ["sms-1"]);
    assert.deepEqual(d.historique.map((h) => h.id), ["h1", "h2"]);
    assert.deepEqual(d.devis.map((q) => q.id), ["q-1"]);
  });

  it("ne prend rien quand aucun compte n'est connu", () => {
    const d = donneesDuParticulier(base(), "", {});
    assert.equal(d.offres.length + d.messages.length + d.notifications.length + d.avis.length + d.urgences.length + d.historique.length, 0);
  });

  it("donne les photos en liens ou chemins, jamais le fichier", () => {
    const d = donneesDuParticulier(base(), "c1", { devis: separerDevis(DEVIS, "c1").devis });
    const photos = photosDuParticulier(d);
    assert.deepEqual(photos, [
      { source: "demande", refId: "radar-1", numero: 1, incluse: true },
      { source: "demande", refId: "radar-1", numero: 2, lien: "https://cdn.exemple.fr/p.jpg" },
      { source: "urgence", refId: "urg-1", numero: 1, chemin: "urgences/c1/urg-1.jpg" },
      { source: "réserve", refId: "r1", numero: 1, chemin: "chantier-photos/e1/ch-1/ph-1.jpg" }
    ]);
    assert.ok(photos.every((p) => !JSON.stringify(p).includes("base64")));
  });

  it("n'efface du stockage que les fichiers rangés sous son dossier", () => {
    const d = { siteId: "c1", urgences: [{ photo: "urgences/c1/a.jpg" }, { photo: "urgences/c2/b.jpg" }, { photo: "urgences/c1/../c2/c.jpg" }, { photo: "" }] };
    assert.deepEqual(cheminsAEffacer(d), ["urgences/c1/a.jpg"]);
    assert.deepEqual(cheminsAEffacer({ siteId: "", urgences: [{ photo: "urgences//a.jpg" }] }), []);
  });
});

describe("RGPD particulier — export (art. 20)", () => {
  it("assemble tout son dossier, sans secret ni données des autres", () => {
    const db = base();
    const user = db.users[0];
    const tri = separerDevis(DEVIS, "c1");
    const e = exportParticulier(db, user, { ...tri, brouillons: [{ id: "draft-1" }], conversationsIa: [{ id: "ai-1" }] });
    assert.equal(e.accountType, "particulier");
    assert.equal(e.profil.passwordHash, undefined);
    assert.equal(e.profil.resetToken, undefined);
    assert.equal(e.profil.email, "karine@exemple.fr");
    assert.deepEqual(e.offresRadarDesChantiers.map((o) => o.id), ["radar-1"]);
    assert.deepEqual(e.messages.map((m) => m.id), ["m1", "m2"]);
    assert.deepEqual(e.paiements.map((p) => p.id), ["pay-1"]);
    assert.deepEqual(e.notifications.map((n) => n.id), ["n1", "n2"]);
    assert.deepEqual(e.devis.map((q) => q.id), ["q-1"]);
    assert.deepEqual(e.expertisesKoji.map((q) => q.id), ["q-exp"]);
    assert.deepEqual(e.avis.map((a) => a.id), ["avis-1"]);
    assert.deepEqual(e.reserves.map((r) => r.id), ["r1"]);
    assert.equal(e.urgences[0].propositions, undefined, "les propositions des autres artisans ne sortent pas");
    assert.deepEqual(e.conversationsRadar.map((c) => c.id), ["conv-1"]);
    assert.deepEqual(e.brouillonsRadar.map((b) => b.id), ["draft-1"]);
    assert.deepEqual(e.conversationsAssistant.map((c) => c.id), ["ai-1"]);
    assert.equal(e.photos.length, 4);
    assert.ok(!JSON.stringify(e).includes("autre@exemple.fr"));
  });

  it("liste les entreprises qu'il a bloquées par leur nom, sans leur identifiant ni les blocages posés contre lui", () => {
    const db = base();
    const e = exportParticulier(db, db.users[0], {});
    assert.deepEqual(e.entreprisesBloquees, [{ entreprise: "Plomberie Martin", depuisLaDemande: "radar-1", le: "2026-11-30T08:00:00Z" }]);
    assert.equal(e.blocages, undefined);
    assert.ok(!JSON.stringify(e.entreprisesBloquees).includes("e7"));
  });

  it("retire les secrets des devis exportés", () => {
    const e = exportParticulier(base(), base().users[0], { devis: [{ id: "q-1", projectId: "ch-1", signatureAccessPassword: "1234", signatureAccessPasswordHash: "h" }] });
    assert.equal(e.devis[0].signatureAccessPassword, undefined);
    assert.equal(e.devis[0].signatureAccessPasswordHash, undefined);
  });

  it("prend les liens signés fournis par l'appelant", () => {
    const e = exportParticulier(base(), base().users[0], { photos: [{ source: "urgence", refId: "urg-1", lien: "https://signe" }] });
    assert.deepEqual(e.photos, [{ source: "urgence", refId: "urg-1", lien: "https://signe" }]);
  });
});

describe("RGPD particulier — suppression (art. 17)", () => {
  function preparer() {
    const db = base();
    const tri = separerDevis(DEVIS, "c1");
    const d = donneesDuParticulier(db, "c1", { supabaseUserId: "sb-1", devis: tri.devis, email: "karine@exemple.fr", telephone: "06 11 22 33 44" });
    return { db, d, tri };
  }

  it("montre ce qui part, ce qui est anonymisé et ce qui reste", () => {
    const { db, d, tri } = preparer();
    const plan = planSuppression(d, { site: db.users[0], expertises: tri.expertises, conversationsIa: [{ id: "ai-1" }], brouillons: [], compteApp: { action: "supprimer", raison: "ok" }, stockage: cheminsAEffacer(d) });
    const cles = (l) => l.map((x) => x.cle);
    assert.deepEqual(cles(plan.supprime), ["compte", "demandes", "messages", "notifications", "conversationsRadar", "conversationsIa", "expertises", "avis", "blocages", "codes", "courriers", "stockage", "compteApp"]);
    assert.deepEqual(cles(plan.anonymise), ["urgences", "reserves", "paiements", "signalements", "contacts", "historique"]);
    assert.deepEqual(cles(plan.garde), ["devis", "positions", "visites", "dossierChantier"]);
    assert.equal(plan.garde.find((l) => l.cle === "devis").nombre, 1);
    assert.deepEqual(plan.bloquants, []);
  });

  it("garde le compte de l'app quand il a une activité d'entreprise, et le dit", () => {
    const { db, d } = preparer();
    const plan = planSuppression(d, { site: db.users[0], compteApp: { action: "garder", raison: "activité d'entreprise" } });
    assert.ok(!plan.supprime.some((l) => l.cle === "compteApp"));
    assert.equal(plan.garde.at(-1).cle, "compteApp");
  });

  it("bloque quand aucun compte n'est retrouvé", () => {
    const d = donneesDuParticulier(base(), "", {});
    assert.equal(planSuppression(d, { site: null, compteApp: { action: "aucun" } }).bloquants.length, 1);
  });

  it("efface et anonymise dans la base, sans toucher aux autres ni aux devis", () => {
    const { db, d } = preparer();
    const bilan = appliquerSuppression(db, d, { maintenant: MAINTENANT });

    assert.deepEqual(db.users.map((u) => u.id), ["c2"]);
    const coquille = db.chantierOffres.find((o) => o.id === "radar-1");
    assert.equal(coquille.userId, ID_SUPPRIME);
    assert.equal(coquille.status, "Supprimee");
    for (const champ of ["clientName", "clientEmail", "clientPhone", "address", "city", "postalCode", "description"]) {
      assert.ok(!String(coquille[champ]).includes("Karine") && !String(coquille[champ]).includes("Lilas") && !String(coquille[champ]).includes("Lyon"), champ);
    }
    assert.deepEqual(coquille.photos, []);
    assert.equal(coquille.lat, null);
    assert.equal(db.chantierOffres.find((o) => o.id === "radar-2").userId, "c2");

    assert.deepEqual(db.chantierOffreMessages.map((m) => m.id), ["m3"]);
    assert.deepEqual(db.notifications.map((n) => n.id), ["n3", "n4"]);
    assert.deepEqual(db.radarConversations.map((c) => c.id), ["conv-2"]);
    // Ses blocages dans les deux sens partent ; ceux des autres restent.
    assert.deepEqual(db.blocages.map((b) => b.id), ["b3"]);
    assert.equal(bilan.blocages, 2);
    assert.deepEqual(Object.keys(db.particulierCodes), ["cleB"]);
    assert.deepEqual(db.avis.map((a) => a.id), ["avis-2"]);
    assert.deepEqual(db.mailOutbox.map((m) => m.id), ["mail-2"]);
    assert.deepEqual(db.smsOutbox, []);

    // Anonymisé, gardé
    const u = db.urgences[0];
    assert.equal(u.clientId, ID_SUPPRIME);
    assert.equal(u.telephone, "");
    assert.equal(u.adresse, "");
    assert.equal(u.photo, "");
    assert.equal(u.statut, "confirmee");
    assert.equal(db.reserves.find((r) => r.id === "r1").signaleePar, "Client");
    assert.equal(db.reserves.find((r) => r.id === "r2").signaleePar, "Chef");
    assert.equal(db.chantierPaiements[0].particulierUserId, ID_SUPPRIME);
    assert.equal(db.chantierPaiements[0].amountTtc, 300);
    assert.equal(db.technicalReports[0].reporterEmail, "");
    assert.equal(db.technicalReports[0].message, "Bug");
    assert.equal(db.contacts[0].linkedUserId, "");
    assert.equal(db.contacts[0].firstName, "Karine", "la fiche contact de l'entreprise reste à elle");
    assert.ok(!JSON.stringify(db.history.slice(0, 2)).includes("karine@exemple.fr"));
    assert.ok(!JSON.stringify(db.history.slice(0, 2)).includes("Lilas"));
    assert.equal(db.history[2].label, "Autre");

    // Gardé tel quel
    assert.equal(db.chantierPositionnements.length, 1);
    assert.equal(db.chantierVisites.length, 1);
    assert.equal(db.chantierPhotos.length, 1);
    assert.equal(db.urgentAlerts.length, 1);

    assert.equal(bilan.compte, 1);
    assert.equal(bilan.demandes, 1);
    assert.equal(bilan.messages, 2);
    assert.equal(bilan.notifications, 2);
    assert.equal(bilan.avis, 1);
    assert.equal(bilan.urgences, 1);
  });

  it("peut être rejouée sans rien casser", () => {
    const { db, d } = preparer();
    appliquerSuppression(db, d, { maintenant: MAINTENANT });
    const avant = JSON.stringify(db);
    const encore = donneesDuParticulier(db, "c1", { supabaseUserId: "sb-1", devis: [] });
    const bilan = appliquerSuppression(db, encore, { maintenant: MAINTENANT });
    assert.equal(bilan.demandes, 0);
    assert.equal(bilan.messages, 0);
    assert.equal(JSON.stringify(db), avant);
  });

  it("anonymise une urgence sans changer son déroulé", () => {
    const u = anonymiserUrgence(base().urgences[0], MAINTENANT);
    assert.equal(u.nomClient.includes("Karine"), false);
    assert.equal(u.email, "");
    assert.equal(u.statut, "confirmee");
    assert.equal(u.anonymiseeLe, MAINTENANT);
  });

  it("marque la demande traitée avec la date, l'administrateur et le bilan", () => {
    const dem = marquerDemandeTraitee(base().accountDeletionRequests[0], { par: "admin@exemple.fr", maintenant: MAINTENANT, bilan: { compte: 1, messages: 2 }, erreurs: ["photos : refus"] });
    assert.equal(dem.status, "supprime");
    assert.equal(dem.traiteeLe, MAINTENANT);
    assert.equal(dem.traiteePar, "admin@exemple.fr");
    assert.deepEqual(dem.erreurs, ["photos : refus"]);
    assert.equal(demandeTraitee(dem), true);
    assert.equal(resumeBilan({ compte: 1, messages: 2, avis: 1 }), "compte du site, 2 messages, 1 avis");
    assert.equal(resumeBilan({}), "rien à effacer");
  });
});
