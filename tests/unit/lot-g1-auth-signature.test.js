import assert from "node:assert/strict";
import {
  MESSAGES_LIEN_DIRECT,
  cleLienDirect,
  creerAccesSignature,
  empreinteCle,
  lienDirectSignature,
  verifierLienDirect
} from "../../lib/acces-signature.js";
import { contenuEmailDevis, texteAccesClient } from "../../lib/mailer.js";
import { ensureClientPortalAccess } from "../../lib/client-portal-access.js";
import { champsSignes } from "../../lib/signature-devis.js";
import { RESERVATION_MAX_MS, rendreReservation, reservationPerimee, reserverSignature } from "../../lib/signature-verrou.js";
import { vueLienSignature } from "../../lib/chantier-client.js";
import { VUE_INTERVALLE_MS, foisEnLettres, vuesApresOuverture } from "../../lib/devis-vues.js";
import { noteSuivi } from "../../lib/devis-suivi.js";
import { mapQuote } from "../../lib/quote-mapping.js";
import { consentementsSurPlace } from "../../lib/signature-lieu.js";
import { DEFAULT_TTL_MS, PROLONGATION_APRES_MS, sessionAProlonger } from "../../lib/portal-session.js";
import { avertissementSansEmail } from "../../lib/devis-envoi.js";

// Lot G1 (audits du 1er déc. 2026, authentification et signature) : lignes
// mineures et importantes restées ouvertes après les lots A à F.

const ENV = { SIGNATURE_LIEN_SECRET: "secret-de-test" };
const NOW = "2026-12-04T10:00:00.000Z";
const sp = (x) => JSON.parse(JSON.stringify(x).split(String.fromCharCode(160)).join(" ").split(String.fromCharCode(8239)).join(" "));

describe("lien direct à usage unique (audit 1, n° 11 et 40)", () => {
  const token = "sig-1-abc";
  const url = `https://getkoji.io/signature/login?signatureToken=${token}&identifier=Koji-AB12CD`;

  it("dérive la clé du jeton et du mot de passe de l'envoi, jamais sans secret", () => {
    const cle = cleLienDirect({ signatureToken: token, password: "Koji-AAAA-BBBB", env: ENV });
    assert.ok(cle.length >= 40);
    assert.equal(cle, cleLienDirect({ signatureToken: token, password: "Koji-AAAA-BBBB", env: ENV }));
    assert.notEqual(cle, cleLienDirect({ signatureToken: token, password: "Koji-CCCC-DDDD", env: ENV }));
    assert.notEqual(cle, cleLienDirect({ signatureToken: "sig-2", password: "Koji-AAAA-BBBB", env: ENV }));
    assert.equal(cleLienDirect({ signatureToken: token, password: "Koji-AAAA-BBBB", env: {} }), "");
  });

  it("le lien de l'e-mail porte la clé ; sans mot de passe, le lien reste tel quel", () => {
    const lien = new URL(lienDirectSignature(url, "Koji-AAAA-BBBB", ENV));
    assert.equal(lien.searchParams.get("signatureToken"), token);
    assert.equal(lien.searchParams.get("identifier"), "Koji-AB12CD");
    assert.equal(lien.searchParams.get("cle"), cleLienDirect({ signatureToken: token, password: "Koji-AAAA-BBBB", env: ENV }));
    assert.equal(lienDirectSignature(url, "", ENV), url);
    assert.equal(lienDirectSignature("pas une url", "x", ENV), "pas une url");
  });

  it("l'accès créé garde l'empreinte de la clé, jamais la clé, et la clé de l'e-mail l'ouvre une fois", () => {
    const { access, password, champs } = creerAccesSignature({ quote: {}, email: "c@exemple.fr", origin: "https://getkoji.io", now: NOW, validityDays: 30, env: ENV });
    const cle = new URL(lienDirectSignature(access.loginUrl, password, ENV)).searchParams.get("cle");
    assert.equal(access.lienDirectEmpreinte, empreinteCle(cle));
    assert.equal(JSON.stringify(champs).includes(cle), false);
    assert.equal(access.loginUrl.includes("cle="), false);
    assert.deepEqual(verifierLienDirect(access, cle), { ok: true });
    assert.deepEqual(verifierLienDirect({ ...access, lienDirectUtiliseLe: NOW }, cle), { ok: false, motif: "utilise" });
    assert.deepEqual(verifierLienDirect(access, `${cle}x`), { ok: false, motif: "invalide" });
    assert.deepEqual(verifierLienDirect({ ...access, status: "revoked" }, cle), { ok: false, motif: "inactif" });
    assert.deepEqual(verifierLienDirect({}, cle), { ok: false, motif: "invalide" });
    assert.ok(MESSAGES_LIEN_DIRECT.utilise.includes("identifiant et le mot de passe"));
  });

  it("un nouvel envoi (nouveau mot de passe) rend l'ancienne clé inutilisable", () => {
    const premier = creerAccesSignature({ quote: { signatureToken: token }, now: NOW, env: ENV });
    const second = creerAccesSignature({ quote: { signatureToken: token }, now: NOW, env: ENV });
    const ancienneCle = cleLienDirect({ signatureToken: token, password: premier.password, env: ENV });
    assert.deepEqual(verifierLienDirect(second.access, ancienneCle), { ok: false, motif: "invalide" });
  });
});

