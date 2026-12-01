import assert from "node:assert/strict";
import {
  contenuDevis,
  controleVersionLue,
  empreinteContenu,
  instantaneVersion,
  jsonCanonique,
  ligneVueParLeClient,
  MESSAGE_NOUVELLE_VERSION,
  modifieeDepuisEnvoi,
  restaurerContenuSigne,
  sha256,
  versionPublique
} from "../../lib/devis-fige.js";
import { cheminExemplaire, conserverExemplaire, lireExemplaire } from "../../lib/exemplaire-signe.js";
import { accesProlonge, ouvertPourRetractation, signatureAccessExpired, validiteDepassee } from "../../lib/signature-session.js";
import { creerAccesSignature, finAccesSignature, purgerMotsDePasseClairs } from "../../lib/acces-signature.js";
import { acompteApresSignature, blocageAcompte, controleDemarrage } from "../../lib/signature-lieu.js";
import { statutDevis, ongletDevis, derniereAction } from "../../lib/devis-liste.js";
import { etapesSuivi, noteSuivi, remboursementAvant } from "../../lib/devis-suivi.js";
import { envoyerAccuseRetractation, messageAccuseRetractation, nettoyerApresRetractation } from "../../lib/retractation-devis.js";
import { champsAvenantSigne, champsEnvoiAvenant, empreinteAvenant, refusSignatureAvenant, reglesAvenant } from "../../lib/avenant-signature.js";
import { buildAvenantPdf, buildQuotePdf } from "../../lib/document-generator/index.js";
import { passerAcomptesProgrammes, programmation, refusProgrammation } from "../../lib/acompte-programme.js";
import { changerReglageRelancesDevis, messageRelanceAuto, reglageRelancesDevis, relanceAutoDue } from "../../lib/relances-devis.js";

// Lot B du 2 déc. 2026 (audit 5-signature) : version envoyée figée,
// exemplaire signé conservé, accès = validité, rétractation, démarrage
// anticipé, acompte, avenant signé comme le devis.

const SIGNATURE_PNG = `data:image/png;base64,${"A".repeat(400)}`;

function ligne(extra = {}) {
  return {
    id: "q1",
    user_id: "u1",
    status: "Envoye",
    reference: "2026_1050",
    total_ht: 1000,
    total_ttc: 1100,
    tva_rate: 10,
    rooms: [{ name: "Salle de bain" }],
    items: [{ id: "l1", label: "Poser le receveur", quantity: 1, unitPrice: 1000, room: "Salle de bain" }],
    metadata: { quoteNumber: "2026_1050", validity: 30, client: { name: "Mme Lefèvre", email: "s.l@exemple.fr", phone: "0611" }, company: { name: "ABL" } },
    web_extras: { versionNumber: "001", sentAt: "2026-11-28T18:00:00.000Z", signatureStatus: "En attente", notes: [], clientType: "particulier" },
    ...extra
  };
}

