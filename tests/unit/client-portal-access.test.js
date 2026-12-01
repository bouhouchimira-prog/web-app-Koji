const assert = require("assert");
const { ensureClientPortalAccess, accesRegenerable } = require("../../lib/client-portal-access");

const NOW = "2026-11-17T12:00:00.000Z";
const REQUEST = { url: "https://getkoji.example/api/signature" };

function fixture(existing) {
  return {
    users: existing ? [existing] : [],
    mailOutbox: [],
    smsOutbox: []
  };
}

function quote() {
  return {
    id: "quote-1",
    projectId: "project-1",
    quoteNumber: "2026_0001",
    client: "Client test",
    clientEmail: "",
    clientPhone: "0601020304"
  };
}

function existingAccount(extra = {}) {
  return {
    id: "client-existing",
    accountType: "particulier",
    email: "existant@example.fr",
    name: "Nom existant",
    passwordHash: "hash-original",
    passwordSalt: "salt-original",
    isActive: false,
    personal: { phone: "0601020304" },
    clientAccess: { quoteIds: [], projectIds: [] },
    ...extra
  };
}

describe("lib/client-portal-access — rattachement à un compte existant", () => {
  it("ne réinitialise jamais le mot de passe et ne réactive pas le compte", async () => {
    const db = fixture(existingAccount());
    const access = await ensureClientPortalAccess(
      db,
      quote(),
      { signerPhone: "0601020304", signerName: "Nom choisi par un attaquant" },
      REQUEST,
      NOW
    );

    const user = db.users[0];
    assert.strictEqual(user.passwordHash, "hash-original");
    assert.strictEqual(user.passwordSalt, "salt-original");
    assert.strictEqual(user.isActive, false);
    assert.strictEqual(user.name, "Nom existant");
    assert.strictEqual(access.password, "");
    assert.strictEqual(access.existingAccount, true);
    assert.deepStrictEqual(user.clientAccess.quoteIds, ["quote-1"]);
    assert.deepStrictEqual(user.clientAccess.projectIds, ["project-1"]);
    assert.strictEqual(db.smsOutbox[0].text.includes("Mot de passe provisoire"), false);
    assert.ok(db.smsOutbox[0].text.includes("mot de passe habituel"));
  });

  it("conserve un ancien mot de passe en clair tant qu'il n'a pas été migré au login", async () => {
    const db = fixture(existingAccount({ password: "legacy-password", passwordHash: undefined, passwordSalt: undefined }));
    await ensureClientPortalAccess(db, quote(), { signerPhone: "0601020304" }, REQUEST, NOW);
    assert.strictEqual(db.users[0].password, "legacy-password");
  });

  it("crée des identifiants uniquement pour un nouveau compte", async () => {
    const db = fixture(null);
    const access = await ensureClientPortalAccess(db, quote(), { signerPhone: "0601020304" }, REQUEST, NOW);

    assert.strictEqual(db.users.length, 1);
    assert.strictEqual(access.existingAccount, false);
    assert.ok(access.password.startsWith("Koji-"));
    assert.ok(db.users[0].passwordHash);
    assert.notStrictEqual(db.users[0].passwordHash, access.password);
    // Lot A1 : le brouillon d'envoi ne garde jamais le mot de passe en clair.
    assert.strictEqual(db.smsOutbox[0].text.includes(access.password), false);
    assert.ok(db.smsOutbox[0].text.includes("Mot de passe provisoire : envoyé au client, non conservé par Koji"));
  });
});

// Faille du 1er déc. 2026 : une entreprise ne doit jamais pouvoir changer le
// mot de passe d'un compte qu'elle n'a pas créé depuis ce contact.
describe("accesRegenerable", () => {
  const contact = { id: "c1" };
  it("autorise la création d'un nouvel accès", () => {
    assert.equal(accesRegenerable(null, contact), true);
  });
  it("autorise la régénération d'un accès créé par ce contact et jamais utilisé", () => {
    assert.equal(accesRegenerable({ accountType: "particulier", creeParContactId: "c1" }, contact), true);
  });
  it("refuse un compte du particulier créé ailleurs (inscription, urgence, autre entreprise)", () => {
    assert.equal(accesRegenerable({ accountType: "particulier" }, contact), false);
    assert.equal(accesRegenerable({ accountType: "particulier", creeParContactId: "autre" }, contact), false);
  });
  it("refuse un compte déjà utilisé, relié à l'app, ou un compte d'entreprise", () => {
    assert.equal(accesRegenerable({ accountType: "particulier", creeParContactId: "c1", lastLoginAt: "2026-11-30T10:00:00Z" }, contact), false);
    assert.equal(accesRegenerable({ accountType: "particulier", creeParContactId: "c1", supabaseUserId: "sb1" }, contact), false);
    assert.equal(accesRegenerable({ accountType: "entreprise", creeParContactId: "c1" }, contact), false);
    assert.equal(accesRegenerable({ creeParContactId: "c1" }, contact), false);
  });
});
