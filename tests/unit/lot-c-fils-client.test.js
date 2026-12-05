import assert from "node:assert/strict";
import {
  ecrireKojiPage, filDevis, filKojiPage, lireFil, messageDevis, messagesKojiPage, notifMessageDevisClient,
  notifReponseKojiPage, repondreVisiteKojiPage
} from "../../lib/fils-client.js";
import { compteParticulierPourDemande, confirmationDemande } from "../../lib/compte-particulier-demande.js";
import { correspondZoneMetier, entreprisesAPrevenir, estCompteKojiPro, zoneDe } from "../../lib/radar-diffusion.js";
import { comparaison, delaiReponse, projetOffre } from "../../lib/projets-client.js";
import { corpsTraduit } from "../../lib/traduction-envoi.js";
import { actionsNotification, estPourClient } from "../../lib/notifications-client.js";
import { familleDuType } from "../../lib/notifications-particulier-envoi.js";

// Lot C (2 déc. 2026) : fils « devis » et « KojiPage » de Koji Client,
// espace créé à l'envoi d'une demande, alerte « nouveau chantier » ciblée,
// comparaison (choix, KojiPage, délai de réponse), traduction à l'envoi.

const MAINTENANT = "2026-12-02T10:00:00.000Z";

describe("lot C · clés des fils de Koji Client", () => {
  it("lit les trois sortes de fils", () => {
    assert.deepEqual(lireFil("devis:q-1"), { type: "devis", id: "q-1" });
    assert.deepEqual(lireFil("kojipage:lead-17"), { type: "kojipage", id: "lead-17" });
    assert.deepEqual(lireFil("radar-1:11111111-1111-4111-8111-111111111111"), { type: "radar", offerId: "radar-1", entrepriseUserId: "11111111-1111-4111-8111-111111111111" });
    assert.equal(lireFil("devis:"), null);
    assert.equal(lireFil("devis:a b"), null);
    assert.equal(lireFil(""), null);
  });
});

describe("lot C · fil d'un devis (quote_messages)", () => {
  const quote = { id: "q1", userId: "e1", projectId: "c1", company: { name: "ABL Expert Renov" }, project: { title: "Salle de bain" } };
  const lignes = [
    { id: "2", quote_id: "q1", text: "Le receveur est posé.", author_name: "Rui C.", author_email: "Contact@ABL.fr", created_at: "2026-12-01T09:00:00.000Z", quote_message_attachments: [{ original_name: "photo.jpg", signedUrl: "https://x/photo.jpg" }] },
    { id: "1", quote_id: "q1", text: "Bonjour, où en est-on ?", author_name: "Claire", author_email: "claire@exemple.fr", created_at: "2026-11-30T09:00:00.000Z" }
  ];

  it("l'entreprise est reconnue à l'adresse de son compte, comme dans Koji Pro", () => {
    const m = messageDevis(lignes[0], "contact@abl.fr");
    assert.equal(m.senderType, "entreprise");
    assert.equal(m.auteur, "Rui C.");
    assert.deepEqual(m.pieces, [{ nom: "photo.jpg", type: "", url: "https://x/photo.jpg" }]);
    assert.equal(messageDevis(lignes[1], "contact@abl.fr").senderType, "particulier");
    assert.equal(messageDevis(lignes[0], "").senderType, "particulier", "sans adresse connue, rien n'est attribué à l'entreprise");
  });

  it("le fil : même forme que les fils Radar, trié, non lu seulement s'il y a un message de l'entreprise", () => {
    const f = filDevis(quote, lignes, { emailEntreprise: "contact@abl.fr", nonLu: true });
    assert.equal(f.type, "devis");
    assert.equal(f.cle, "devis:q1");
    assert.equal(f.entrepriseSnapshot.raisonSociale, "ABL Expert Renov");
    assert.equal(f.offre.titre, "Salle de bain");
    assert.deepEqual(f.messages.map((m) => m.id), ["1", "2"]);
    assert.equal(f.unread, true);
    assert.equal(f.bloque, false);
    const vide = filDevis(quote, [], { emailEntreprise: "contact@abl.fr", nonLu: true });
    assert.equal(vide.messages.length, 0, "fil vide : le client peut écrire le premier");
    assert.equal(vide.unread, false);
  });

  it("la notification du client ouvre le fil dans Koji Client", () => {
    const n = notifMessageDevisClient(quote, { texte: "Le receveur est posé." });
    assert.equal(n.type, "company.reply");
    assert.equal(n.title, "ABL Expert Renov vous a écrit");
    assert.equal(n.actionUrl, "/client/messages?fil=devis%3Aq1");
    assert.equal(n.quoteId, "q1");
    assert.ok(estPourClient(n));
    assert.equal(familleDuType(n.type), "messages", "push du particulier selon ses réglages");
    assert.equal(actionsNotification(n).principale.lien, "/client/messages?fil=devis%3Aq1");
  });
});

