import assert from "node:assert/strict";
import {
  nomClient, notifierEntreprise, notifMessageClient, notifVisiteRefusee, notifPhotosDebloquees, notifChoix,
  notifDemandeRetiree, notifNouveauChantier, notifMessageDevis, notifKojiPage
} from "../../lib/notifications-entreprise.js";
import { choisirEntreprise, etatChoix, filFerme, retirerDemande } from "../../lib/choix-entreprise.js";
import { etatPosition, soldeJetons } from "../../lib/radar-jetons.js";
import { decisionPush, evenementDe, prefsDefaut } from "../../lib/compte-pro.js";
import { pushsAPreparer } from "../../lib/compte-serveur.js";
import { categorieDe } from "../../lib/notifications-pro.js";

// Lot C (2 déc. 2026) : mise en relation — notifications de l'entreprise,
// choix d'une entreprise, demande retirée, refus de visite et jetons, push
// Koji Pro. Aucune base réelle, aucun envoi.

const PRO1 = "11111111-1111-4111-8111-111111111111";
const PRO2 = "22222222-2222-4222-8222-222222222222";
const PRO3 = "33333333-3333-4333-8333-333333333333";
const MAINTENANT = "2026-12-02T10:00:00.000Z";

function base() {
  return {
    chantierOffres: [{ id: "o1", userId: "p1", clientName: "Claire Martin", description: "Rénovation de la salle de bain", status: "Publiee", publishedAt: "2026-11-30T10:00:00.000Z", createdAt: "2026-11-30T10:00:00.000Z" }],
    chantierPositionnements: [
      { id: "pos1", offerId: "o1", entrepriseUserId: PRO1, status: "Active", jetons: 3, createdAt: "2026-12-01T09:00:00.000Z", entrepriseSnapshot: { raisonSociale: "ABL" } },
      { id: "pos2", offerId: "o1", entrepriseUserId: PRO2, status: "Active", jetons: 3, createdAt: "2026-12-01T10:00:00.000Z", entrepriseSnapshot: { raisonSociale: "Rénov Est" } },
      { id: "pos3", offerId: "o1", entrepriseUserId: PRO3, status: "Active", jetons: 3, createdAt: "2026-12-01T11:00:00.000Z", entrepriseSnapshot: { raisonSociale: "Bati" } }
    ],
    chantierOffreMessages: [
      // PRO3 a une visite confirmée : ses jetons sont débités.
      { id: "m1", offerId: "o1", entrepriseUserId: PRO3, senderType: "entreprise", kind: "rdv_proposal", rdvDate: "2026-12-05T13:00:00.000Z", createdAt: "2026-12-01T11:00:00.000Z" },
      { id: "m2", offerId: "o1", entrepriseUserId: PRO3, senderType: "particulier", kind: "rdv_response", respondsToId: "m1", rdvStatus: "accepted", createdAt: "2026-12-01T12:00:00.000Z" }
    ],
    notifications: [],
    blocages: []
  };
}

