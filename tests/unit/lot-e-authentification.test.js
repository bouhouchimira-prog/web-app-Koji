const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { createHmac } = require("crypto");

process.env.SUPABASE_SERVICE_ROLE_KEY = "test-lot-e-secret";
const {
  issuePortalToken,
  jetonPortailPour,
  lirePortalToken,
  verifyPortalToken,
  sessionPortailValide,
  revoquerSessionPortail,
  revoquerSessionsPortail,
  getVerifiedPortalUserId,
  getPortalToken
} = require("../../lib/portal-session");
const {
  motDePasseCompteValide,
  aUnMotDePasse,
  appliquerNouveauMotDePasse,
  recopierSurLeSite
} = require("../../lib/mot-de-passe-compte");
const { hashPassword, verifyHashedPassword } = require("../../lib/password-hash");
const {
  consentementDonne,
  enregistrerConsentement,
  accordSsoValide,
  VERSION_CONDITIONS
} = require("../../lib/consentement-inscription");
const { cheminDeRetour, lienConnexionAvecRetour } = require("../../lib/retour-connexion");
const { associationApple } = require("../../lib/liens-universels");
const { agir } = require("../../lib/moderation");

// Requête minimale : cookie de portail, en-tête, URL.
function requete({ cookie = "", bearer = "", url = "https://getkoji.io/api/x" } = {}) {
  return {
    url,
    cookies: { get: (nom) => (nom === "koji_portal_session" && cookie ? { value: cookie } : undefined) },
    headers: { get: (nom) => (nom === "authorization" && bearer ? `Bearer ${bearer}` : null) }
  };
}

// Jeton d'avant le lot E (3 morceaux, secret brut).
function ancienJeton(userId, expiresAt) {
  const payload = `${userId}.${expiresAt}`;
  const sig = createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY).update(payload).digest("base64url");
  return Buffer.from(`${payload}.${sig}`).toString("base64url");
}