describe("e-mail « devis à signer » (audit 5, n° 60 et 62)", () => {
  const base = {
    message: "Bonjour <b>Sophie</b>,\nvoici le devis.",
    quoteNumber: "2026-041",
    signatureUrl: "https://getkoji.io/signature/login?signatureToken=sig-1&identifier=Koji-AB12CD",
    identifier: "Koji-AB12CD",
    password: "Koji-AAAA-BBBB",
    includeSignatureLink: true,
    includeCredentials: true,
    entreprise: "ABL & Fils",
    jusquau: "2027-01-03T23:59:59.000Z",
    env: ENV
  };

  it("échappe le message de l'entreprise et dit l'entreprise, la date limite et le mot de passe provisoire", () => {
    const { html, text } = contenuEmailDevis(base);
    assert.ok(html.includes("Bonjour &lt;b&gt;Sophie&lt;/b&gt;,"));
    assert.equal(html.includes("<b>Sophie</b>"), false);
    assert.ok(html.includes("Devis 2026-041 de ABL &amp; Fils"));
    assert.ok(sp(html).includes("À consulter et signer avant le 4 janvier 2027."));
    assert.ok(html.includes("Mot de passe provisoire"));
    assert.ok(text.includes("Mot de passe provisoire : Koji-AAAA-BBBB"));
    assert.ok(sp(text).includes("À consulter et signer avant le 4 janvier 2027."));
  });

  it("le bouton est le lien direct ; la copie de l'entreprise garde le lien simple", () => {
    const cle = cleLienDirect({ signatureToken: "sig-1", password: "Koji-AAAA-BBBB", env: ENV });
    assert.ok(contenuEmailDevis(base).html.includes(`cle=${cle}`));
    assert.ok(contenuEmailDevis(base).text.includes(`cle=${cle}`));
    const copie = contenuEmailDevis({ ...base, lienDirect: false });
    assert.equal(copie.html.includes("cle="), false);
    assert.equal(copie.text.includes("cle="), false);
  });

  it("sans lien de signature, ni date limite ni bouton", () => {
    const { html } = contenuEmailDevis({ ...base, includeSignatureLink: false });
    assert.equal(html.includes("Consulter et signer le devis"), false);
    assert.equal(html.includes("avant le"), false);
  });
});