describe("lot C · notifications Koji Pro de la mise en relation", () => {
  it("nomme le client par son prénom et l'initiale, jamais son nom complet ni son e-mail", () => {
    assert.equal(nomClient("Claire Martin"), "Claire M.");
    assert.equal(nomClient("Claire"), "Claire");
    assert.equal(nomClient("claire@exemple.fr"), "Le client");
    assert.equal(nomClient(""), "Le client");
  });

  it("le client écrit : une notification radar.message vers le fil, qui ne s'empile pas", () => {
    const db = base();
    const offre = db.chantierOffres[0];
    notifierEntreprise(db, notifMessageClient(offre, { entrepriseUserId: PRO1, texte: "Bonjour, je suis disponible mardi" }), { particulierUserId: "p1", maintenant: MAINTENANT });
    notifierEntreprise(db, notifMessageClient(offre, { entrepriseUserId: PRO1, texte: "Et mercredi aussi" }), { particulierUserId: "p1", maintenant: MAINTENANT });
    assert.equal(db.notifications.length, 1, "une seule notification non lue par fil");
    const n = db.notifications[0];
    assert.equal(n.type, "radar.message");
    assert.equal(n.accountType, "entreprise");
    assert.equal(n.userId, PRO1);
    assert.equal(n.title, "Claire M. vous a écrit");
    assert.equal(n.message, "Et mercredi aussi");
    assert.equal(n.actionUrl, "/messages?fil=radar%3Ao1");
    assert.equal(evenementDe(n.type), "message_client", "part par e-mail et téléphone selon les réglages");
  });

  it("rien pour une entreprise bloquée par le client, ou qui l'a bloqué", () => {
    const db = base();
    db.blocages = [{ par: "entreprise", particulierUserId: "p1", entrepriseUserId: PRO1 }];
    assert.equal(notifierEntreprise(db, notifMessageClient(db.chantierOffres[0], { entrepriseUserId: PRO1, texte: "?" }), { particulierUserId: "p1" }), null);
    assert.equal(db.notifications.length, 0);
  });

  it("refus de visite, photos débloquées, choix, retrait : chaque type a son événement réglable", () => {
    const offre = base().chantierOffres[0];
    const refus = notifVisiteRefusee(offre, { entrepriseUserId: PRO1, rdvDate: "2026-12-05T13:00:00.000Z" });
    assert.match(refus.title, /^Le client a refusé la visite du samedi 5 décembre/);
    assert.equal(refus.actionLabel, "Proposer un autre créneau");
    assert.equal(notifPhotosDebloquees(offre, { entrepriseUserId: PRO1 }).type, "radar.photos");
    assert.equal(notifChoix(offre, { entrepriseUserId: PRO1, retenue: true }).title, "Le client vous a choisi");
    assert.match(notifChoix(offre, { entrepriseUserId: PRO2, jetons: 3 }).message, /3 jetons rendus$/);
    assert.match(notifDemandeRetiree(offre, { entrepriseUserId: PRO2, jetons: 1 }).message, /1 jeton rendu$/);
    assert.equal(notifMessageDevis({ id: "q1", userId: PRO1, client: "Paul Durand" }, { texte: "Bonjour" }).actionUrl, "/messages?fil=devis%3Aq1");
    assert.equal(notifKojiPage({ id: "lead-1", userId: PRO1, name: "Ana Lopes" }, { visite: "accepted" }).type, "site.visite");
    assert.equal(notifKojiPage({ id: "lead-1", userId: PRO1, name: "Ana Lopes" }, { texte: "Merci" }).actionUrl, "/messages?fil=kojipage%3Alead-1");
    for (const type of ["radar.rdv_refuse", "radar.photos", "radar.retenu", "radar.non_retenu", "radar.retiree", "site.message", "site.visite", "quote.message"]) {
      assert.equal(evenementDe(type), "message_client", type);
      assert.ok(["radar", "rdv", "message", "devis"].includes(categorieDe(type)), type);
    }
  });

  it("nouveau chantier : radar.offre, réglage « Un nouveau chantier dans votre zone »", () => {
    const n = notifNouveauChantier({ id: "o9", metier: "Plomberie", postalCode: "75010", city: "Paris", description: "Fuite sous évier" }, PRO1);
    assert.equal(n.type, "radar.offre");
    assert.equal(evenementDe(n.type), "chantier_zone");
    assert.equal(n.title, "Nouveau chantier dans votre zone · Plomberie");
    assert.equal(n.message, "75010 Paris · Fuite sous évier");
    assert.equal(n.actionUrl, "/marketplace/o9");
  });
});