describe("Lot E · révocation des sessions du portail (audit n° 29)", () => {
  it("un jeton neuf porte la version du compte et un identifiant de session", () => {
    const lu = lirePortalToken(jetonPortailPour({ id: "client-1", sessionVersion: 3 }));
    assert.equal(lu.userId, "client-1");
    assert.equal(lu.version, 3);
    assert.ok(lu.sid.length >= 8);
  });

  it("les jetons d'avant le lot E restent valables (version 0) : pas de déconnexion de masse", async () => {
    const jeton = ancienJeton("client-1", Date.now() + 60_000);
    assert.equal(verifyPortalToken(jeton), "client-1");
    const id = await getVerifiedPortalUserId(requete({ cookie: jeton }), null, { lireComptes: async () => [{ id: "client-1" }] });
    assert.equal(id, "client-1");
  });

  it("refuse un jeton falsifié ou expiré", () => {
    const jeton = issuePortalToken("client-1", { ttlMs: 60_000 });
    assert.equal(lirePortalToken(`${jeton.slice(0, -3)}abc`), null);
    assert.equal(lirePortalToken(issuePortalToken("client-1", { ttlMs: -1 })), null);
    assert.equal(lirePortalToken(ancienJeton("client-1", Date.now() - 1)), null);
  });

  it("un jeton signé avec le secret brut (autre type de jeton) ne passe pas pour un jeton neuf", () => {
    const payload = `client-1.${Date.now() + 60_000}.0.abc`;
    const sig = createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY).update(payload).digest("base64url");
    assert.equal(lirePortalToken(Buffer.from(`${payload}.${sig}`).toString("base64url")), null);
  });

  it("changement de mot de passe : toutes les sessions antérieures tombent, la nouvelle passe", async () => {
    const compte = { id: "client-1" };
    const avant = jetonPortailPour(compte);
    const ancien = ancienJeton("client-1", Date.now() + 60_000);
    revoquerSessionsPortail(compte);
    const apres = jetonPortailPour(compte);
    const lire = async () => [compte];
    assert.equal(await getVerifiedPortalUserId(requete({ cookie: avant }), null, { lireComptes: lire }), "");
    assert.equal(await getVerifiedPortalUserId(requete({ cookie: ancien }), null, { lireComptes: lire }), "");
    assert.equal(await getVerifiedPortalUserId(requete({ cookie: apres }), null, { lireComptes: lire }), "client-1");
  });

  it("déconnexion : seule cette session tombe ; un ancien jeton sans identifiant ferme tout", () => {
    const compte = { id: "client-1" };
    const a = lirePortalToken(jetonPortailPour(compte));
    const b = lirePortalToken(jetonPortailPour(compte));
    revoquerSessionPortail(compte, a);
    assert.equal(sessionPortailValide(a, compte), false);
    assert.equal(sessionPortailValide(b, compte), true);
    revoquerSessionPortail(compte, lirePortalToken(ancienJeton("client-1", Date.now() + 60_000)));
    assert.equal(sessionPortailValide(b, compte), false);
  });

  it("la liste des sessions révoquées ne garde que celles encore valables", () => {
    const compte = { id: "c", sessionsRevoquees: [{ sid: "vieux", exp: Date.now() - 1 }] };
    revoquerSessionPortail(compte, { userId: "c", sid: "neuf", expiresAt: Date.now() + 1000, version: 0 });
    assert.deepEqual(compte.sessionsRevoquees.map((s) => s.sid), ["neuf"]);
  });

  it("compte suspendu : session refusée tout de suite", () => {
    const compte = { id: "c" };
    const lu = lirePortalToken(jetonPortailPour(compte));
    compte.suspendu = { le: "2026-12-02" };
    assert.equal(sessionPortailValide(lu, compte), false);
  });

  it("le jeton dans l'URL (?portalToken=) n'est plus lu ; l'en-tête de l'app oui", () => {
    const jeton = jetonPortailPour({ id: "c" });
    assert.equal(getPortalToken(requete({ url: `https://getkoji.io/api/x?portalToken=${jeton}` })), "");
    assert.equal(getPortalToken(requete({ bearer: jeton })), jeton);
  });

  it("suspension depuis le back-office : les sessions d'avant ne reviennent pas à la réactivation", async () => {
    const particulier = { id: "part-1", accountType: "particulier", name: "Laura" };
    const db = { users: [particulier], chantierOffres: [{ id: "offre-1", userId: "part-1", description: "x", status: "Publiee" }] };
    const acces = { async suspendre() {} };
    const lu = lirePortalToken(jetonPortailPour(particulier));
    const report = { id: "r1", userId: "pro-1", sessionKind: "entreprise", cible: { type: "offre_radar", id: "offre-1" } };
    assert.equal((await agir(report, "suspendre", { db, acces })).ok, true);
    assert.equal(particulier.sessionVersion, 1);
    assert.equal((await agir(report, "reactiver", { db, acces })).ok, true);
    assert.equal(sessionPortailValide(lu, particulier), false);
  });

  it("compte de l'app suspendu : son espace du site relié est fermé aussi", async () => {
    const relie = { id: "part-2", accountType: "particulier", supabaseUserId: "app-9" };
    const db = { users: [relie] };
    const bannis = new Set();
    const acces = {
      async devis(id) { return id === "q1" ? { id: "q1", user_id: "pro-1" } : null; },
      async messagesDevis() { return [{ id: "d2", quote_id: "q1", text: "Insulte", author_email: "jean@exemple.invalid" }]; },
      async entreprise(id) { return id === "app-9" ? { type: "particulier", compte: "supabase", id, nom: "Jean", email: "jean@exemple.invalid", suspendu: bannis.has(id) } : null; },
      async compteParEmail(email) { return email === "jean@exemple.invalid" ? acces.entreprise("app-9") : null; },
      async suspendre(id, oui) { if (oui) bannis.add(id); }
    };
    const report = { id: "r2", userId: "pro-1", cible: { type: "message_devis", id: "q1" } };
    assert.equal((await agir(report, "suspendre", { db, acces })).ok, true);
    assert.ok(bannis.has("app-9"));
    assert.equal(relie.sessionVersion, 1);
  });

  it("chaque route vérifie la session de façon asynchrone (await partout)", () => {
    const racine = path.join(__dirname, "..", "..");
    const fautifs = [];
    const parcourir = (dossier) => {
      for (const e of fs.readdirSync(dossier, { withFileTypes: true })) {
        if (e.name === "node_modules" || e.name.startsWith(".next")) continue;
        const p = path.join(dossier, e.name);
        if (e.isDirectory()) parcourir(p);
        else if (/\.(js|jsx|ts)$/.test(e.name) && !p.endsWith(path.join("lib", "portal-session.js"))) {
          const texte = fs.readFileSync(p, "utf8");
          const appels = texte.match(/[^\w]getVerifiedPortalUserId\(/g) || [];
          const attendus = texte.match(/await getVerifiedPortalUserId\(/g) || [];
          if (appels.length !== attendus.length) fautifs.push(path.relative(racine, p));
        }
      }
    };
    parcourir(path.join(racine, "app"));
    parcourir(path.join(racine, "lib"));
    assert.deepEqual(fautifs, []);
  });
});

describe("Lot E · un seul mot de passe (audit n° 23)", () => {
  const avecMotDePasse = (mdp, extra = {}) => {
    const { salt, hash } = hashPassword(mdp);
    return { id: "c", accountType: "particulier", email: "a@exemple.fr", passwordSalt: salt, passwordHash: hash, ...extra };
  };

  it("le mot de passe du site est accepté tel quel, sans rognage, et l'ancien rognage reste toléré", async () => {
    assert.equal(await motDePasseCompteValide(avecMotDePasse("secret12 "), "secret12 "), true);
    assert.equal(await motDePasseCompteValide(avecMotDePasse("secret12"), " secret12 "), true);
    assert.equal(await motDePasseCompteValide(avecMotDePasse("secret12"), "autre123"), false);
  });

  it("un espace relié accepte le mot de passe de l'app (Supabase)", async () => {
    const compte = { id: "c", accountType: "particulier", supabaseUserId: "sb-1" };
    const verifierSupabase = async (id, mdp) => id === "sb-1" && mdp === "appli123";
    assert.equal(await motDePasseCompteValide(compte, "appli123", { verifierSupabase }), true);
    assert.equal(await motDePasseCompteValide(compte, "mauvais1", { verifierSupabase }), false);
    // Espace non relié : Supabase n'est jamais consulté.
    assert.equal(await motDePasseCompteValide({ id: "d" }, "appli123", { verifierSupabase }), false);
  });

  it("un compte Google ou Apple sans mot de passe n'a rien à redemander", async () => {
    const compte = { id: "c", supabaseUserId: "sb-1" };
    assert.equal(await aUnMotDePasse(compte, { supabaseAUnMotDePasse: async () => false }), false);
    assert.equal(await aUnMotDePasse(compte, { supabaseAUnMotDePasse: async () => true }), true);
    assert.equal(await aUnMotDePasse(avecMotDePasse("x1234567")), true);
  });

  it("nouveau mot de passe : écrit des deux côtés, sessions du site fermées", async () => {
    const compte = avecMotDePasse("ancien12", { supabaseUserId: "sb-1" });
    const ecrits = [];
    await appliquerNouveauMotDePasse(compte, "nouveau12", { majSupabase: async (id, mdp) => ecrits.push([id, mdp]) });
    assert.deepEqual(ecrits, [["sb-1", "nouveau12"]]);
    assert.equal(verifyHashedPassword("nouveau12", compte.passwordSalt, compte.passwordHash), true);
    assert.equal(compte.sessionVersion, 1);
  });

  it("échec côté app : rien ne change sur le site", async () => {
    const compte = avecMotDePasse("ancien12", { supabaseUserId: "sb-1" });
    const hash = compte.passwordHash;
    await assert.rejects(appliquerNouveauMotDePasse(compte, "nouveau12", { majSupabase: async () => { throw new Error("panne"); } }));
    assert.equal(compte.passwordHash, hash);
    assert.equal(compte.sessionVersion, undefined);
  });

  it("mot de passe changé dans l'app : recopié sur l'espace relié seulement", () => {
    const relie = { id: "a", accountType: "particulier", supabaseUserId: "sb-1" };
    const autre = { id: "b", accountType: "particulier", supabaseUserId: "sb-2" };
    assert.equal(recopierSurLeSite([relie, autre], "sb-1", "nouveau12"), 1);
    assert.equal(verifyHashedPassword("nouveau12", relie.passwordSalt, relie.passwordHash), true);
    assert.equal(relie.sessionVersion, 1);
    assert.equal(autre.passwordHash, undefined);
    assert.equal(recopierSurLeSite([relie], "", "x"), 0);
  });
});

describe("Lot E · accord à l'inscription (audit n° 13)", () => {
  it("seul un vrai booléen vaut accord (jamais « on », 1, ou absent)", () => {
    assert.equal(consentementDonne({ consentement: true }), true);
    for (const v of ["on", 1, "true", undefined, null, false]) assert.equal(consentementDonne({ consentement: v }), false);
    assert.equal(consentementDonne(null), false);
  });

  it("garde la date, la version des textes et le moyen", () => {
    const u = enregistrerConsentement({}, { moyen: "google", maintenant: "2026-12-02T10:00:00Z" });
    assert.deepEqual(u.consentementInscription, { le: "2026-12-02T10:00:00Z", version: VERSION_CONDITIONS, moyen: "google" });
    assert.equal(u.consentementInscriptionLe, "2026-12-02T10:00:00Z");
  });

  it("l'accord donné avant Google ou Apple vaut 30 minutes", () => {
    const t = 1_000_000_000;
    assert.equal(accordSsoValide(String(t - 60_000), t), true);
    assert.equal(accordSsoValide(String(t - 31 * 60_000), t), false);
    assert.equal(accordSsoValide("", t), false);
    assert.equal(accordSsoValide(String(t + 5000), t), false);
  });
});

describe("Lot E · retour à la page demandée (audit n° 11 et 30)", () => {
  it("garde un chemin du site, refuse toute autre adresse", () => {
    assert.equal(cheminDeRetour("/client/chantier/q1?onglet=devis"), "/client/chantier/q1?onglet=devis");
    for (const v of ["https://evil.example", "//evil.example", "/\\evil", "javascript:alert(1)", "/api/client/profile", "/login?type=particulier", "", null]) {
      assert.equal(cheminDeRetour(v), "/client");
    }
  });

  it("lien de connexion avec la page à rouvrir", () => {
    assert.equal(lienConnexionAvecRetour("/client/messages?fil=a:b"), "/login?type=particulier&next=%2Fclient%2Fmessages%3Ffil%3Da%3Ab");
    assert.equal(lienConnexionAvecRetour("/client"), "/login?type=particulier");
    assert.equal(lienConnexionAvecRetour("/client/x", { motDePasse: true }), "/login?type=particulier&mode=motdepasse&next=%2Fclient%2Fx");
  });
});

describe("Lot E · Universal Links (apple-app-site-association)", () => {
  it("sans identifiant d'équipe valable, rien n'est associé", () => {
    assert.deepEqual(associationApple(""), { applinks: { details: [] } });
    assert.deepEqual(associationApple("A_REMPLACER"), { applinks: { details: [] } });
  });

  it("avec l'identifiant : l'app Koji, /client et /signature, sans les avenants", () => {
    const d = associationApple("ABCDE12345").applinks.details[0];
    assert.deepEqual(d.appIDs, ["ABCDE12345.com.koji.client"]);
    assert.deepEqual(d.components[0], { "/": "/signature/avenant/*", exclude: true });
    assert.ok(d.components.some((c) => c["/"] === "/client/*"));
  });

  it("assetlinks.json déclare les deux apps", () => {
    const liens = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "public", ".well-known", "assetlinks.json"), "utf8"));
    assert.deepEqual(liens.map((l) => l.target.package_name), ["com.koji.client", "com.koji.pro"]);
  });
});
