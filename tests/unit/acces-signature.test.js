import assert from "node:assert/strict";
import {
  ancienAccesAppValide,
  creerAccesSignature,
  extrasApresMigrationApp,
  liensSignature,
  masquerMotsDePasse,
  messagesAccesSignature,
  purgerMotsDePasseClairs,
  sansMotDePasse
} from "../../lib/acces-signature.js";
import { verifyHashedPassword } from "../../lib/password-hash.js";
import { ligneApresSignature, mapQuote } from "../../lib/quote-mapping.js";

// Lot A1 (1er déc. 2026) : un seul modèle d'accès de signature pour les devis
// du site et ceux de l'app Koji Pro ; aucun mot de passe en clair conservé.
const NOW = "2026-12-01T10:00:00.000Z";
const ENV = {};
const ORIGINE = "https://getkoji.io";

describe("Accès de signature partagé (site et app)", () => {
  it("crée identifiant, jeton, lien /signature/login et empreinte, sans mot de passe enregistré", () => {
    const { access, password, champs } = creerAccesSignature({ quote: {}, email: "marie@exemple.fr", phone: "0611223344", origin: ORIGINE, now: NOW, env: ENV });
    assert.match(access.identifier, /^Koji-[A-Z0-9]{6}$/);
    assert.match(password, /^Koji-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    assert.match(champs.signatureToken, /^sig-\d+-[0-9a-f]{24}$/);
    const lien = new URL(access.loginUrl);
    assert.equal(lien.origin + lien.pathname, "https://getkoji.io/signature/login");
    assert.equal(lien.searchParams.get("signatureToken"), champs.signatureToken);
    assert.equal(lien.searchParams.get("identifier"), access.identifier);
    assert.equal(champs.signatureUrl, access.loginUrl);
    assert.equal(access.expiresAt, "2026-12-31T10:00:00.000Z");
    assert.equal(champs.signatureAccessPassword, "");
    assert.ok(verifyHashedPassword(password, champs.signatureAccessPasswordSalt, champs.signatureAccessPasswordHash));
    assert.equal(JSON.stringify(champs).includes(password), false);
    assert.equal(JSON.stringify(access).includes(password), false);
  });

  it("garde jeton et identifiant d'un envoi à l'autre, change le mot de passe", () => {
    const premier = creerAccesSignature({ quote: {}, origin: ORIGINE, now: NOW, env: ENV });
    const second = creerAccesSignature({ quote: premier.champs, origin: ORIGINE, now: NOW, env: ENV });
    assert.equal(second.champs.signatureToken, premier.champs.signatureToken);
    assert.equal(second.access.identifier, premier.access.identifier);
    assert.notEqual(second.password, premier.password);
    assert.equal(verifyHashedPassword(premier.password, second.champs.signatureAccessPasswordSalt, second.champs.signatureAccessPasswordHash), false);
  });

  it("prend l'adresse de base configurée plutôt que l'origine de la requête", () => {
    const { signatureUrl, localSignatureUrl } = liensSignature({ origin: "https://www.kojibuild.com", signatureToken: "sig-1", identifier: "Koji-ABC123", env: { PUBLIC_SIGNATURE_BASE_URL: "https://getkoji.io/" } });
    assert.equal(signatureUrl, "https://getkoji.io/signature/login?signatureToken=sig-1&identifier=Koji-ABC123");
    assert.equal(localSignatureUrl, "https://www.kojibuild.com/signature/sig-1");
  });

  it("les brouillons d'envoi (outbox) ne contiennent jamais le mot de passe", () => {
    const { access, password } = creerAccesSignature({ quote: {}, email: "marie@exemple.fr", phone: "06 11 22 33 44", origin: ORIGINE, now: NOW, env: ENV });
    const { mail, sms } = messagesAccesSignature({ quote: { id: "q1", quoteNumber: "2026_1050", client: "Marie" }, access, now: NOW });
    for (const texte of [mail.text, mail.html, sms.text]) {
      assert.equal(texte.includes(password), false);
      assert.ok(texte.includes(access.identifier));
      assert.ok(texte.includes(access.loginUrl));
    }
    const sansTel = messagesAccesSignature({ quote: { id: "q1" }, access: { ...access, phone: "" }, now: NOW });
    assert.equal(sansTel.sms, null);
  });
});

describe("Mots de passe déjà enregistrés en clair", () => {
  it("masque les mots de passe provisoires, garde les identifiants", () => {
    assert.equal(masquerMotsDePasse("Identifiant : Koji-AB12CD\nMot de passe provisoire : Koji-AB12-CD34"), "Identifiant : Koji-AB12CD\nMot de passe provisoire : ••••");
    assert.equal(masquerMotsDePasse("Identifiant : Koji-CH8594"), "Identifiant : Koji-CH8594");
    assert.equal(masquerMotsDePasse(undefined), undefined);
  });

  it("purge l'outbox et les notifications existantes", () => {
    const db = {
      mailOutbox: [{ text: "Mot de passe : Koji-AAAA-BBBB", html: "<b>Koji-AAAA-BBBB</b>" }, { text: "rien" }],
      smsOutbox: [{ body: "Mot de passe provisoire: Koji-1234-5678" }],
      notifications: [{ type: "client.access.sent", meta: { portalIdentifier: "Koji-CH1234", password: "Koji-ZZZZ-YYYY" } }, { meta: {} }]
    };
    assert.equal(purgerMotsDePasseClairs(db), 4);
    assert.equal(JSON.stringify(db).includes("Koji-AAAA-BBBB"), false);
    assert.equal(JSON.stringify(db).includes("Koji-1234-5678"), false);
    assert.equal("password" in db.notifications[0].meta, false);
    assert.equal(db.notifications[0].meta.portalIdentifier, "Koji-CH1234");
    assert.equal(purgerMotsDePasseClairs(db), 0);
    assert.equal(purgerMotsDePasseClairs({}), 0);
  });

  it("retire le mot de passe d'un accès avant de l'enregistrer", () => {
    assert.deepEqual(sansMotDePasse({ portalIdentifier: "Koji-CH1", password: "Koji-AAAA-BBBB" }), { portalIdentifier: "Koji-CH1" });
    assert.equal(sansMotDePasse(null), null);
  });
});

describe("Ancien accès d'un devis envoyé depuis l'app", () => {
  const ancien = (champs = {}) => ({
    id: "q-app",
    status: "Envoye",
    access_code: "KOJI-7F3A2B",
    access_password: "K7M2P9Q4",
    metadata: { client: { email: "Marie@Exemple.fr", phone: "0611223344" }, recap: { tvaRate: 5.5 } },
    web_extras: { sentAt: "2026-11-25T10:00:00.000Z", signatureProvider: "koji-signature" },
    ...champs
  });

  it("accepte l'identifiant (sans tenir compte de la casse) et le mot de passe exacts", () => {
    assert.equal(ancienAccesAppValide(ancien(), "koji-7f3a2b", " K7M2P9Q4 "), true);
    assert.equal(ancienAccesAppValide(ancien(), "KOJI-7F3A2B", "k7m2p9q4"), false);
    assert.equal(ancienAccesAppValide(ancien(), "KOJI-7F3A2C", "K7M2P9Q4"), false);
    assert.equal(ancienAccesAppValide(ancien(), "KOJI-7F3A2B", ""), false);
  });

  it("refuse un devis déjà passé au modèle du site, sans mot de passe, ou écarté", () => {
    assert.equal(ancienAccesAppValide(ancien({ web_extras: { signatureAccessIdentifier: "Koji-ABC123" } }), "KOJI-7F3A2B", "K7M2P9Q4"), false);
    assert.equal(ancienAccesAppValide(ancien({ access_password: null }), "KOJI-7F3A2B", "K7M2P9Q4"), false);
    assert.equal(ancienAccesAppValide(ancien({ access_password: "" }), "KOJI-7F3A2B", ""), false);
    for (const status of ["Annule", "Archive", "Refuse"]) {
      assert.equal(ancienAccesAppValide(ancien({ status }), "KOJI-7F3A2B", "K7M2P9Q4"), false, status);
    }
    assert.equal(ancienAccesAppValide(null, "KOJI-7F3A2B", "K7M2P9Q4"), false);
  });

  it("migre vers le modèle du site : même identifiant, empreinte, jeton, lien, champs gardés", () => {
    const extras = extrasApresMigrationApp(ancien(), { password: "K7M2P9Q4", origin: ORIGINE, now: NOW, expiresAt: "2026-12-25T23:59:59.000Z", env: ENV });
    assert.equal(extras.signatureAccessIdentifier, "KOJI-7F3A2B");
    assert.equal(extras.signatureAccessPassword, "");
    assert.ok(verifyHashedPassword("K7M2P9Q4", extras.signatureAccessPasswordSalt, extras.signatureAccessPasswordHash));
    assert.equal(JSON.stringify(extras).includes("K7M2P9Q4"), false);
    assert.match(extras.signatureToken, /^sig-/);
    assert.ok(extras.signatureUrl.startsWith("https://getkoji.io/signature/login?signatureToken="));
    assert.equal(extras.signatureClientAccess.email, "marie@exemple.fr");
    assert.equal(extras.signatureClientAccess.expiresAt, "2026-12-25T23:59:59.000Z");
    assert.equal(extras.sentAt, "2026-11-25T10:00:00.000Z");
    // Le devis migré se retrouve ensuite par signature-login comme un devis du site.
    const q = mapQuote({ ...ancien(), access_password: null, web_extras: extras });
    assert.equal(q.signatureAccessIdentifier, "KOJI-7F3A2B");
    assert.equal(q.signatureToken, extras.signatureToken);
    assert.ok(verifyHashedPassword("K7M2P9Q4", q.signatureAccessPasswordSalt, q.signatureAccessPasswordHash));
  });
});

describe("Écriture ciblée d'une signature en ligne", () => {
  it("garde metadata.recap et lots d'un devis de l'app, sans mot de passe Koji Client", () => {
    const row = {
      id: "q-app",
      user_id: "u1",
      status: "Envoye",
      chantier_id: "ch-1",
      metadata: { quoteNumber: "2026-0042", recap: { tvaRate: 5.5, autoliquidation: false }, lots: ["Cuisine"], mentions: "Mentions", client: { name: "Marie", email: "marie@exemple.fr", address: "1 rue" } },
      web_extras: { signatureToken: "sig-1", nouveauLienEnvoyeLe: "2026-11-30T10:00:00.000Z", versions: [{ number: "001" }] }
    };
    const q = {
      ...mapQuote(row),
      status: "Signe",
      signatureStatus: "Signe",
      signedAt: NOW,
      signerName: "Marie",
      clientEmail: "marie@exemple.fr",
      retractationJusquau: "2026-12-15",
      clientPortalAccess: { portalIdentifier: "Koji-CH1", password: "Koji-AAAA-BBBB" }
    };
    const maj = ligneApresSignature(row, q);
    assert.equal(maj.status, "Signe");
    assert.equal(maj.chantier_id, "ch-1");
    assert.deepEqual(maj.metadata.recap, row.metadata.recap);
    assert.deepEqual(maj.metadata.lots, ["Cuisine"]);
    assert.equal(maj.metadata.mentions, "Mentions");
    assert.equal(maj.metadata.client.address, "1 rue");
    assert.equal(maj.web_extras.nouveauLienEnvoyeLe, "2026-11-30T10:00:00.000Z");
    assert.equal(maj.web_extras.signatureToken, "sig-1");
    assert.equal(maj.web_extras.signedAt, NOW);
    assert.equal(maj.web_extras.retractationJusquau, "2026-12-15");
    assert.deepEqual(maj.web_extras.clientPortalAccess, { portalIdentifier: "Koji-CH1" });
    assert.equal("items" in maj, false);
    assert.equal("rooms" in maj, false);
    assert.equal(JSON.stringify(maj).includes("Koji-AAAA-BBBB"), false);
  });
});