describe("lot C · push Koji Pro (réglage « Téléphone »)", () => {
  it("part pour un type réglable, pas pendant le silence, pas si le téléphone est coupé", () => {
    assert.equal(decisionPush(undefined, "radar.message", "2026-12-02T10:00:00.000Z"), true);
    assert.equal(decisionPush(undefined, "radar.message", "2026-12-02T21:30:00.000Z"), false, "silence du soir");
    assert.equal(decisionPush({ silence: false }, "radar.message", "2026-12-02T21:30:00.000Z"), true);
    const prefs = prefsDefaut();
    prefs.evenements.message_client.telephone = false;
    assert.equal(decisionPush(prefs, "radar.message", "2026-12-02T10:00:00.000Z"), false);
    assert.equal(decisionPush(undefined, "radar.expertise_publiee", "2026-12-02T10:00:00.000Z"), false, "type non réglable");
  });

  it("prépare chaque notification neuve une seule fois, jamais celles d'un particulier", () => {
    const db = {
      notifications: [
        { id: "a", userId: PRO1, type: "radar.message", createdAt: MAINTENANT },
        { id: "b", userId: "p1", accountType: "particulier", type: "radar.message", createdAt: MAINTENANT },
        { id: "c", userId: PRO2, type: "radar.offre", createdAt: "2026-12-02T08:00:00.000Z" },
        { id: "d", userId: "client-123", type: "radar.message", createdAt: MAINTENANT },
        { id: "e", userId: PRO3, type: "site.lead", createdAt: MAINTENANT }
      ],
      comptePrefs: { [PRO3]: { notifications: { evenements: { message_client: { telephone: false } } } } }
    };
    const envois = pushsAPreparer(db, MAINTENANT);
    assert.deepEqual(envois.map((n) => n.id), ["a"]);
    assert.equal(db.notifications[0].push, "envoye");
    assert.equal(db.notifications[4].push, "aucun", "téléphone coupé : marquée, rien n'est envoyé");
    assert.equal(db.notifications[1].push, undefined);
    assert.equal(db.notifications[2].push, undefined, "trop ancienne");
    assert.equal(pushsAPreparer(db, MAINTENANT).length, 0, "jamais deux fois");
  });
});

describe("lot C · choisir une entreprise, retirer sa demande", () => {
  it("ce que le client peut faire selon l'état de sa demande", () => {
    const db = base();
    assert.deepEqual(etatChoix(db.chantierOffres[0], db.chantierPositionnements), { peutChoisir: true, peutRetirer: true });
    assert.deepEqual(etatChoix({ id: "o1", status: "Publiee" }, []), { peutChoisir: false, peutRetirer: true });
    assert.deepEqual(etatChoix({ id: "o1", status: "Retiree" }, db.chantierPositionnements), { peutChoisir: false, peutRetirer: false });
    assert.deepEqual(etatChoix({ id: "o1", status: "Attribuee", attribueeA: PRO1 }, db.chantierPositionnements), { peutChoisir: false, peutRetirer: false });
  });

  it("choisir : attribueeA écrit, les autres « Non retenu » avec leurs jetons réservés rendus", () => {
    const db = base();
    const offre = db.chantierOffres[0];
    const avant = soldeJetons({ palier: "pro", positions: [etatPosition(db.chantierPositionnements[1], { offre, messages: db.chantierOffreMessages, maintenant: MAINTENANT })], maintenant: MAINTENANT });
    assert.equal(avant.reserves, 3);
    const r = choisirEntreprise(db, offre, PRO1, MAINTENANT);
    assert.equal(r.ok, true);
    assert.equal(offre.attribueeA, PRO1);
    assert.equal(offre.attribueeLe, MAINTENANT);
    assert.equal(offre.status, "Attribuee");

    const e1 = etatPosition(db.chantierPositionnements[0], { offre, messages: db.chantierOffreMessages, maintenant: MAINTENANT });
    const e2 = etatPosition(db.chantierPositionnements[1], { offre, messages: db.chantierOffreMessages, maintenant: MAINTENANT });
    const e3 = etatPosition(db.chantierPositionnements[2], { offre, messages: db.chantierOffreMessages, maintenant: MAINTENANT });
    assert.equal(e1.etat, "retenu");
    assert.equal(e1.termine, false, "la retenue continue (visite, devis)");
    assert.equal(e1.jetons.etat, "rendus", "rien de débité sans visite confirmée");
    assert.equal(e2.etat, "non-retenu");
    assert.equal(e2.libelle, "Non retenu");
    assert.equal(e2.jetons.etat, "rendus");
    assert.equal(e3.etat, "rdv", "visite confirmée : jetons débités, inchangés");
    assert.equal(soldeJetons({ palier: "pro", positions: [e2], maintenant: MAINTENANT }).reserves, 0);

    const types = db.notifications.map((n) => `${n.userId}:${n.type}`).sort();
    assert.deepEqual(types, [`${PRO1}:radar.retenu`, `${PRO2}:radar.non_retenu`, `${PRO3}:radar.non_retenu`].sort());
    assert.match(db.notifications.find((n) => n.userId === PRO2).message, /3 jetons rendus/);
    assert.doesNotMatch(db.notifications.find((n) => n.userId === PRO3).message, /rendu/, "jetons débités : rien n'est rendu");
    assert.deepEqual(choisirEntreprise(db, offre, PRO2, MAINTENANT), { erreur: "Cette demande n'attend plus de choix.", code: 409 });
  });

  it("choisir une entreprise qui n'a pas répondu est refusé", () => {
    const db = base();
    assert.equal(choisirEntreprise(db, db.chantierOffres[0], "inconnue", MAINTENANT).code, 404);
    assert.equal(db.chantierOffres[0].attribueeA, undefined);
  });

  it("retirer : « Retirée » côté Pro, jetons réservés rendus, entreprises prévenues", () => {
    const db = base();
    const offre = db.chantierOffres[0];
    assert.equal(retirerDemande(db, offre, MAINTENANT).ok, true);
    assert.equal(offre.status, "Retiree");
    assert.equal(offre.retireeLe, MAINTENANT);
    const e1 = etatPosition(db.chantierPositionnements[0], { offre, messages: db.chantierOffreMessages, maintenant: MAINTENANT });
    assert.equal(e1.etat, "retiree");
    assert.equal(e1.etape, "Le client a retiré sa demande");
    assert.equal(e1.jetons.etat, "rendus");
    assert.equal(db.notifications.filter((n) => n.type === "radar.retiree").length, 3);
    assert.equal(retirerDemande(db, offre, MAINTENANT).code, 409, "une seule fois");
  });

  it("une demande fermée ne reçoit plus les messages des entreprises écartées", () => {
    assert.equal(filFerme({ status: "Retiree" }, PRO1), "Le client a retiré sa demande.");
    assert.equal(filFerme({ status: "Attribuee", attribueeA: PRO1 }, PRO2), "Le client a choisi une autre entreprise.");
    assert.equal(filFerme({ status: "Attribuee", attribueeA: PRO1 }, PRO1), "");
    assert.equal(filFerme({ status: "Publiee" }, PRO1), "");
  });
});

