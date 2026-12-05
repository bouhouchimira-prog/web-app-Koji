import assert from "node:assert/strict";
import {
  MESSAGE_BLOQUE_POUR_ENTREPRISE, MESSAGE_BLOQUE_POUR_PARTICULIER, MESSAGE_CLIENT_BLOQUE, MESSAGE_ENTREPRISE_BLOQUEE,
  bloquer, debloquer, entrepriseEnContact, entreprisesBloqueesPar, etatBlocage, messagesVisiblesEntreprise,
  messagesVisiblesParticulier, notificationsVisibles, paireBloquee, particuliersBloquesPar, particuliersEnBlocage,
  refusEcriture, vueBlocagesEntreprise, vueBlocagesParticulier
} from "../../lib/blocages.js";

// Deux demandes du particulier p1 (o1, o2), une de p2 (o3) ; l'entreprise e1
// a écrit sur o1, e2 s'est positionnée sur o2.
function base() {
  return {
    chantierOffres: [
      { id: "o1", userId: "p1", clientName: "Laura Martin" },
      { id: "o2", userId: "p1", clientName: "Laura Martin" },
      { id: "o3", userId: "p2", clientName: "Paul Durand" }
    ],
    chantierOffreMessages: [
      { id: "m1", offerId: "o1", particulierUserId: "p1", entrepriseUserId: "e1", senderType: "entreprise", message: "Bonjour", entrepriseSnapshot: { raisonSociale: "Dupont Rénovation" } },
      { id: "m2", offerId: "o1", particulierUserId: "p1", entrepriseUserId: "e1", senderType: "particulier", message: "Bonjour à vous" },
      { id: "m3", offerId: "o3", particulierUserId: "p2", entrepriseUserId: "e1", senderType: "particulier", message: "Merci" }
    ],
    chantierPositionnements: [{ id: "x1", offerId: "o2", entrepriseUserId: "e2", status: "Active", entrepriseSnapshot: { raisonSociale: "Martin Plomberie" } }],
    notifications: [
      { id: "n1", userId: "p1", entrepriseUserId: "e1", type: "radar.message", read: false },
      { id: "n2", userId: "p1", entrepriseUserId: "e2", type: "radar.positionnement", read: false },
      { id: "n3", userId: "p1", type: "projet.signe", read: false }
    ]
  };
}

const LE = "2026-11-30T10:00:00.000Z";