describe("invitation Koji Client sans mot de passe (audit 1, n° 43 ; audit 5, n° 61)", () => {
  const SMTP = ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "SMTP_NOREPLY_USER", "SMTP_NOREPLY_PASS"];
  const garde = {};
  before(() => { for (const k of SMTP) { garde[k] = process.env[k]; delete process.env[k]; } });
  after(() => { for (const k of SMTP) if (garde[k] !== undefined) process.env[k] = garde[k]; });

  const quote = { id: "q1", projectId: "p1", quoteNumber: "2026-041", client: "Sophie", clientEmail: "sophie@exemple.fr", clientPhone: "" };
  const REQUEST = { url: "https://getkoji.io/api/signatures/x" };

  it("un client avec e-mail entre par code : aucun mot de passe créé ni envoyé", async () => {
    const db = { users: [], mailOutbox: [], smsOutbox: [] };
    const acces = await ensureClientPortalAccess(db, quote, {}, REQUEST, NOW);
    assert.equal(acces.password, "");
    assert.equal(db.users[0].passwordHash, undefined);
    assert.ok(db.mailOutbox[0].text.includes("demandez un code reçu à sophie@exemple.fr"));
    assert.ok(db.mailOutbox[0].subject.includes("Koji Client"));
    assert.equal(db.mailOutbox[0].text.includes("Mot de passe"), false);
  });

  it("un client connu par téléphone seulement garde un mot de passe provisoire", async () => {
    const db = { users: [], mailOutbox: [], smsOutbox: [] };
    const acces = await ensureClientPortalAccess(db, { ...quote, clientEmail: "", clientPhone: "0601020304" }, {}, REQUEST, NOW);
    assert.ok(acces.password.startsWith("Koji-"));
    assert.ok(db.users[0].passwordHash);
  });

  it("textes de l'e-mail d'accès : Koji Client, code ou mot de passe provisoire", () => {
    assert.ok(texteAccesClient({ email: "s@x.fr", identifier: "Koji-CH1234", password: "", loginUrl: "u" }).includes("saisissez s@x.fr et recevez un code"));
    assert.ok(texteAccesClient({ identifier: "Koji-CH1234", password: "Koji-AAAA-BBBB", loginUrl: "u" }).includes("mot de passe provisoire : Koji-AAAA-BBBB"));
    assert.ok(texteAccesClient({ identifier: "Koji-CH1234", existingAccount: true, loginUrl: "u" }).includes("Koji Client"));
  });
});

describe("e-mail saisi à la signature (audit 5, n° 66)", () => {
  it("reste à part et ne remplace pas l'e-mail du client", () => {
    const c = champsSignes({ clientEmail: "client@exemple.fr", clientPhone: "0601" }, { signerEmail: "Autre@Exemple.fr", signerPhone: "0699" }, { now: NOW });
    assert.equal(c.signerEmail, "autre@exemple.fr");
    assert.equal(c.clientEmail, "client@exemple.fr");
    assert.equal(c.clientPhone, "0601");
  });
  it("complète l'e-mail du client s'il manquait", () => {
    const c = champsSignes({ clientEmail: "" }, { signerEmail: "s@exemple.fr", signerPhone: "0699" }, { now: NOW });
    assert.equal(c.clientEmail, "s@exemple.fr");
    assert.equal(c.clientPhone, "0699");
  });
});

// Faux client Supabase : enregistre les filtres et rend `data`.
function fauxSupabase({ lignes = [{ id: "q1" }], lu = null } = {}) {
  const appels = [];
  const chaine = (appel) => {
    const c = {
      eq(col, v) { appel.filtres.push(["eq", col, v]); return c; },
      is(col, v) { appel.filtres.push(["is", col, v]); return c; },
      select() { return Promise.resolve({ data: lignes, error: null }); },
      maybeSingle() { return Promise.resolve({ data: lu, error: null }); },
      then(res, rej) { return Promise.resolve({ data: lignes, error: null }).then(res, rej); }
    };
    return c;
  };
  return {
    appels,
    from() {
      return {
        update(payload) { const appel = { type: "update", payload, filtres: [] }; appels.push(appel); return chaine(appel); },
        select() { const appel = { type: "select", filtres: [] }; appels.push(appel); return chaine(appel); }
      };
    }
  };
}