describe("lot C · demande KojiPage reliée à l'espace Koji", () => {
  function lead() {
    return {
      id: "lead-1", userId: "e1", name: "Ana Lopes", email: "ana@exemple.fr", prestation: "Salle de bain", message: "Refaire la douche",
      createdAt: "2026-11-30T09:00:00.000Z", clientUserId: "client-1",
      messages: [
        { texte: "Bonjour, je peux passer.", le: "2026-11-30T10:00:00.000Z", entreprise: true },
        { id: "lead-1-2", texte: "Visite proposée le jeudi 3 décembre à 14 h 00.", le: "2026-12-01T09:00:00.000Z", entreprise: true, kind: "rdv_proposal", rdvDate: "2026-12-03T13:00:00.000Z", eventId: "ev1" }
      ]
    };
  }

  it("le fil : la demande, les réponses, la visite à accepter", () => {
    const f = filKojiPage(lead(), { nomEntreprise: "ABL", nonLu: true });
    assert.equal(f.cle, "kojipage:lead-1");
    assert.equal(f.demanderAdresse, true, "l'adresse exacte sera demandée à la confirmation");
    assert.deepEqual(f.messages.map((m) => [m.id, m.senderType, m.kind]), [["lead-1-0", "particulier", "text"], ["lead-1-1", "entreprise", "text"], ["lead-1-2", "entreprise", "rdv_proposal"]]);
    assert.equal(f.unread, true);
  });

  it("le client écrit : son message entre dans le fil, côté client", () => {
    const d = lead();
    const e = ecrireKojiPage(d, "Merci, jeudi me va.", { maintenant: MAINTENANT });
    assert.equal(e.id, "lead-1-3");
    assert.equal(e.entreprise, false);
    assert.equal(messagesKojiPage(d).at(-1).senderType, "particulier");
  });

  it("confirmer la visite demande l'adresse exacte, une seule fois", () => {
    const d = lead();
    assert.deepEqual(repondreVisiteKojiPage(d, { respondsToId: "lead-1-2", rdvStatus: "accepted", maintenant: MAINTENANT }), { erreur: "adresse_requise", code: 400 });
    const r = repondreVisiteKojiPage(d, { respondsToId: "lead-1-2", rdvStatus: "accepted", adresseExacte: "12  rue des Lilas, 75010 Paris", maintenant: MAINTENANT });
    assert.equal(r.proposition.eventId, "ev1");
    assert.equal(r.entree.kind, "rdv_response");
    assert.equal(r.entree.rdvStatus, "accepted");
    assert.equal(d.adresseExacte, "12 rue des Lilas, 75010 Paris");
    assert.equal(d.visite.confirmeeLe, MAINTENANT);
    assert.equal(repondreVisiteKojiPage(d, { respondsToId: "lead-1-2", rdvStatus: "declined", maintenant: MAINTENANT }).code, 404, "déjà traitée");
  });

  it("refuser ne demande pas d'adresse ; une proposition passée ou d'un autre fil est refusée", () => {
    const d = lead();
    assert.equal(repondreVisiteKojiPage(d, { respondsToId: "lead-1-2", rdvStatus: "declined", maintenant: MAINTENANT }).entree.rdvStatus, "declined");
    assert.equal(d.visite.refuseeLe, MAINTENANT);
    assert.equal(repondreVisiteKojiPage(lead(), { respondsToId: "lead-1-2", rdvStatus: "accepted", adresseExacte: "12 rue des Lilas", maintenant: "2026-12-04T10:00:00.000Z" }).code, 400);
    assert.equal(repondreVisiteKojiPage(lead(), { respondsToId: "lead-1-1", rdvStatus: "declined", maintenant: MAINTENANT }).code, 404);
  });

  it("la réponse de l'entreprise arrive dans Koji Client", () => {
    const n = notifReponseKojiPage(lead(), { nomEntreprise: "ABL", texte: "Visite proposée", visite: true });
    assert.equal(n.title, "ABL vous propose une visite");
    assert.equal(n.actionUrl, "/client/messages?fil=kojipage%3Alead-1");
    assert.equal(n.leadId, "lead-1");
    assert.equal(notifReponseKojiPage(lead(), { nomEntreprise: "ABL", declinee: true }).title, "ABL ne peut pas prendre votre demande");
  });
});