describe("blocages (Bloquer, tenu par le serveur)", () => {
  it("le particulier bloque une entreprise : enregistré une fois, notifications lues", () => {
    const db = base();
    const r = bloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "e1", offerId: "o1", maintenant: LE });
    assert.equal(r.ok, true);
    assert.equal(r.nouveau, true);
    assert.deepEqual(db.blocages, [{ id: "blocage-p-p1-e1", par: "particulier", particulierUserId: "p1", entrepriseUserId: "e1", offerId: "o1", le: LE }]);
    assert.equal(db.notifications.find((n) => n.id === "n1").read, true);
    assert.equal(db.notifications.find((n) => n.id === "n2").read, false);

    const encore = bloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "e1", offerId: "o2" });
    assert.equal(encore.nouveau, false);
    assert.equal(db.blocages.length, 1);
  });

  it("refuse les identifiants vides ou invalides et un sens inconnu", () => {
    const db = base();
    assert.equal(bloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "" }).ok, false);
    assert.equal(bloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "e 1/../" }).ok, false);
    assert.equal(bloquer(db, { par: "admin", particulierUserId: "p1", entrepriseUserId: "e1" }).ok, false);
    assert.equal((db.blocages || []).length, 0);
  });

  it("offerId invalide : gardé à null", () => {
    const db = base();
    bloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "e1", offerId: "<x>" });
    assert.equal(db.blocages[0].offerId, null);
  });

  it("portée : toute la paire particulier-entreprise, pas seulement le fil", () => {
    const db = base();
    bloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "e1", offerId: "o1" });
    assert.equal(paireBloquee(db, "p1", "e1"), true);
    assert.deepEqual(vueBlocagesParticulier(db, "p1").cles, ["radar:o1:e1", "radar:o2:e1"]);
    // Un autre particulier n'est pas concerné.
    assert.equal(paireBloquee(db, "p2", "e1"), false);
  });

  it("refus d'écrire : neutre pour la personne bloquée, explicite pour celle qui a bloqué", () => {
    const db = base();
    assert.equal(refusEcriture(db, { auteur: "entreprise", particulierUserId: "p1", entrepriseUserId: "e1" }), "");
    bloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "e1" });
    assert.equal(refusEcriture(db, { auteur: "entreprise", particulierUserId: "p1", entrepriseUserId: "e1" }), MESSAGE_BLOQUE_POUR_ENTREPRISE);
    assert.equal(MESSAGE_BLOQUE_POUR_ENTREPRISE, "Ce client n'accepte plus vos messages.");
    assert.equal(refusEcriture(db, { auteur: "particulier", particulierUserId: "p1", entrepriseUserId: "e1" }), MESSAGE_ENTREPRISE_BLOQUEE);

    bloquer(db, { par: "entreprise", particulierUserId: "p2", entrepriseUserId: "e1" });
    assert.equal(refusEcriture(db, { auteur: "particulier", particulierUserId: "p2", entrepriseUserId: "e1" }), MESSAGE_BLOQUE_POUR_PARTICULIER);
    assert.equal(refusEcriture(db, { auteur: "entreprise", particulierUserId: "p2", entrepriseUserId: "e1" }), MESSAGE_CLIENT_BLOQUE);
  });

  it("débloquer ne lève que son propre blocage", () => {
    const db = base();
    bloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "e1" });
    bloquer(db, { par: "entreprise", particulierUserId: "p1", entrepriseUserId: "e1" });
    assert.equal(debloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "e1" }), true);
    assert.deepEqual(etatBlocage(db, "p1", "e1"), { parParticulier: false, parEntreprise: true });
    assert.equal(debloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "e1" }), false);
  });

  it("messages : ceux de l'entreprise bloquée disparaissent chez le particulier, les siens restent", () => {
    const db = base();
    const avant = messagesVisiblesParticulier(db, "p1", db.chantierOffreMessages);
    assert.equal(avant, db.chantierOffreMessages);
    bloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "e1" });
    assert.deepEqual(messagesVisiblesParticulier(db, "p1", db.chantierOffreMessages).map((m) => m.id), ["m2", "m3"]);
  });

  it("messages : ceux du client bloqué disparaissent chez l'entreprise", () => {
    const db = base();
    bloquer(db, { par: "entreprise", particulierUserId: "p2", entrepriseUserId: "e1" });
    const proprietaire = (offerId) => db.chantierOffres.find((o) => o.id === offerId)?.userId;
    assert.deepEqual(messagesVisiblesEntreprise(db, "e1", db.chantierOffreMessages, proprietaire).map((m) => m.id), ["m1", "m2"]);
    // Message ancien sans particulierUserId : retrouvé par la demande.
    const ancien = [{ id: "m4", offerId: "o3", senderType: "particulier" }];
    assert.deepEqual(messagesVisiblesEntreprise(db, "e1", ancien, proprietaire), []);
    // Une autre entreprise n'est pas concernée.
    assert.equal(messagesVisiblesEntreprise(db, "e2", db.chantierOffreMessages, proprietaire).length, 3);
  });

  it("notifications : celles de l'entreprise bloquée sont masquées", () => {
    const db = base();
    bloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "e2" });
    assert.deepEqual(notificationsVisibles(db, "p1", db.notifications).map((n) => n.id), ["n1", "n3"]);
    assert.equal(notificationsVisibles(db, "p2", db.notifications).length, 3);
  });

  it("listes : entreprises bloquées, clients bloqués, et Radar des deux sens", () => {
    const db = base();
    bloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "e2" });
    bloquer(db, { par: "entreprise", particulierUserId: "p2", entrepriseUserId: "e2" });
    assert.deepEqual([...entreprisesBloqueesPar(db, "p1")], ["e2"]);
    assert.deepEqual([...particuliersBloquesPar(db, "e2")], ["p2"]);
    assert.deepEqual([...particuliersEnBlocage(db, "e2")].sort(), ["p1", "p2"]);
    assert.equal(particuliersEnBlocage(db, "e1").size, 0);
  });

  it("vue du particulier : nom de l'entreprise pris dans ses messages ou son positionnement", () => {
    const db = base();
    bloquer(db, { par: "particulier", particulierUserId: "p1", entrepriseUserId: "e2", offerId: "o2", maintenant: LE });
    assert.deepEqual(vueBlocagesParticulier(db, "p1").entreprises, [{ entrepriseUserId: "e2", nom: "Martin Plomberie", offerId: "o2", le: LE }]);
    assert.deepEqual(vueBlocagesParticulier(db, "p2"), { entreprises: [], cles: [] });
  });

  it("vue de l'entreprise : le client par sa demande et un nom court, jamais son identifiant", () => {
    const db = base();
    bloquer(db, { par: "entreprise", particulierUserId: "p1", entrepriseUserId: "e1", offerId: "o1", maintenant: LE });
    const v = vueBlocagesEntreprise(db, "e1");
    assert.deepEqual(v.clients, [{ offerId: "o1", nom: "Laura M.", le: LE }]);
    assert.deepEqual(v.cles, ["radar:o1", "radar:o2"]);
    assert.equal(JSON.stringify(v).includes("p1"), false);
  });

  it("on ne bloque qu'une entreprise en contact (message ou positionnement)", () => {
    const db = base();
    assert.equal(entrepriseEnContact(db, "p1", "e1"), true);
    assert.equal(entrepriseEnContact(db, "p1", "e2"), true);
    assert.equal(entrepriseEnContact(db, "p2", "e2"), false);
    assert.equal(entrepriseEnContact(db, "p1", "e9"), false);
  });
});