describe("deux signatures simultanées (audit 5, n° 65)", () => {
  it("réserve le devis par une écriture conditionnelle (réservation absente)", async () => {
    const supabase = fauxSupabase();
    const r = await reserverSignature(supabase, { id: "q1", web_extras: { signatureStatus: "En attente" } }, { maintenant: NOW });
    assert.equal(r.ok, true);
    assert.equal(r.web_extras.signatureEnCours, NOW);
    assert.deepEqual(supabase.appels[0].filtres, [["eq", "id", "q1"], ["is", "web_extras->>signatureEnCours", null]]);
  });

  it("refuse la seconde : réservation récente, ou écriture conditionnelle sans effet", async () => {
    const recente = new Date(Date.parse(NOW) - 30_000).toISOString();
    assert.equal((await reserverSignature(fauxSupabase(), { id: "q1", web_extras: { signatureEnCours: recente } }, { maintenant: NOW })).ok, false);
    assert.equal((await reserverSignature(fauxSupabase({ lignes: [] }), { id: "q1", web_extras: {} }, { maintenant: NOW })).ok, false);
  });

  it("reprend une réservation périmée en la visant exactement", async () => {
    const vieille = new Date(Date.parse(NOW) - RESERVATION_MAX_MS - 1000).toISOString();
    assert.equal(reservationPerimee(vieille, Date.parse(NOW)), true);
    const supabase = fauxSupabase();
    const r = await reserverSignature(supabase, { id: "q1", web_extras: { signatureEnCours: vieille } }, { maintenant: NOW });
    assert.equal(r.ok, true);
    assert.deepEqual(supabase.appels[0].filtres, [["eq", "id", "q1"], ["eq", "web_extras->>signatureEnCours", vieille]]);
  });

  it("rend la réservation seulement si c'est encore la sienne", async () => {
    const sienne = fauxSupabase({ lu: { web_extras: { signatureEnCours: NOW, a: 1 } } });
    await rendreReservation(sienne, "q1", NOW);
    const ecriture = sienne.appels.find((a) => a.type === "update");
    assert.deepEqual(ecriture.payload, { web_extras: { signatureEnCours: null, a: 1 } });
    const autre = fauxSupabase({ lu: { web_extras: { signatureEnCours: "autre" } } });
    await rendreReservation(autre, "q1", NOW);
    assert.equal(autre.appels.some((a) => a.type === "update"), false);
  });
});

describe("état Signé de la page par lien (audit 5, n° 50)", () => {
  const devis = {
    id: "q1", quoteNumber: "2026-041", status: "Signe", signatureStatus: "Signe", signedAt: "2026-11-03T08:12:00.000Z",
    retractationJusquau: "2026-11-17", clientEmail: "sophie.l@exemple.fr", vatRate: 10, totalHt: 100, totalTtc: 110,
    items: [{ label: "Pose", quantity: 1, unit: "u", totalHt: 100 }], company: { name: "ABL Expert Renov" }
  };
  it("ne dit « part à … » que si l'e-mail est vraiment parti", () => {
    const parti = vueLienSignature(devis, { entreprise: { nom: "ABL Expert Renov" }, exemplaire: { envoye: true } });
    assert.ok(parti.apres.texte.includes("partent à s••••@••••.fr"));
    const echec = vueLienSignature(devis, { entreprise: { nom: "ABL Expert Renov" }, exemplaire: { envoye: false } });
    assert.ok(echec.apres.texte.includes("n'a pas pu partir : téléchargez-le sur cette page."));
    assert.equal(echec.apres.texte.includes("partent à"), false);
    const rouverte = vueLienSignature(devis, { entreprise: { nom: "ABL Expert Renov" } });
    assert.ok(rouverte.apres.texte.includes("partent à"));
  });
});

