import assert from "node:assert/strict";
import { adresseConfirmee, compteRenvoye, compteSitePourApp, idPushParticulier } from "../../lib/lien-compte-app.js";

// T-55 : un compte de l'app Koji retrouve (ou crée) son compte du site.
const app = (extra = {}) => ({ id: "sb-1", email: "Karine@Exemple.fr", email_confirmed_at: "2026-11-30T10:00:00Z", user_metadata: { full_name: "Karine Leroy" }, app_metadata: { provider: "email" }, ...extra });
let n = 0;
const nouveau = () => ({ id: `client-${++n}`, portalIdentifier: `Koji-CH${1000 + n}` });
const opts = { maintenant: "2026-11-30T12:00:00Z", nouveau };

describe("Un seul compte : app Koji et espace du site", () => {
  it("retrouve d'abord le compte déjà relié, même si l'adresse a changé", () => {
    const users = [{ id: "c1", accountType: "particulier", email: "ancienne@exemple.fr", supabaseUserId: "sb-1" }];
    const r = compteSitePourApp(users, app(), opts);
    assert.equal(r.compte.id, "c1");
    assert.equal(r.modifie, false);
  });

  it("relie le compte du site qui a la même adresse confirmée, et l'active", () => {
    const users = [{ id: "c2", accountType: "particulier", email: "karine@exemple.fr", isActive: false, name: "" }];
    const r = compteSitePourApp(users, app(), opts);
    assert.equal(r.compte.id, "c2");
    assert.equal(users[0].supabaseUserId, "sb-1");
    assert.equal(users[0].isActive, true);
    assert.equal(users[0].name, "Karine Leroy");
    assert.equal(r.modifie, true);
  });

  it("refuse de relier par l'adresse si Supabase ne l'a pas confirmée", () => {
    const users = [{ id: "c2", accountType: "particulier", email: "karine@exemple.fr" }];
    const r = compteSitePourApp(users, app({ email_confirmed_at: null }), opts);
    assert.equal(r.erreur, "non_confirme");
    assert.equal(r.statut, 403);
    assert.equal(users[0].supabaseUserId, undefined, "rien n'est relié");
  });

  it("refuse un compte du site déjà relié à un autre compte de l'app", () => {
    const users = [{ id: "c2", accountType: "particulier", email: "karine@exemple.fr", supabaseUserId: "sb-autre" }];
    const r = compteSitePourApp(users, app(), opts);
    assert.equal(r.erreur, "autre_compte");
    assert.equal(r.statut, 409);
  });

  it("ignore les comptes entreprise de même adresse et crée un compte particulier relié", () => {
    const users = [{ id: "e1", accountType: "entreprise", email: "karine@exemple.fr" }];
    const r = compteSitePourApp(users, app(), opts);
    assert.equal(r.cree, true);
    assert.equal(r.compte.accountType, "particulier");
    assert.equal(r.compte.supabaseUserId, "sb-1");
    assert.equal(r.compte.isActive, true);
    assert.equal(r.compte.name, "Karine Leroy");
    assert.equal(r.compte.authProvider, "email");
    assert.deepEqual(r.compte.clientAccess, { quoteIds: [], projectIds: [] });
    assert.ok(!users.includes(r.compte), "l'appelant ajoute le compte lui-même");
  });

  it("sans session, ou sans adresse : rien", () => {
    assert.equal(compteSitePourApp([], {}, opts).statut, 401);
    assert.equal(adresseConfirmee({ email: "", email_confirmed_at: "x" }), false);
    assert.equal(adresseConfirmee({ email: "a@b.fr", confirmed_at: "x" }), true);
  });

  it("renvoie à l'app le même format que les autres connexions", () => {
    const users = [{ id: "c1", accountType: "particulier", email: "k@e.fr", supabaseUserId: "sb-1", name: "K", portalIdentifier: "Koji-CH1", passwordHash: "secret" }];
    const renvoye = compteRenvoye(compteSitePourApp(users, app(), opts).compte);
    assert.deepEqual(Object.keys(renvoye), ["id", "email", "name", "accountType", "portalIdentifier", "clientAccess"]);
    assert.equal(renvoye.passwordHash, undefined, "jamais le mot de passe");
  });

  it("envoie les push au compte de l'app relié, sinon au compte du site", () => {
    const users = [{ id: "c1", accountType: "particulier", supabaseUserId: "sb-1" }, { id: "c2", accountType: "particulier" }];
    assert.equal(idPushParticulier(users, "c1"), "sb-1");
    assert.equal(idPushParticulier(users, "c2"), "c2");
    assert.equal(idPushParticulier(users, "inconnu"), "inconnu");
  });
});