describe("lot C · espace Koji créé ou relié à l'envoi", () => {
  const id = () => "client-neuf";

  it("crée un compte sans mot de passe, inactif jusqu'au code reçu par e-mail", () => {
    const db = { users: [] };
    const r = compteParticulierPourDemande(db, { email: " Ana@Exemple.fr ", nom: "Ana Lopes", telephone: "06 12", source: "kojipage", maintenant: MAINTENANT, nouvelId: id, identifiant: "Koji-CH1234" });
    assert.equal(r.cree, true);
    assert.equal(r.user.email, "ana@exemple.fr");
    assert.equal(r.user.accountType, "particulier");
    assert.equal(r.user.isActive, false);
    assert.equal(r.user.passwordHash, undefined);
    assert.equal(r.user.personal.firstName, "Ana");
    assert.equal(db.users.length, 1);
  });

  it("relie le compte existant sans rien y changer ; jamais une adresse Koji Pro ni un compte suspendu", () => {
    const existant = { id: "client-1", email: "ana@exemple.fr", accountType: "particulier", isActive: true, passwordHash: "h" };
    const db = { users: [existant, { id: "pro", email: "pro@abl.fr", accountType: "entreprise" }, { id: "s", email: "s@x.fr", accountType: "particulier", suspendu: true }] };
    const r = compteParticulierPourDemande(db, { email: "ANA@exemple.fr", nouvelId: id });
    assert.equal(r.cree, false);
    assert.equal(r.user, existant);
    assert.equal(existant.passwordHash, "h");
    assert.equal(compteParticulierPourDemande(db, { email: "pro@abl.fr", nouvelId: id }), null);
    assert.equal(compteParticulierPourDemande(db, { email: "s@x.fr", nouvelId: id }), null);
    assert.equal(compteParticulierPourDemande(db, { email: "pas-une-adresse", nouvelId: id }), null);
    assert.equal(db.users.length, 3);
  });

  it("la page dit où arrivera la réponse", () => {
    assert.match(confirmationDemande({ espaceKoji: true, connecte: true }, "ABL").texte, /espace Koji/);
    assert.equal(confirmationDemande({ espaceKoji: true }, "ABL").lien, "/login?type=particulier");
    assert.equal(confirmationDemande({}, "ABL").texte, "ABL vous répond par téléphone.");
  });
});

describe("lot C · alerte « nouveau chantier » : Koji Pro, zone et métier", () => {
  const offre = { id: "o1", userId: "p1", metier: "Plomberie", lat: 48.87, lon: 2.36 };
  const pro = (id, extra = {}) => ({ id, email: `${id}@pro.fr`, is_pro: true, account_type: "entreprise", business_info: {}, ...extra });

  it("reconnaît un compte Koji Pro", () => {
    assert.equal(estCompteKojiPro(pro("a")), true);
    assert.equal(estCompteKojiPro(pro("b", { is_pro: false })), false);
    assert.equal(estCompteKojiPro(pro("c", { account_type: "particulier" })), false);
    assert.equal(estCompteKojiPro(pro("d", { business_info: { _accountType: "particulier" } })), false);
  });

  it("zone et métier : même règle que la liste du Radar", () => {
    assert.equal(zoneDe({}), null);
    assert.equal(zoneDe({ zoneLat: "", zoneLon: "" }), null);
    const paris = zoneDe({ zoneLat: 48.86, zoneLon: 2.35, zoneRadiusKm: 10 });
    assert.equal(correspondZoneMetier(offre, paris, ["Plombier", "plomberie"]), true);
    assert.equal(correspondZoneMetier(offre, paris, ["Électricité"]), false);
    assert.equal(correspondZoneMetier(offre, zoneDe({ zoneLat: 45.76, zoneLon: 4.83, zoneRadiusKm: 30 }), []), false, "Lyon est trop loin");
  });

  it("ne prévient ni les particuliers, ni hors zone, ni une entreprise en blocage", () => {
    const rows = [
      pro("a", { business_info: { zoneLat: 48.86, zoneLon: 2.35, zoneRadiusKm: 10, _professions: ["Plomberie"] } }),
      pro("b", { business_info: { _professions: ["Peinture"] } }),
      pro("c", { is_pro: false }),
      pro("d"),
      pro("e")
    ];
    const db = { blocages: [{ par: "particulier", particulierUserId: "p1", entrepriseUserId: "e" }], comptePrefs: { d: { notifications: { evenements: { chantier_zone: { email: false } } } } } };
    const r = entreprisesAPrevenir(rows, offre, db);
    assert.deepEqual(r.map((x) => x.id), ["a", "d"]);
    assert.equal(r.find((x) => x.id === "a").parEmail, true);
    assert.equal(r.find((x) => x.id === "d").parEmail, false, "réglage e-mail coupé : notification seulement");
  });
});

