const assert = require("assert");
const { lienConnexion, lienInscription, statutAccueil } = require("../../lib/liens-connexion");
const { estRouteConnexion, suiteRefus } = require("../../lib/client-api");

describe("lib/liens-connexion (audit du 1er déc., n° 17, 24, 32, 35)", () => {
  it("particulier : jamais /login seul (qui renvoie vers /)", () => {
    assert.strictEqual(lienConnexion("particulier"), "/login?type=particulier");
    assert.strictEqual(lienConnexion("particulier", { motDePasse: true }), "/login?type=particulier&mode=motdepasse");
  });

  it("entreprise et type inconnu : connexion Koji Pro", () => {
    assert.strictEqual(lienConnexion("entreprise"), "/login?type=entreprise");
    assert.strictEqual(lienConnexion(undefined), "/login?type=entreprise");
    assert.strictEqual(lienConnexion("entreprise", { motDePasse: true }), "/login?type=entreprise");
  });

  it("« Créer un nouveau compte » suit le type de compte", () => {
    assert.strictEqual(lienInscription("particulier"), "/login?type=particulier&mode=inscription");
    assert.strictEqual(lienInscription("entreprise"), "/signup?type=entreprise");
  });

  it("« / » : un particulier connecté part sur /client, pas sur le tableau de bord Pro", () => {
    assert.strictEqual(statutAccueil({ id: "client-1", accountType: "particulier" }), "particulier");
    assert.strictEqual(statutAccueil({ id: "u1", accountType: "entreprise" }), "member");
    assert.strictEqual(statutAccueil({ id: "u1" }), "member");
    assert.strictEqual(statutAccueil(null), "guest");
    assert.strictEqual(statutAccueil({}), "guest");
  });
});

describe("lib/client-api — refus et sessions (audit n° 32 et 33)", () => {
  it("les routes de connexion ne déclenchent jamais la reconnexion forcée", () => {
    for (const chemin of [
      "/api/auth/particulier-login",
      "/api/auth/particulier-signup",
      "/api/auth/particulier-code/verifier",
      "/api/auth/login",
      "/api/auth/signup",
      "/api/auth/forgot-password",
      "/api/auth/set-password",
      "/api/auth/resend-activation",
      "/api/auth/google/finish-particulier"
    ]) {
      assert.strictEqual(estRouteConnexion(chemin), true, chemin);
    }
  });

  it("les routes Pro sous session gardent le rafraîchissement", () => {
    for (const chemin of ["/api/auth/profile", "/api/auth/change-password", "/api/auth/logout", "/api/parcours", "/api/auth/login-extra", "", undefined]) {
      assert.strictEqual(estRouteConnexion(chemin), false, String(chemin));
    }
  });

  it("particulier : un refus vérifie sa propre session au lieu de rafraîchir la session Pro", () => {
    const particulier = { id: "client-1", accountType: "particulier" };
    assert.strictEqual(suiteRefus(particulier, 401, {}), "verifier-particulier");
    assert.strictEqual(suiteRefus({ id: "u1", accountType: "entreprise" }, 401, {}), "rafraichir");
    assert.strictEqual(suiteRefus({ id: "u1" }, 500, { error: "JWT expired" }), "rafraichir");
  });

  it("pas de compte, ou une erreur qui n'est pas une session expirée : rien", () => {
    assert.strictEqual(suiteRefus(null, 401, {}), "rien");
    assert.strictEqual(suiteRefus({ id: "client-1", accountType: "particulier" }, 403, { error: "Interdit" }), "rien");
    assert.strictEqual(suiteRefus({ id: "u1" }, 400, { error: "Champ manquant" }), "rien");
  });
});
