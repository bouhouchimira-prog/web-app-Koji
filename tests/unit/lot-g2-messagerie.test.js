import assert from "node:assert/strict";
import {
  relancePossible, messageRelance, passerJetonsRendus, demanderAlertePlace, alertePlaceDemandee,
  passerAlertesPlace, notifierProposition, demandeReecriture, nettoyerReecriture
} from "../../lib/radar-suivi.js";
import { visiteIcs, dateIcs, texteIcs, nomFichierIcs, visitesConfirmees } from "../../lib/agenda-ics.js";
import { filtrerOffresRadar, metiersDesOffres, nombreFiltres, normaliserAlerte, alerteAccepte } from "../../lib/radar-filtres.js";
import { lirePiece, cheminPiece, piecesPubliques, cheminsDesMessages, texteDePiece } from "../../lib/pieces-radar.js";
import { auteurMessage, dernierVu } from "../../lib/messages-pro.js";
import { filDeLaCible, cibleSignalement } from "../../lib/moderation.js";
import { evenementDe } from "../../lib/compte-pro.js";
import { categorieDe } from "../../lib/notifications-pro.js";
import { notifVisiteConfirmee } from "../../lib/notifications-particulier.js";

// Lot G2 (2 déc. 2026) : lignes mineures de l'audit « messagerie et mise en
// relation » — relance, alerte de place libre, jetons rendus annoncés,
// propositions regroupées, .ics, filtres du Radar, pièces jointes, « vu »,
// nom de la personne qui écrit. Aucune base réelle, aucun appel à l'IA.

const PRO1 = "11111111-1111-4111-8111-111111111111";
const PRO2 = "22222222-2222-4222-8222-222222222222";
const CLIENT = "client-1";
const H = 3600000;
const iso = (ms) => new Date(ms).toISOString();
const T0 = Date.parse("2026-12-01T09:00:00.000Z");

const offre = (x = {}) => ({ id: "o1", userId: CLIENT, status: "Publiee", description: "Rénovation de la salle de bain", createdAt: iso(T0), publishedAt: iso(T0), ...x });
const position = (x = {}) => ({ offerId: "o1", entrepriseUserId: PRO1, status: "Active", jetons: 3, createdAt: iso(T0), ...x });

describe("lot G2 · Relancer le client (Mes positions)", () => {
  it("possible 48 h après le dernier message, une seule fois, tant que le client n'a pas répondu", () => {
    const pos = position();
    const messages = [{ offerId: "o1", entrepriseUserId: PRO1, senderType: "entreprise", createdAt: iso(T0) }];
    assert.equal(relancePossible(pos, { offre: offre(), messages, maintenant: iso(T0 + 24 * H) }).possible, false);
    assert.equal(relancePossible(pos, { offre: offre(), messages, maintenant: iso(T0 + 49 * H) }).possible, true);
    assert.equal(relancePossible({ ...pos, relanceLe: iso(T0 + 49 * H) }, { offre: offre(), messages, maintenant: iso(T0 + 60 * H) }).possible, false);
    const repondu = [...messages, { offerId: "o1", entrepriseUserId: PRO1, senderType: "particulier", createdAt: iso(T0 + 2 * H) }];
    assert.match(relancePossible(pos, { offre: offre(), messages: repondu, maintenant: iso(T0 + 49 * H) }).raison, /répondu/);
  });

  it("jamais après les 7 jours, ni sur une position retirée", () => {
    assert.equal(relancePossible(position(), { offre: offre(), messages: [], maintenant: iso(T0 + 8 * 24 * H) }).possible, false);
    assert.equal(relancePossible(position({ status: "Retiree" }), { offre: offre(), messages: [], maintenant: iso(T0 + 49 * H) }).possible, false);
  });

  it("le message proposé nomme la personne et l'entreprise, sans prix", () => {
    const m = messageRelance({ prenom: "Rui", entreprise: "Carrelages du Rhône" });
    assert.match(m, /Rui de Carrelages du Rhône/);
    assert.doesNotMatch(m, /€/);
  });
});

