import assert from "node:assert/strict";
import {
  CONTENU_MASQUE, FAMILLES_NOTIFICATIONS, PREFERENCES_DEFAUT, contenuPush, donneesPush, emailNotification, envoisAPreparer,
  envoisPour, familleDuType, lienNotification, lireModification, preferencesNotifications
} from "../../lib/notifications-particulier-envoi.js";
import { notifDevisEnvoye, notifVisiteConfirmee } from "../../lib/notifications-particulier.js";
import { TYPES_CLIENT } from "../../lib/notifications-client.js";

// Koji Client · notifications hors de l'app (CLI-04, CLI-06) : familles,
// réglages, téléphone et e-mail. Rien n'est envoyé ici : règles pures.

const T = "2026-12-01T09:00:00.000Z";
const plus = (min) => new Date(Date.parse(T) + min * 60000).toISOString();
const compte = (notifications) => ({ id: "c1", accountType: "particulier", email: "sophie@exemple.fr", name: "Sophie Lefèvre", personal: { firstName: "Sophie" }, ...(notifications ? { notifications } : {}) });
const devis = { id: "q1", userId: "e1", projectId: "p1", quoteNumber: "2026-041", status: "Envoye", totalTtc: 5798.54, project: { title: "Salle de bain" }, company: { name: "ABL Expert Renov" }, items: [] };