describe("ouvertures du devis (audit 5, n° 11)", () => {
  it("compte les ouvertures du lien et de Koji Client, sans les rechargements", () => {
    const premiere = vuesApresOuverture({}, { maintenant: NOW });
    assert.deepEqual(premiere, { viewedAt: NOW, vuesNombre: 1, derniereVueLe: NOW });
    const tot = new Date(Date.parse(NOW) + VUE_INTERVALLE_MS - 1000).toISOString();
    assert.equal(vuesApresOuverture(premiere, { maintenant: tot }), null);
    const lendemain = "2026-12-05T09:00:00.000Z";
    assert.deepEqual(vuesApresOuverture(premiere, { maintenant: lendemain }), { viewedAt: NOW, vuesNombre: 2, derniereVueLe: lendemain });
    // Ancien devis : seulement viewedAt (une ouverture).
    assert.equal(vuesApresOuverture({ viewedAt: "2026-11-01T10:00:00.000Z" }, { maintenant: NOW }).vuesNombre, 2);
    assert.equal(vuesApresOuverture({ signatureStatus: "Signe" }, { maintenant: NOW }), null);
    assert.equal(foisEnLettres(2), "deux fois");
    assert.equal(foisEnLettres(12), "12 fois");
  });

  it("le suivi dit « ouvert deux fois, dernière fois hier » (PRO-03.3)", () => {
    const q = { status: "Envoye", signatureStatus: "En attente", sentAt: "2026-10-28T18:50:00Z", viewedAt: "2026-10-28T09:00:00Z", vuesNombre: 2, derniereVueLe: "2026-10-28T20:12:00Z" };
    assert.equal(noteSuivi(q, { aujourdhui: "2026-10-29" }), "Ouvert deux fois par le client, dernière fois hier à 21 h 12. Aucune question posée.");
    assert.equal(noteSuivi({ ...q, vuesNombre: 1 }, { aujourdhui: "2026-10-29" }), "Ouvert par le client hier à 10 h 00. Aucune question posée.");
  });

  it("les ouvertures arrivent au suivi de l'entreprise (web et app)", () => {
    const q = mapQuote({ id: "q1", web_extras: { viewedAt: NOW, vuesNombre: 3, derniereVueLe: "2026-12-05T09:00:00.000Z" } });
    assert.equal(q.vuesNombre, 3);
    assert.equal(q.derniereVueLe, "2026-12-05T09:00:00.000Z");
    assert.equal(mapQuote({ id: "q2", web_extras: { viewedAt: NOW } }).vuesNombre, 1);
  });
});

describe("signature sur place : heure des cases (audit 5, n° 35)", () => {
  it("l'heure du serveur fait foi ; celle de l'appareil est gardée à côté", () => {
    const c = consentementsSurPlace({ demandeExpresse: true, demandeExpresseLe: "2026-12-04T09:58:00.000Z", mentionTva: false, exemplaireEmail: true }, NOW);
    assert.deepEqual(c, { demandeExpresse: NOW, mentionTva: "", exemplaireEmail: NOW, heuresAppareil: { demandeExpresse: "2026-12-04T09:58:00.000Z" } });
    assert.deepEqual(consentementsSurPlace({}, NOW), { demandeExpresse: "", mentionTva: "", exemplaireEmail: "" });
  });
});

describe("session du site prolongée à l'usage (audit 1, n° 30)", () => {
  it("remplace un jeton de plus d'un jour, pas un jeton récent", () => {
    const t = Date.parse(NOW);
    assert.equal(sessionAProlonger({ expiresAt: t + DEFAULT_TTL_MS - 60_000 }, t), false);
    assert.equal(sessionAProlonger({ expiresAt: t + DEFAULT_TTL_MS - PROLONGATION_APRES_MS - 1 }, t), true);
    assert.equal(sessionAProlonger(null, t), false);
  });
});

describe("client sans e-mail à l'envoi (audit 1, n° 8)", () => {
  it("prévient l'entreprise sans bloquer l'envoi", () => {
    assert.ok(avertissementSansEmail({ kojiClient: true, adresse: " " }).startsWith("Sans e-mail, votre client"));
    assert.equal(avertissementSansEmail({ kojiClient: true, adresse: "c@x.fr" }), "");
    assert.equal(avertissementSansEmail({ kojiClient: false, adresse: "" }), "");
  });
});