describe("lot G2 · jetons rendus et place libérée (tâche du matin)", () => {
  it("prévient une fois quand les jetons reviennent faute de réponse", () => {
    const db = { chantierOffres: [offre()], chantierPositionnements: [position()], chantierOffreMessages: [], notifications: [] };
    const maintenant = iso(T0 + 7 * 24 * H + H);
    const n = passerJetonsRendus(db, maintenant);
    assert.equal(n.length, 1);
    assert.equal(n[0].type, "radar.jetons_rendus");
    assert.equal(n[0].userId, PRO1);
    assert.match(n[0].title, /3 jetons rendus/);
    assert.equal(passerJetonsRendus(db, maintenant).length, 0, "une seule fois");
  });

  it("un rendu ancien est marqué sans notification ; une position en attente n'est pas touchée", () => {
    const db = { chantierOffres: [offre()], chantierPositionnements: [position()], chantierOffreMessages: [], notifications: [] };
    assert.equal(passerJetonsRendus(db, iso(T0 + 30 * 24 * H)).length, 0);
    assert.ok(db.chantierPositionnements[0].renduNotifieLe);
    const db2 = { chantierOffres: [offre()], chantierPositionnements: [position()], chantierOffreMessages: [], notifications: [] };
    assert.equal(passerJetonsRendus(db2, iso(T0 + 2 * 24 * H)).length, 0);
    assert.equal(db2.chantierPositionnements[0].renduNotifieLe, undefined);
  });

  it("« M'alerter si une place se libère » : une alerte, servie quand une place se rouvre", () => {
    const pleines = ["a", "b", "c"].map((e) => position({ entrepriseUserId: e, createdAt: iso(T0 + H) }));
    const db = { chantierOffres: [offre()], chantierPositionnements: pleines, chantierOffreMessages: [], notifications: [] };
    demanderAlertePlace(db, { offerId: "o1", entrepriseUserId: PRO2, maintenant: iso(T0 + 2 * H) });
    demanderAlertePlace(db, { offerId: "o1", entrepriseUserId: PRO2, maintenant: iso(T0 + 3 * H) });
    assert.equal(db.radarAlertesPlace.length, 1);
    assert.ok(alertePlaceDemandee(db, "o1", PRO2));
    assert.equal(passerAlertesPlace(db, iso(T0 + 4 * H)).length, 0, "toujours complet");
    pleines[0].status = "Retiree";
    const n = passerAlertesPlace(db, iso(T0 + 5 * H), { offerId: "o1" });
    assert.equal(n.length, 1);
    assert.equal(n[0].type, "radar.place_libre");
    assert.equal(n[0].actionUrl, "/marketplace/o1");
    assert.equal(db.radarAlertesPlace.length, 0);
  });

  it("une alerte sur une demande retirée ou choisie disparaît sans notification", () => {
    const db = { chantierOffres: [offre({ status: "Retiree" })], chantierPositionnements: [], chantierOffreMessages: [], notifications: [], radarAlertesPlace: [{ offerId: "o1", entrepriseUserId: PRO2 }] };
    assert.equal(passerAlertesPlace(db, iso(T0 + H)).length, 0);
    assert.equal(db.radarAlertesPlace.length, 0);
  });

  it("place libre : réglable comme « nouveau chantier » ; catégorie Radar dans les notifications", () => {
    assert.equal(evenementDe("radar.place_libre"), "chantier_zone");
    assert.equal(categorieDe("radar.place_libre"), "radar");
    assert.equal(categorieDe("radar.jetons_rendus"), "radar");
  });
});