describe("Koji Client : notifications hors de l'app (CLI-06)", () => {
  it("quatre familles, chaque type du particulier rangé ; visite confirmée reste dans Koji", () => {
    assert.deepEqual(FAMILLES_NOTIFICATIONS.map((f) => f.titre), ["Devis et propositions", "Chantier", "Messages", "Paiements"]);
    assert.equal(familleDuType("devis.a_signer"), "devis");
    assert.equal(familleDuType("devis.nouvelle_version"), "devis");
    assert.equal(familleDuType("radar.positionnement"), "devis");
    assert.equal(familleDuType("task.started"), "chantier");
    assert.equal(familleDuType("task.pending_validation"), "chantier");
    assert.equal(familleDuType("reserve.levee"), "chantier");
    assert.equal(familleDuType("radar.message"), "messages");
    assert.equal(familleDuType("company.reply"), "messages");
    assert.equal(familleDuType("company.note"), "messages");
    assert.equal(familleDuType("facture.emise"), "paiements");
    assert.equal(familleDuType("paiement.recu"), "paiements");
    assert.equal(familleDuType("urgence.acceptee"), "urgence");
    // Le particulier vient de confirmer lui-même la visite.
    assert.equal(familleDuType("visite.confirmee"), null);
    assert.equal(familleDuType("quote.draft"), null);
    assert.equal(familleDuType(""), null);
    // Tous les types du particulier sont pensés (aucun oubli silencieux).
    const sansFamille = [...TYPES_CLIENT].filter((t) => !familleDuType(t));
    assert.deepEqual(sansFamille, ["visite.confirmee"]);
  });

  it("défauts : téléphone actif par famille, e-mail coupé, contenu visible", () => {
    assert.deepEqual(PREFERENCES_DEFAUT, { devis: true, chantier: true, messages: true, paiements: true, email: false, masquerContenu: false });
    assert.deepEqual(preferencesNotifications({}), PREFERENCES_DEFAUT);
    assert.deepEqual(preferencesNotifications(null), PREFERENCES_DEFAUT);
    // Valeurs enregistrées gardées, valeurs étranges ignorées.
    assert.deepEqual(preferencesNotifications(compte({ messages: false, email: true, masquerContenu: "oui", pub: true })),
      { devis: true, chantier: true, messages: false, paiements: true, email: true, masquerContenu: false });
  });

  it("modification : seulement les six réglages, en vrai/faux", () => {
    assert.deepEqual(lireModification({ email: true }), { changements: { email: true } });
    assert.deepEqual(lireModification({ notifications: { devis: false, masquerContenu: true } }), { changements: { devis: false, masquerContenu: true } });
    assert.deepEqual(lireModification({ email: true, userId: "autre", pub: true }), { changements: { email: true } });
    assert.ok(lireModification({ email: "oui" }).erreur);
    assert.ok(lireModification({}).erreur);
    assert.ok(lireModification(null).erreur);
  });

  it("téléphone et e-mail selon la famille et « Par e-mail aussi »", () => {
    const n = { type: "devis.a_signer" };
    assert.deepEqual(envoisPour(n, PREFERENCES_DEFAUT), { push: true, email: false });
    assert.deepEqual(envoisPour(n, { ...PREFERENCES_DEFAUT, email: true }), { push: true, email: true });
    assert.deepEqual(envoisPour(n, { ...PREFERENCES_DEFAUT, devis: false, email: true }), { push: false, email: false });
    assert.deepEqual(envoisPour({ type: "radar.message" }, { ...PREFERENCES_DEFAUT, devis: false }), { push: true, email: false });
    assert.deepEqual(envoisPour({ type: "visite.confirmee" }, { ...PREFERENCES_DEFAUT, email: true }), { push: false, email: false });
    // Urgence : toujours le téléphone, jamais l'e-mail.
    assert.deepEqual(envoisPour({ type: "urgence.en_route" }, { ...PREFERENCES_DEFAUT, chantier: false, email: true }), { push: true, email: false });
  });

  it("contenu du push : titre et texte, ou masqué sur l'écran verrouillé", () => {
    const n = { title: "Votre devis est prêt à signer", message: "ABL Expert Renov · salle de bain · 5 798,54 € TTC" };
    assert.deepEqual(contenuPush(n, PREFERENCES_DEFAUT), { titre: n.title, texte: n.message });
    const masque = contenuPush(n, { ...PREFERENCES_DEFAUT, masquerContenu: true });
    assert.deepEqual(masque, { ...CONTENU_MASQUE });
    assert.ok(!JSON.stringify(masque).includes("ABL"));
    assert.equal(contenuPush({ title: "x", message: "a".repeat(400) }).texte.length, 160);
  });

  it("lien ouvert par le push : l'action réelle de la notification", () => {
    assert.equal(lienNotification(notifDevisEnvoye(devis)), "/client/chantier/q1?onglet=devis");
    assert.equal(lienNotification({ type: "radar.message", offerId: "o1", entrepriseUserId: "e1" }), "/client/messages?fil=o1%3Ae1");
    assert.equal(lienNotification({ type: "radar.positionnement", offerId: "o1", entrepriseUserId: "e1" }), "/client/projet/o1");
    assert.equal(lienNotification({ type: "task.started", quoteId: "q1" }), "/client/chantier/q1");
    assert.equal(lienNotification({ type: "urgence.acceptee", actionUrl: "/client/urgence/u1" }), "/client/urgence/u1");
    // Jamais une adresse externe venue des données.
    assert.equal(lienNotification({ type: "paiement.recu", actionUrl: "https://ailleurs.example/x" }), "/client");
    assert.deepEqual(donneesPush({ id: "n1", type: "radar.positionnement", offerId: "o1" }), { type: "radar.positionnement", lien: "/client/projet/o1", notificationId: "n1" });
  });

  it("e-mail : court, en français, lien vers Koji et façon de l'arrêter, texte échappé", () => {
    const n = { ...notifDevisEnvoye(devis), texte: "ABL <Expert> vous a envoyé le devis." };
    const m = emailNotification(n, compte(), { site: "https://getkoji.io/" });
    assert.equal(m.subject, "Koji · Votre devis est prêt à signer");
    assert.match(m.text, /^Bonjour Sophie,/);
    assert.ok(m.text.includes("https://getkoji.io/client/chantier/q1?onglet=devis"));
    assert.ok(m.text.includes("https://getkoji.io/client/parametres"));
    assert.ok(m.text.includes("« Par e-mail aussi »"));
    assert.ok(m.html.includes("ABL &lt;Expert&gt;"));
    assert.ok(!m.html.includes("<Expert>"));
    assert.ok(!/publicit|promo/i.test(m.text));
  });

  it("avant l'écriture : neuves seulement, une seule fois, selon les réglages du compte", () => {
    const db = {
      users: [compte({ email: true, messages: false }), { id: "c2", accountType: "particulier", email: "" }],
      notifications: [
        { id: "n1", userId: "c1", accountType: "particulier", type: "devis.a_signer", createdAt: T },
        { id: "n2", userId: "c1", accountType: "particulier", type: "radar.message", createdAt: T },
        { id: "n3", userId: "c1", accountType: "particulier", type: "visite.confirmee", createdAt: T },
        { id: "n4", userId: "c2", accountType: "particulier", type: "facture.emise", createdAt: T },
        { id: "n5", userId: "e1", type: "radar.rdv_confirme", createdAt: T },
        { id: "n6", userId: "c1", accountType: "particulier", type: "paiement.recu", createdAt: plus(-30) },
        { id: "n7", userId: "c1", accountType: "particulier", type: "urgence.acceptee", createdAt: T, horsKoji: { push: true, email: false, le: T } }
      ]
    };
    const envois = envoisAPreparer(db, plus(1));
    assert.deepEqual(envois.map((e) => [e.notification.id, e.push, e.email]), [["n1", true, true], ["n4", true, false]]);
    // Marquées : n2 (messages coupés) et n3 (reste dans Koji) aussi, pour
    // ne pas être reconsidérées à la prochaine écriture.
    assert.deepEqual(db.notifications.filter((n) => n.horsKoji).map((n) => n.id), ["n1", "n2", "n3", "n4", "n7"]);
    assert.deepEqual(db.notifications[1].horsKoji, { push: false, email: false, le: plus(1) });
    assert.equal(db.notifications[4].horsKoji, undefined);
    assert.equal(db.notifications[5].horsKoji, undefined);
    // Deuxième écriture : plus rien.
    assert.deepEqual(envoisAPreparer(db, plus(2)), []);
  });

  it("entreprise bloquée (d'un côté ou de l'autre) : rien ne sort de Koji", () => {
    const notif = (id, e) => ({ id, userId: "c1", accountType: "particulier", type: "radar.message", offerId: "o1", entrepriseUserId: e, createdAt: T });
    const db = {
      users: [compte({ email: true })],
      blocages: [
        { id: "b1", par: "particulier", particulierUserId: "c1", entrepriseUserId: "e1", le: T },
        { id: "b2", par: "entreprise", particulierUserId: "c1", entrepriseUserId: "e2", le: T }
      ],
      notifications: [notif("n1", "e1"), notif("n2", "e2"), notif("n3", "e3")]
    };
    const envois = envoisAPreparer(db, T);
    assert.deepEqual(envois.map((e) => e.notification.id), ["n3"]);
    assert.deepEqual(db.notifications[0].horsKoji, { push: false, email: false, le: T });
  });

  it("sans compte retrouvé : réglages par défaut (téléphone), jamais d'e-mail", () => {
    const db = { users: [], notifications: [{ id: "n1", userId: "inconnu", accountType: "particulier", type: "reserve.levee", createdAt: T }] };
    const [e] = envoisAPreparer(db, T);
    assert.equal(e.push, true);
    assert.equal(e.email, false);
    assert.deepEqual(envoisAPreparer({}, T), []);
    // La visite confirmée ne sort jamais de Koji.
    const v = { users: [compte({ email: true })], notifications: [{ id: "v", userId: "c1", accountType: "particulier", createdAt: T, ...notifVisiteConfirmee({ id: "o1" }, { entrepriseName: "ABL" }) }] };
    assert.deepEqual(envoisAPreparer(v, T), []);
  });
});