describe("Lot B · version envoyée figée (PRO-03.6, audit n° 15, 16, 29)", () => {
  it("le JSON canonique ne dépend pas de l'ordre des clés", () => {
    assert.equal(jsonCanonique({ b: 1, a: { d: 2, c: 3 } }), jsonCanonique({ a: { c: 3, d: 2 }, b: 1 }));
    assert.equal(sha256("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("l'empreinte ignore e-mail et téléphone du client, pas le contenu", () => {
    const a = contenuDevis(ligne());
    const b = contenuDevis(ligne({ metadata: { ...ligne().metadata, client: { name: "Mme Lefèvre", email: "autre@exemple.fr" } } }));
    assert.equal(empreinteContenu(a), empreinteContenu(b));
    const c = contenuDevis(ligne({ total_ttc: 1200 }));
    assert.notEqual(empreinteContenu(a), empreinteContenu(c));
  });

  it("le client lit la version envoyée, pas les modifications faites après « Modifier »", () => {
    const envoyee = instantaneVersion(ligne(), { numero: "001", now: "2026-11-28T18:00:00.000Z" });
    const modifiee = ligne({
      total_ht: 1500,
      total_ttc: 1650,
      items: [{ id: "l1", label: "Poser le receveur 90 × 120", quantity: 1, unitPrice: 1500 }],
      web_extras: { ...ligne().web_extras, versionEnvoyee: envoyee, signatureStatus: "En attente", viewedAt: "2026-11-29T08:00:00.000Z" }
    });
    const vue = ligneVueParLeClient(modifiee);
    assert.equal(vue.total_ttc, 1100);
    assert.equal(vue.items[0].label, "Poser le receveur");
    assert.equal(vue.web_extras.viewedAt, "2026-11-29T08:00:00.000Z");
    assert.equal(vue.metadata.client.email, "s.l@exemple.fr");
    assert.equal(modifieeDepuisEnvoi(modifiee), true);
    assert.equal(modifieeDepuisEnvoi({ ...ligne(), web_extras: { ...ligne().web_extras, versionEnvoyee: envoyee } }), false);
    assert.deepEqual(versionPublique(modifiee), { numero: "001", empreinte: envoyee.empreinte, envoyeeLe: "2026-11-28T18:00:00.000Z" });
  });

  it("sans instantané (envoyé avant le lot B), la ligne telle quelle", () => {
    const r = ligne();
    assert.equal(ligneVueParLeClient(r), r);
    assert.equal(versionPublique(r), null);
  });

  it("la signature refuse une empreinte qui n'est plus celle de la dernière version", () => {
    const v1 = instantaneVersion(ligne(), { numero: "001" });
    const v2 = instantaneVersion(ligne({ total_ttc: 1650 }), { numero: "002" });
    const row = ligne({ web_extras: { ...ligne().web_extras, versionEnvoyee: v2 } });
    assert.deepEqual(controleVersionLue(row, v1.empreinte), { ok: false, erreur: MESSAGE_NOUVELLE_VERSION, code: 409, confirmee: false });
    assert.deepEqual(controleVersionLue(row, v2.empreinte), { ok: true, confirmee: true });
    // Page ancienne, sans empreinte : la version courante, non confirmée.
    assert.deepEqual(controleVersionLue(row, ""), { ok: true, confirmee: false });
  });

  it("à la signature, la ligne reprend le contenu signé et garde le brouillon écarté", () => {
    const envoyee = instantaneVersion(ligne(), { numero: "001" });
    const modifiee = ligne({ total_ttc: 1650, items: [{ id: "l9", label: "Autre" }], web_extras: { ...ligne().web_extras, versionEnvoyee: envoyee } });
    const r = restaurerContenuSigne(modifiee, { signatureStatus: "Signe" }, { now: "2026-11-30T09:00:00.000Z" });
    assert.equal(r.total_ttc, 1100);
    assert.equal(r.items[0].label, "Poser le receveur");
    assert.equal(r.web_extras.signatureStatus, "Signe");
    assert.equal(r.web_extras.brouillonEcarte.totalTtc, 1650);
    assert.equal(r.metadata.client.email, "s.l@exemple.fr");
  });

  it("une nouvelle version donne un nouveau jeton, donc un nouveau lien", () => {
    const premier = creerAccesSignature({ quote: {}, origin: "https://getkoji.io", env: {} });
    const meme = creerAccesSignature({ quote: premier.champs, origin: "https://getkoji.io", env: {} });
    const nouvelle = creerAccesSignature({ quote: premier.champs, origin: "https://getkoji.io", env: {}, nouveauJeton: true });
    assert.equal(meme.champs.signatureToken, premier.champs.signatureToken);
    assert.notEqual(nouvelle.champs.signatureToken, premier.champs.signatureToken);
    assert.equal(nouvelle.access.identifier, premier.access.identifier);
  });
});

describe("Lot B · exemplaire signé conservé (audit n° 53)", () => {
  function faux() {
    const fichiers = new Map();
    return {
      fichiers,
      storage: {
        from: (bucket) => ({
          upload: async (chemin, octets) => { fichiers.set(`${bucket}/${chemin}`, Buffer.from(octets)); return { error: null }; },
          download: async (chemin) => {
            const f = fichiers.get(`${bucket}/${chemin}`);
            return f ? { data: { arrayBuffer: async () => f }, error: null } : { data: null, error: { message: "absent" } };
          }
        })
      }
    };
  }

  it("range le PDF avec son empreinte et ne le sert que s'il n'a pas changé", async () => {
    const supabase = faux();
    const pdf = Buffer.from("%PDF-1.4 devis signé");
    const { exemplaire } = await conserverExemplaire(supabase, { pdf, userId: "u1", quoteId: "q1", numero: "002", le: "2026-11-30T09:04:00.000Z" });
    assert.equal(exemplaire.chemin, "devis-signes/u1/q1/v002-20261130090400.pdf");
    assert.equal(exemplaire.empreinte, sha256(pdf));
    const row = { web_extras: { exemplaireSigne: exemplaire } };
    assert.deepEqual(await lireExemplaire(supabase, row), pdf);
    supabase.fichiers.set(`quote_attachments/${exemplaire.chemin}`, Buffer.from("%PDF-1.4 devis modifié"));
    assert.equal(await lireExemplaire(supabase, row), null);
  });

  it("garde l'empreinte même si le stockage échoue", async () => {
    const casse = { storage: { from: () => ({ upload: async () => ({ error: { message: "quota" } }) }) } };
    const { exemplaire } = await conserverExemplaire(casse, { pdf: Buffer.from("%PDF"), userId: "u1", quoteId: "q1" });
    assert.equal(exemplaire.chemin, undefined);
    assert.equal(exemplaire.erreurStockage, "quota");
    assert.ok(exemplaire.empreinte);
    assert.equal(cheminExemplaire({ userId: "../x", quoteId: "q/1", numero: "1", le: "2026-01-01T00:00:00Z" }), "devis-signes/x/q1/v1-20260101000000.pdf");
  });

  it("le PDF signé en ligne nomme le signataire et la preuve ; un accord manuel n'est jamais « signé en ligne »", () => {
    const base = { id: "q1", quoteNumber: "2026_1", client: "Mme Test", clientType: "particulier", items: [{ id: "l", label: "Ouvrage", quantity: 1, unitPrice: 100 }] };
    const texte = (q) => Buffer.from(buildQuotePdf({ quote: q, project: null, db: { users: [], projects: [] } })).toString("latin1");
    const enLigne = texte({ ...base, signedAt: "2026-11-30T09:04:00.000Z", signerName: "Sophie Test", signatureImage: SIGNATURE_PNG, signatureProvider: "koji-signature", preuveSignature: { ip: "203.0.113.7", appareil: "Mozilla/5.0 (iPhone) Safari/604.1", origine: "lien de signature" }, versionSignee: { numero: "002", empreinte: "abcdef0123456789abcdef" } });
    assert.ok(enLigne.includes("Sophie Test"));
    assert.ok(enLigne.includes("203.0.113.7"));
    assert.ok(enLigne.includes("abcdef0123456789"));
    const manuel = texte({ ...base, signedAt: "2026-11-30T09:04:00.000Z", signatureProvider: "manuel", acceptanceReason: "verbal" });
    assert.ok(manuel.includes("sans signature"));
    assert.equal(manuel.includes("preuve conserv"), false);
  });
});

describe("Lot B · accès de signature = validité du devis (audit n° 39, 45, 63)", () => {
  it("l'accès finit le dernier jour de validité", () => {
    assert.equal(finAccesSignature({ now: "2026-12-01T10:00:00.000Z", validityDays: 15 }), "2026-12-16T23:59:59.000Z");
    assert.equal(finAccesSignature({ now: "2026-12-01T10:00:00.000Z", validityDays: 60 }), "2027-01-30T23:59:59.000Z");
    assert.equal(finAccesSignature({ now: "2026-12-01T10:00:00.000Z" }), "2026-12-31T10:00:00.000Z");
    const { access } = creerAccesSignature({ quote: {}, origin: "https://getkoji.io", env: {}, now: "2026-12-01T10:00:00.000Z", validityDays: 15 });
    assert.equal(access.expiresAt, "2026-12-16T23:59:59.000Z");
  });

  it("un devis hors validité ne se signe plus", () => {
    const q = { signatureStatus: "En attente" };
    assert.equal(validiteDepassee(q, "2026-12-10", Date.parse("2026-12-11T10:00:00Z")), true);
    assert.equal(validiteDepassee(q, "2026-12-10", Date.parse("2026-12-10T10:00:00Z")), false);
    assert.equal(validiteDepassee({ signatureStatus: "Signe" }, "2026-12-10", Date.parse("2027-01-01T10:00:00Z")), false);
  });

  it("signé : le lien reste ouvert jusqu'à la fin du délai de rétractation", () => {
    const signe = { status: "Signe", signatureStatus: "Signe", retractationJusquau: "2026-12-15", signatureClientAccess: { status: "active", expiresAt: "2026-12-01T00:00:00Z" } };
    const le = Date.parse("2026-12-10T10:00:00Z");
    assert.equal(ouvertPourRetractation(signe, le), true);
    assert.equal(signatureAccessExpired(signe, le), false);
    assert.equal(signatureAccessExpired(signe, Date.parse("2026-12-16T10:00:00Z")), true);
    assert.equal(signatureAccessExpired({ ...signe, retracteLe: "2026-12-05T10:00:00Z" }, le), true);
    assert.deepEqual(accesProlonge({ expiresAt: "2026-12-01T00:00:00Z" }, "2026-12-15"), { expiresAt: "2026-12-15T23:59:59.000Z", prolongePourRetractation: true });
    assert.deepEqual(accesProlonge({ expiresAt: "2027-01-01T00:00:00Z" }, "2026-12-15"), { expiresAt: "2027-01-01T00:00:00Z" });
  });
});

describe("Lot B · rétractation côté entreprise et acompte (audit n° 20, 23, 24, 41, 42)", () => {
  const retracte = { status: "Annule", signatureStatus: "Retracte", signedAt: "2026-11-30T09:04:00.000Z", retracteLe: "2026-12-03T10:00:00.000Z", sentAt: "2026-11-28T10:00:00.000Z" };

  it("« Rétracté » prime sur « Signé », même pour les anciennes lignes", () => {
    assert.deepEqual(statutDevis(retracte, "2026-12-04"), { id: "retracte", label: "Rétracté", ton: "gris" });
    assert.deepEqual(statutDevis({ ...retracte, signatureStatus: "Signe" }, "2026-12-04").id, "retracte");
    assert.equal(ongletDevis(retracte, "2026-12-04"), "termine");
    assert.equal(derniereAction(retracte, "2026-12-04"), "Rétracté le 3 déc.");
    assert.equal(statutDevis({ status: "accepte" }, "2026-12-04").id, "signe");
    assert.deepEqual(etapesSuivi(retracte, { aujourdhui: "2026-12-04" }).map((e) => e.cle), ["envoye", "signature", "retractation"]);
    assert.equal(remboursementAvant(retracte), "2026-12-17");
    assert.ok(noteSuivi(retracte, { aujourdhui: "2026-12-04" }).includes("rembourser au plus tard le 17 déc."));
  });

  it("acompte : domicile J+8, en ligne après le délai sauf démarrage anticipé", () => {
    assert.equal(acompteApresSignature("2026-10-30", "domicile", "particulier"), "2026-11-07");
    assert.equal(acompteApresSignature("2026-10-30", "domicile", "particulier", { demandeExpresse: true }), "2026-11-07");
    assert.equal(acompteApresSignature("2026-10-30", "en-ligne", "particulier"), "2026-11-14");
    assert.equal(acompteApresSignature("2026-10-30", "en-ligne", "particulier", { demandeExpresse: true }), "");
    assert.equal(acompteApresSignature("2026-10-30", "en-ligne", "societe"), "");
    assert.equal(acompteApresSignature("2026-10-30", "locaux", "particulier"), "");
  });

  it("pas de facture sur un devis rétracté ; acompte bloqué pendant le délai", () => {
    assert.match(blocageAcompte(retracte, "2026-12-04"), /rétracté le 03\/12\/2026/);
    assert.match(blocageAcompte({ acompteAPartirDu: "2026-11-14", signatureLieu: "en-ligne" }, "2026-11-10"), /à partir du 14\/11\/2026/);
    assert.match(blocageAcompte({ acompteAPartirDu: "2026-11-07", signatureLieu: "domicile" }, "2026-11-05"), /aucun paiement avant le 07\/11\/2026/);
    assert.equal(blocageAcompte({ acompteAPartirDu: "2026-11-07", signatureLieu: "domicile" }, "2026-11-07"), "");
  });

  it("à la rétractation : échéances et brouillons annulés, tâches à venir retirées", () => {
    const db = {
      chantierPaiements: [{ quoteId: "q1", status: "pending" }, { quoteId: "q1", status: "paid" }, { quoteId: "q2", status: "pending" }],
      invoices: [{ quoteId: "q1", status: "Brouillon" }, { quoteId: "q1", status: "Emise" }],
      tasks: [{ quoteId: "q1", done: false }, { quoteId: "q1", done: true, status: "Terminee" }, { quoteId: "q2", done: false }]
    };
    assert.deepEqual(nettoyerApresRetractation(db, { id: "q1" }, "2026-12-03T10:00:00.000Z"), { echeances: 1, brouillons: 1, taches: 1 });
    assert.equal(db.chantierPaiements[0].status, "annule");
    assert.equal(db.chantierPaiements[1].status, "paid");
    assert.equal(db.invoices[0].status, "Annulee");
    assert.equal(db.invoices[1].status, "Emise");
    assert.equal(db.tasks.length, 2);
  });

  it("accusé de réception au client (fonction d'envoi seulement, envoi simulé)", async () => {
    const m = messageAccuseRetractation({ quoteNumber: "2026_1050", signerName: "Mme Lefèvre", company: { name: "ABL" } }, { now: "2026-12-03T10:00:00.000Z" });
    assert.match(m.subject, /2026_1050/);
    assert.match(m.message, /accusons réception de votre rétractation du devis 2026_1050 de ABL/);
    const envoyes = [];
    const r = await envoyerAccuseRetractation({ quoteNumber: "2026_1050", signerEmail: "s.l@exemple.fr", company: { email: "pro@abl.fr" } }, { envoyer: async (x) => { envoyes.push(x); return { ok: true }; } });
    assert.deepEqual(r, { envoye: true });
    assert.equal(envoyes[0].to, "s.l@exemple.fr");
    assert.equal(envoyes[0].replyTo, "pro@abl.fr");
    assert.deepEqual(await envoyerAccuseRetractation({}, { envoyer: async () => ({ ok: true }) }), { envoye: false });
  });
});

describe("Lot B · démarrage anticipé contrôlé (audit n° 19)", () => {
  const signe = { status: "Signe", signatureStatus: "Signe", retractationJusquau: "2026-11-13", demarrageDemande: "" };

  it("pendant le délai sans demande expresse : refus et proposition du lundi suivant", () => {
    const c = controleDemarrage(signe, "2026-11-12");
    assert.equal(c.ok, false);
    assert.equal(c.proposition, "2026-11-16");
    assert.deepEqual(controleDemarrage(signe, "2026-11-16"), { ok: true });
  });

  it("avec demande expresse : pas avant la date demandée", () => {
    const demande = { ...signe, demarrageDemande: "2026-11-12" };
    assert.deepEqual(controleDemarrage(demande, "2026-11-12"), { ok: true });
    assert.equal(controleDemarrage(demande, "2026-11-10").proposition, "2026-11-12");
  });

  it("devis rétracté : jamais de lancement ; sans rétractation : libre", () => {
    assert.equal(controleDemarrage({ ...signe, retracteLe: "2026-11-05T10:00:00Z" }, "2026-12-01").ok, false);
    assert.deepEqual(controleDemarrage({ status: "Signe", retractationJusquau: "" }, "2026-11-01"), { ok: true });
  });
});

describe("Lot B · avenant signé comme le devis (audit n° 57)", () => {
  const avenant = { id: "av1", numero: "AV-2026-1", quoteId: "q1", status: "Envoye", lignes: [{ type: "ajout", label: "Sèche-serviettes", totalHt: 360 }], totalHtDelta: 360, totalTtcDelta: 396, vatRate: 10, impactJours: 1 };
  const envoye = { ...avenant, ...champsEnvoiAvenant(avenant, { now: "2026-12-01T10:00:00.000Z" }) };
  const corps = { signerName: "Mme Lefèvre", consent: true, signature: SIGNATURE_PNG };
  const le = "2026-12-05T10:00:00.000Z";

  it("contenu figé à l'envoi, lien de 30 jours", () => {
    assert.equal(envoye.empreinteEnvoyee, empreinteAvenant(avenant));
    assert.equal(envoye.signatureExpiresAt, "2026-12-31T10:00:00.000Z");
    assert.equal(refusSignatureAvenant(envoye, corps, { now: le }), "");
    assert.equal(refusSignatureAvenant(envoye, corps, { now: "2027-01-01T10:00:00.000Z" }).code, 410);
    assert.equal(refusSignatureAvenant({ ...envoye, totalHtDelta: 999 }, corps, { now: le }).code, 409);
    assert.equal(refusSignatureAvenant(envoye, { ...corps, empreinte: "autre" }, { now: le }).code, 409);
  });

  it("signature tracée, case cochée par le client et nom obligatoires", () => {
    assert.equal(refusSignatureAvenant(envoye, { ...corps, signature: "" }, { now: le }).code, 400);
    assert.equal(refusSignatureAvenant(envoye, { ...corps, consent: false }, { now: le }).code, 400);
    assert.equal(refusSignatureAvenant(envoye, { ...corps, signerName: " " }, { now: le }).code, 400);
    assert.equal(reglesAvenant({ numero: "1" }).mentionTva, null);
    assert.match(reglesAvenant({ numero: "1" }).acceptation, /avenant 1/);
  });

  it("preuve enregistrée et PDF « signé en ligne » avec la signature", () => {
    const champs = champsAvenantSigne(envoye, corps, { now: le, headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1", "user-agent": "Mozilla/5.0 (Android)" } });
    assert.equal(champs.status, "Signe");
    assert.equal(champs.signatureProvider, "en-ligne");
    assert.deepEqual(champs.preuveSignature, { le, ip: "203.0.113.9", appareil: "Mozilla/5.0 (Android)", origine: "lien de signature de l'avenant" });
    assert.equal(champs.empreinteSignee, envoye.empreinteEnvoyee);
    const pdf = Buffer.from(buildAvenantPdf({ avenant: { ...envoye, ...champs }, quote: null, db: { users: [], projects: [] } })).toString("latin1");
    assert.ok(pdf.includes("203.0.113.9"));
  });
});

describe("Lot B · plus de mot de passe d'ouvrier en clair (point 9)", () => {
  it("masque un mot de passe libre dans les brouillons d'accès Koji Ouvrier", () => {
    const db = { mailOutbox: [{ type: "worker.credentials", body: "Bonjour Paul, votre acces Koji Ouvrier est pret. Identifiant: OUV-12. Mot de passe provisoire: soleil2026" }], smsOutbox: [], notifications: [] };
    assert.equal(purgerMotsDePasseClairs(db), 1);
    assert.equal(db.mailOutbox[0].body.includes("soleil2026"), false);
    assert.ok(db.mailOutbox[0].body.includes("Identifiant: OUV-12"));
    assert.equal(purgerMotsDePasseClairs(db), 0);
  });
});

describe("Lot B · facture d'acompte programmée (audit n° 23)", () => {
  const devisBloque = { acompteAPartirDu: "2026-11-07", signatureLieu: "domicile", company: { email: "pro@abl.fr" } };

  it("se programme seulement pendant le blocage, avec e-mail et message", () => {
    const brouillon = { status: "Brouillon" };
    assert.equal(refusProgrammation(brouillon, devisBloque, { aujourdhui: "2026-11-01", to: "c@exemple.fr", message: "Bonjour" }), "");
    assert.match(refusProgrammation(brouillon, devisBloque, { aujourdhui: "2026-11-08", to: "c@exemple.fr", message: "Bonjour" }), /déjà partir/);
    assert.match(refusProgrammation(brouillon, devisBloque, { aujourdhui: "2026-11-01", to: "", message: "Bonjour" }), /e-mail/);
    assert.match(refusProgrammation({ status: "Emise" }, devisBloque, { aujourdhui: "2026-11-01", to: "c@exemple.fr", message: "x" }), /brouillon/);
    assert.equal(programmation(devisBloque, { to: " c@exemple.fr ", message: "Bonjour", now: "N" }).le, "2026-11-07");
  });

  it("part le jour venu, jamais avant, et s'annule si le client s'est rétracté", async () => {
    const db = { invoices: [
      { id: "f1", userId: "u1", status: "Brouillon", invoiceNumber: "KJ-1", envoiProgramme: { le: "2026-11-07", to: "c@exemple.fr", message: "Bonjour" }, quote: "ok" },
      { id: "f2", userId: "u1", status: "Brouillon", invoiceNumber: "KJ-2", envoiProgramme: { le: "2026-11-07", to: "c@exemple.fr", message: "Bonjour" }, quote: "retracte" },
      { id: "f3", userId: "u1", status: "Brouillon", invoiceNumber: "KJ-3", envoiProgramme: { le: "2026-11-20", to: "c@exemple.fr", message: "Bonjour" }, quote: "ok" }
    ], notifications: [] };
    const envoyes = [];
    const deps = {
      aujourdhui: "2026-11-07",
      now: "2026-11-07T07:00:00.000Z",
      contexte: async (f) => ({ quote: f.quote === "retracte" ? { ...devisBloque, retracteLe: "2026-11-03T10:00:00Z" } : devisBloque, project: null }),
      envoyer: async (m) => { envoyes.push(m); return { ok: true }; },
      pdf: () => Buffer.from("%PDF"),
      nomPdf: (f) => `${f.invoiceNumber}.pdf`
    };
    const fait = await passerAcomptesProgrammes(db, deps);
    assert.deepEqual(fait, { envoyees: ["f1"], annulees: ["f2"], erreurs: [] });
    assert.equal(db.invoices[0].status, "Emise");
    assert.equal(db.invoices[0].sentTo, "c@exemple.fr");
    assert.equal(db.invoices[1].status, "Annulee");
    assert.equal(db.invoices[2].status, "Brouillon");
    assert.equal(envoyes.length, 1);
    assert.equal((await passerAcomptesProgrammes(db, deps)).envoyees.length, 0);
  });
});

describe("Lot B · relance automatique des devis à J+7 (audit n° 12)", () => {
  const q = { status: "Envoye", signatureStatus: "En attente", sentAt: "2026-11-20T10:00:00.000Z", validityDays: 30, clientEmail: "c@exemple.fr", signatureToken: "sig-1", signatureAccessIdentifier: "Koji-AB12CD", quoteNumber: "2026_1050", relances: [] };

  it("désactivée par défaut, réglage par compte", () => {
    const db = {};
    assert.equal(reglageRelancesDevis(db, "u1"), false);
    changerReglageRelancesDevis(db, "u1", true);
    assert.equal(reglageRelancesDevis(db, "u1"), true);
    assert.equal(reglageRelancesDevis(db, "u2"), false);
  });

  it("à J+7, deux fois au plus par version envoyée", () => {
    assert.equal(relanceAutoDue(q, "2026-11-26"), false);
    assert.equal(relanceAutoDue(q, "2026-11-27"), true);
    const une = { ...q, relances: [{ le: "2026-11-27T07:00:00.000Z", auto: true }] };
    assert.equal(relanceAutoDue(une, "2026-12-03"), false);
    assert.equal(relanceAutoDue(une, "2026-12-04"), true);
    const deux = { ...une, relances: [...une.relances, { le: "2026-12-04T07:00:00.000Z", auto: true }] };
    assert.equal(relanceAutoDue(deux, "2026-12-11"), false);
    assert.equal(relanceAutoDue({ ...q, clientEmail: "" }, "2026-11-27"), false);
    assert.equal(relanceAutoDue({ ...q, signatureStatus: "Signe" }, "2026-11-27"), false);
    const m = messageRelanceAuto(q, { entreprise: "ABL", lien: "https://getkoji.io/signature/login?x=1" });
    assert.match(m.message, /Koji-AB12CD/);
    assert.match(m.message, /https:\/\/getkoji\.io\/signature\/login\?x=1/);
  });
});