describe("lot G2 · propositions reçues regroupées (CLI-04)", () => {
  it("le même jour : une seule notification non lue « 3 propositions reçues »", () => {
    const db = { notifications: [] };
    const o = offre();
    notifierProposition(db, { offre: o, entrepriseUserId: "a", entrepriseName: "Alpha", maintenant: "2026-12-02T08:00:00.000Z" });
    notifierProposition(db, { offre: o, entrepriseUserId: "b", entrepriseName: "Bêta", maintenant: "2026-12-02T10:00:00.000Z" });
    const n = notifierProposition(db, { offre: o, entrepriseUserId: "c", entrepriseName: "Gamma", maintenant: "2026-12-02T15:00:00.000Z" });
    assert.equal(db.notifications.length, 1);
    assert.equal(n.nombre, 3);
    assert.equal(n.title, "3 propositions reçues pour votre projet");
    assert.equal(n.message, "Alpha, Bêta, Gamma");
    assert.equal(n.offerId, "o1");
  });

  it("une proposition seule garde son texte ; lue ou un autre jour, une nouvelle notification", () => {
    const db = { notifications: [] };
    const o = offre();
    const a = notifierProposition(db, { offre: o, entrepriseUserId: "a", entrepriseName: "Alpha", maintenant: "2026-12-02T08:00:00.000Z" });
    assert.equal(a.title, "Alpha s'est positionnée sur votre chantier");
    a.read = true;
    notifierProposition(db, { offre: o, entrepriseUserId: "b", entrepriseName: "Bêta", maintenant: "2026-12-02T09:00:00.000Z" });
    notifierProposition(db, { offre: o, entrepriseUserId: "c", entrepriseName: "Gamma", maintenant: "2026-12-03T09:00:00.000Z" });
    assert.equal(db.notifications.length, 3);
  });
});

describe("lot G2 · Réécrire avec Koji (sans appel à l'IA)", () => {
  it("prépare la demande, ou rien sans texte", () => {
    assert.equal(demandeReecriture({ texte: "  " }), null);
    assert.match(demandeReecriture({ texte: "je pase mardi", metier: "Plomberie", ville: "Lyon" }), /Plomberie · Lyon[\s\S]*je pase mardi/);
  });
  it("nettoie la réponse ; vide : le texte de l'artisan", () => {
    assert.equal(nettoyerReecriture("« **Bonjour**, je passe mardi. »", "x"), "Bonjour, je passe mardi.");
    assert.equal(nettoyerReecriture("", "mon texte"), "mon texte");
  });
});