describe("lot C · comparaison : choix, KojiPage, délai de réponse", () => {
  const offre = { id: "o1", userId: "p1", status: "Publiee", publishedAt: "2026-11-25T10:00:00.000Z", createdAt: "2026-11-25T10:00:00.000Z", ouvrages: [{ room: "Salle de bain" }], city: "Paris", postalCode: "75010" };
  const positions = [
    { offerId: "o1", entrepriseUserId: "e1", status: "Active", createdAt: "2026-11-26T10:00:00.000Z", entrepriseSnapshot: { raisonSociale: "ABL" } },
    { offerId: "o1", entrepriseUserId: "e2", status: "Active", createdAt: "2026-11-27T10:00:00.000Z", entrepriseSnapshot: { raisonSociale: "Rénov Est" } }
  ];
  const msg = (offerId, senderType, createdAt) => ({ offerId, entrepriseUserId: "e1", senderType, createdAt });

  it("délai de réponse : médiane, rien d'inventé sans au moins deux réponses", () => {
    const tous = [
      msg("o1", "particulier", "2026-11-26T10:00:00.000Z"), msg("o1", "entreprise", "2026-11-26T12:00:00.000Z"),
      msg("o2", "particulier", "2026-11-20T08:00:00.000Z"), msg("o2", "entreprise", "2026-11-20T11:00:00.000Z"),
      msg("o3", "particulier", "2026-11-10T08:00:00.000Z"), msg("o3", "entreprise", "2026-11-10T08:20:00.000Z")
    ];
    assert.equal(delaiReponse(tous, "e1"), "répond en général en 2 h");
    assert.equal(delaiReponse(tous.slice(0, 2), "e1"), "");
    assert.equal(delaiReponse(tous, "e2"), "");
  });

  it("chaque proposition porte la KojiPage, le délai et le choix ; la demande dit ce qui reste possible", () => {
    const vue = comparaison(offre, { positions, sites: new Map([["e1", "abl-renov"]]), maintenant: MAINTENANT });
    assert.deepEqual(vue.propositions[0].kojiPage, { page: "/site/abl-renov", carte: "/site/abl-renov/carte" });
    assert.equal(vue.propositions[1].kojiPage, null);
    assert.equal(vue.propositions[0].choisie, false);
    assert.equal(vue.peutChoisir, true);
    assert.equal(vue.peutRetirer, true);
    assert.equal(vue.propositions[0].action.lien, "/client/radar/o1?entreprise=e1");
  });

  it("demande choisie ou retirée : état et texte dans « Mes projets »", () => {
    const choisie = projetOffre({ ...offre, status: "Attribuee", attribueeA: "e1" }, { positions, maintenant: MAINTENANT });
    assert.equal(choisie.etat, "choisie");
    assert.equal(choisie.etiquette, "Entreprise choisie");
    assert.equal(choisie.detail, "ABL choisie · devis à venir");
    const retiree = projetOffre({ ...offre, status: "Retiree", retireeLe: "2026-12-01T10:00:00.000Z" }, { positions, maintenant: MAINTENANT });
    assert.equal(retiree.etat, "retiree");
    assert.equal(retiree.etiquette, "Retirée");
    assert.equal(retiree.attenue, true);
    const vue = comparaison({ ...offre, status: "Attribuee", attribueeA: "e2" }, { positions, maintenant: MAINTENANT });
    assert.equal(vue.propositions[1].choisie, true);
    assert.equal(vue.peutChoisir, false);
    assert.equal(vue.peutRetirer, false);
  });
});

describe("lot C · message traduit avant l'envoi (fiche du Radar)", () => {
  it("part en français avec l'original et sa langue", async () => {
    const appels = [];
    const traduire = async (corps) => { appels.push(corps); return { traductions: ["Je passe mardi."] }; };
    assert.deepEqual(await corpsTraduit("Passo na terça.", { langue: "pt", sortant: true }, traduire), { message: "Je passe mardi.", original: "Passo na terça.", langueOriginale: "pt" });
    assert.deepEqual(appels[0], { textes: ["Passo na terça."], vers: "fr", depuis: "pt", genre: "message" });
  });

  it("français, envoi traduit coupé ou traduction en échec : le texte part tel quel", async () => {
    const jamais = async () => { throw new Error("pas d'appel"); };
    assert.deepEqual(await corpsTraduit("Bonjour", { langue: "fr" }, jamais), { message: "Bonjour" });
    assert.deepEqual(await corpsTraduit("Olá", { langue: "pt", sortant: false }, jamais), { message: "Olá" });
    assert.deepEqual(await corpsTraduit("Olá", { langue: "pt" }, jamais), { message: "Olá" });
    assert.deepEqual(await corpsTraduit("Olá", null, jamais), { message: "Olá" });
  });
});