describe("lot C · refus de visite et règle des 7 jours", () => {
  it("un simple refus n'est pas une réponse : les jetons sont rendus au 7e jour, pas au 15e", () => {
    const pos = { offerId: "o1", entrepriseUserId: PRO1, status: "Active", jetons: 3, createdAt: "2026-12-01T09:00:00.000Z" };
    const offre = { id: "o1", status: "Publiee", publishedAt: "2026-11-30T10:00:00.000Z" };
    const proposition = { id: "r1", offerId: "o1", entrepriseUserId: PRO1, senderType: "entreprise", kind: "rdv_proposal", rdvDate: "2026-12-04T13:00:00.000Z", createdAt: "2026-12-01T09:00:00.000Z" };
    const refus = { id: "r2", offerId: "o1", entrepriseUserId: PRO1, senderType: "particulier", kind: "rdv_response", respondsToId: "r1", rdvStatus: "declined", createdAt: "2026-12-01T18:00:00.000Z" };
    const apresRefus = etatPosition(pos, { offre, messages: [proposition, refus], maintenant: "2026-12-02T10:00:00.000Z" });
    assert.equal(apresRefus.jetons.etat, "reserves");
    assert.equal(apresRefus.jetons.rendusLe, "2026-12-08T09:00:00.000Z", "7 jours après la proposition");
    assert.equal(etatPosition(pos, { offre, messages: [proposition, refus], maintenant: "2026-12-08T10:00:00.000Z" }).etat, "expiree");
    // Un vrai message du client prolonge jusqu'à la fin du chantier (15 jours).
    const ecrit = { id: "r3", offerId: "o1", entrepriseUserId: PRO1, senderType: "particulier", kind: "text", createdAt: "2026-12-01T19:00:00.000Z" };
    assert.equal(etatPosition(pos, { offre, messages: [proposition, refus, ecrit], maintenant: "2026-12-02T10:00:00.000Z" }).jetons.rendusLe, "2026-12-15T10:00:00.000Z");
  });
});