describe("lot G2 · Ajouter à mon agenda (.ics)", () => {
  it("un événement iCalendar complet, en UTC, avec rappel", () => {
    const ics = visiteIcs({ uid: "o1-p1", debut: "2026-12-04T13:00:00.000Z", titre: "Visite · Carrelages, Rhône", lieu: "12 rue X; Lyon", maintenant: "2026-12-02T10:00:00.000Z" });
    assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
    assert.match(ics, /DTSTART:20261204T130000Z\r\n/);
    assert.match(ics, /DTEND:20261204T140000Z\r\n/);
    assert.match(ics, /SUMMARY:Visite · Carrelages\\, Rhône\r\n/);
    assert.match(ics, /LOCATION:12 rue X\\; Lyon\r\n/);
    assert.match(ics, /UID:o1-p1@getkoji.io/);
    assert.match(ics, /TRIGGER:-PT1H/);
    assert.match(ics, /END:VCALENDAR\r\n$/);
  });
  it("lignes de 75 octets au plus ; date illisible : rien", () => {
    const ics = visiteIcs({ debut: "2026-12-04T13:00:00.000Z", description: "é".repeat(200) });
    for (const l of ics.split("\r\n")) assert.ok(new TextEncoder().encode(l).length <= 75, l);
    assert.equal(visiteIcs({ debut: "pas une date" }), "");
    assert.equal(dateIcs("x"), "");
    assert.equal(texteIcs("a\nb"), "a\\nb");
    assert.equal(nomFichierIcs("2026-12-04T13:00:00.000Z"), "visite-2026-12-04.ics");
  });
  it("visites confirmées et à venir d'un fil", () => {
    const messages = [
      { id: "p1", kind: "rdv_proposal", rdvDate: "2026-12-04T13:00:00.000Z" },
      { id: "r1", kind: "rdv_response", respondsToId: "p1", rdvStatus: "accepted" },
      { id: "p2", kind: "rdv_proposal", rdvDate: "2026-12-05T13:00:00.000Z" },
      { id: "r2", kind: "rdv_response", respondsToId: "p2", rdvStatus: "declined" },
      { id: "p3", kind: "rdv_proposal", rdvDate: "2026-11-05T13:00:00.000Z" },
      { id: "r3", kind: "rdv_response", respondsToId: "p3", rdvStatus: "accepted" }
    ];
    assert.deepEqual(visitesConfirmees(messages, "2026-12-02T10:00:00.000Z"), [{ id: "p1", rdvDate: "2026-12-04T13:00:00.000Z" }]);
  });
  it("la notification « visite confirmée » porte la date et le lieu", () => {
    const n = notifVisiteConfirmee({ id: "o1", address: "12 rue X, Lyon" }, { entrepriseUserId: PRO1, entrepriseName: "Alpha", rdvDate: "2026-12-04T13:00:00.000Z" });
    assert.equal(n.rdvDate, "2026-12-04T13:00:00.000Z");
    assert.equal(n.lieu, "12 rue X, Lyon");
  });
});

describe("lot G2 · filtres du Radar et « Me prévenir »", () => {
  const offres = [
    { id: "a", metier: "Plomberie", distanceKm: 4, prixRecommande: { ttc: 3000 } },
    { id: "b", metier: "Peinture", distanceKm: 18, prixRecommande: { ttc: 9000 } },
    { id: "c", metier: "plomberie", distanceKm: null, prixRecommande: null }
  ];
  it("distance, métier, prix ; sans distance ou sans prix, le chantier reste", () => {
    assert.deepEqual(filtrerOffresRadar(offres, { distanceMax: 10 }).map((o) => o.id), ["a", "c"]);
    assert.deepEqual(filtrerOffresRadar(offres, { metier: "Plomberie" }).map((o) => o.id), ["a", "c"]);
    assert.deepEqual(filtrerOffresRadar(offres, { prixMin: "5000" }).map((o) => o.id), ["b", "c"]);
    assert.deepEqual(filtrerOffresRadar(offres, { prixMax: 5000 }).map((o) => o.id), ["a", "c"]);
    assert.equal(nombreFiltres({ distanceMax: 10, metier: "x", prixMin: "", prixMax: 0 }), 2);
    assert.deepEqual(metiersDesOffres(offres), ["Peinture", "Plomberie"]);
  });
  it("l'alerte garde distance et métiers ; vide : pas d'alerte", () => {
    assert.equal(normaliserAlerte({}), null);
    assert.deepEqual(normaliserAlerte({ distanceMax: "20", metier: "Plomberie" }), { distanceMax: 20, metiers: ["Plomberie"] });
  });
  it("un nouveau chantier passe l'alerte selon le métier et la distance depuis la zone", () => {
    const zone = { lat: 45.76, lon: 4.84, radiusKm: 30 };
    const proche = { metier: "Plomberie sanitaire", lat: 45.77, lon: 4.85 };
    const loin = { metier: "Plomberie", lat: 45.95, lon: 4.84 };
    assert.equal(alerteAccepte(proche, null, zone), true);
    assert.equal(alerteAccepte(proche, { distanceMax: 10, metiers: ["plomberie"] }, zone), true);
    assert.equal(alerteAccepte(loin, { distanceMax: 10 }, zone), false);
    assert.equal(alerteAccepte(proche, { metiers: ["Peinture"] }, zone), false);
  });
});

describe("lot G2 · pièces jointes des fils du Radar", () => {
  const dataUrl = (type, octets) => `data:${type};base64,${Buffer.from(octets).toString("base64")}`;
  it("photo ou PDF, 4 Mo au plus, nom nettoyé", () => {
    const p = lirePiece({ nom: "devis/../attestation.pdf", dataUrl: dataUrl("application/pdf", "%PDF-1.4") });
    assert.equal(p.ext, "pdf");
    assert.equal(p.nom, "devis .. attestation.pdf");
    assert.match(lirePiece({ nom: "x.exe", dataUrl: dataUrl("application/x-msdownload", "MZ") }).erreur, /photo|PDF/);
    assert.match(lirePiece({ dataUrl: "pas une data url" }).erreur, /illisible/);
    assert.match(lirePiece({ dataUrl: dataUrl("image/jpeg", Buffer.alloc(4 * 1024 * 1024 + 1)) }).erreur, /4 Mo/);
    assert.equal(lirePiece({ dataUrl: dataUrl("image/png", "x") }).nom, "photo.png");
  });
  it("rangée par demande et entreprise ; liens signés seulement pour les chemins connus", () => {
    assert.equal(cheminPiece("o1", PRO1, "abc", "pdf"), `radar-pieces/o1/${PRO1}/abc.pdf`);
    assert.equal(cheminPiece("../o1", "x/y", "a b", "jpg"), "radar-pieces/o1/xy/ab.jpg");
    const messages = [{ pieces: [{ nom: "a.pdf", type: "application/pdf", path: "p/a" }] }, { pieces: [{ path: "p/a" }, { path: "p/b" }] }, {}];
    assert.deepEqual(cheminsDesMessages(messages), ["p/a", "p/b"]);
    assert.deepEqual(piecesPubliques(messages[0].pieces, new Map([["p/a", "https://lien"]])), [{ nom: "a.pdf", type: "application/pdf", url: "https://lien" }]);
    assert.deepEqual(piecesPubliques(undefined), []);
    assert.equal(texteDePiece("a.pdf"), "Pièce jointe : a.pdf");
  });
});

describe("lot G2 · « vu », nom de la personne qui écrit, signalement d'une page", () => {
  it("vu : seulement sous le dernier message envoyé, s'il a été lu après", () => {
    const m = [
      { id: "1", le: "2026-12-02T08:00:00Z", entreprise: true },
      { id: "2", le: "2026-12-02T09:00:00Z", entreprise: false },
      { id: "3", le: "2026-12-02T10:00:00Z", entreprise: true }
    ];
    assert.equal(dernierVu(m, "2026-12-02T11:00:00Z"), "3");
    assert.equal(dernierVu(m, "2026-12-02T09:30:00Z"), "");
    assert.equal(dernierVu(m, ""), "");
    const client = [{ id: "a", createdAt: "2026-12-02T08:00:00Z", senderType: "particulier" }];
    assert.equal(dernierVu(client, "2026-12-02T08:30:00Z", (x) => x.senderType === "particulier"), "a");
  });
  it("auteur : prénom et initiale, jamais d'e-mail", () => {
    assert.equal(auteurMessage({ firstName: "Rui", lastName: "Costa" }), "Rui C.");
    assert.equal(auteurMessage({ firstName: "Bilal" }), "Bilal");
    assert.equal(auteurMessage({ lastName: "Costa" }), "");
    assert.equal(auteurMessage({ firstName: "rui@x.fr" }), "");
    assert.equal(auteurMessage(undefined), "");
  });
  it("page publique signalée : cible gardée, sans fil", () => {
    const cible = cibleSignalement({ cible: { type: "page_kojipage", id: "carrelages-du-rhone" } }, "");
    assert.deepEqual(cible, { type: "page_kojipage", id: "carrelages-du-rhone" });
    assert.equal(filDeLaCible(cible), null);
  });
});
