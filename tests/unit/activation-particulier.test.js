const assert = require("assert");
const {
  ACTIVATION_TTL_MS,
  CODE_COMPTE_NON_ACTIVE,
  activerParPreuveEmail,
  attendActivation,
  compteParticulierParEmail,
  preparerNouveauLienActivation
} = require("../../lib/activation-particulier");

const T0 = Date.parse("2026-12-01T10:00:00.000Z");

const inactif = (extra = {}) => ({
  id: "client-1",
  email: "Sophie@Exemple.fr",
  name: "Sophie",
  accountType: "particulier",
  isActive: false,
  passwordHash: "h",
  passwordSalt: "s",
  activationToken: "activate-ancien",
  activationExpiresAt: "2026-11-01T00:00:00.000Z",
  ...extra
});

describe("lib/activation-particulier (audit du 1er déc., n° 16)", () => {
  it("retrouve le compte particulier de l'adresse, sans tenir compte de la casse", () => {
    const users = [
      { id: "pro", email: "sophie@exemple.fr", accountType: "entreprise" },
      inactif()
    ];
    assert.strictEqual(compteParticulierParEmail(users, " sophie@EXEMPLE.fr ").id, "client-1");
    assert.strictEqual(compteParticulierParEmail(users, "autre@exemple.fr"), null);
    assert.strictEqual(compteParticulierParEmail(users, ""), null);
    assert.strictEqual(compteParticulierParEmail(null, "a@b.fr"), null);
  });

  it("seul un compte particulier inactif et non suspendu attend son activation", () => {
    assert.strictEqual(attendActivation(inactif()), true);
    assert.strictEqual(attendActivation(inactif({ isActive: true })), false);
    assert.strictEqual(attendActivation(inactif({ isActive: undefined })), false);
    assert.strictEqual(attendActivation(inactif({ suspendu: { le: "x" } })), false);
    assert.strictEqual(attendActivation(inactif({ accountType: "entreprise" })), false);
    assert.strictEqual(attendActivation(null), false);
  });

  it("nouveau lien : nouveau jeton valable 48 h, l'ancien ne marche plus, mot de passe inchangé", () => {
    const user = inactif();
    const jeton = preparerNouveauLienActivation(user, { nouveauJeton: () => "activate-neuf", maintenant: T0 });
    assert.strictEqual(jeton, "activate-neuf");
    assert.strictEqual(user.activationToken, "activate-neuf");
    assert.strictEqual(Date.parse(user.activationExpiresAt), T0 + ACTIVATION_TTL_MS);
    assert.strictEqual(user.passwordHash, "h");
    assert.strictEqual(user.isActive, false);
  });

  it("pas de lien pour un compte déjà actif, suspendu ou inconnu", () => {
    const jamais = () => { throw new Error("ne doit pas créer de jeton"); };
    assert.strictEqual(preparerNouveauLienActivation(inactif({ isActive: true }), { nouveauJeton: jamais }), "");
    assert.strictEqual(preparerNouveauLienActivation(inactif({ suspendu: true }), { nouveauJeton: jamais }), "");
    assert.strictEqual(preparerNouveauLienActivation(null, { nouveauJeton: jamais }), "");
  });

  it("lien de réinitialisation reçu : le compte s'active et garde le nouveau mot de passe", () => {
    const user = inactif();
    assert.strictEqual(activerParPreuveEmail(user, { maintenant: T0 }), true);
    assert.strictEqual(user.isActive, true);
    assert.strictEqual(user.activationToken, null);
    assert.strictEqual(user.activationExpiresAt, null);
    assert.strictEqual(user.emailVerifiedAt, new Date(T0).toISOString());
    assert.strictEqual(user.passwordHash, "h");
  });

  it("code reçu par e-mail : le compte s'active et le mot de passe choisi avant la preuve est oublié", () => {
    const user = inactif({ password: "ancien-en-clair" });
    assert.strictEqual(activerParPreuveEmail(user, { oublierMotDePasse: true, maintenant: T0 }), true);
    assert.strictEqual(user.isActive, true);
    assert.ok(!("passwordHash" in user));
    assert.ok(!("passwordSalt" in user));
    assert.ok(!("password" in user));
  });

  it("compte déjà actif : rien ne change, son mot de passe reste", () => {
    const user = inactif({ isActive: true });
    assert.strictEqual(activerParPreuveEmail(user, { oublierMotDePasse: true }), false);
    assert.strictEqual(user.passwordHash, "h");
    assert.strictEqual(user.activationToken, "activate-ancien");
    assert.strictEqual(activerParPreuveEmail(null), false);
  });

  it("code d'erreur partagé avec la page de connexion", () => {
    assert.strictEqual(CODE_COMPTE_NON_ACTIVE, "compte_non_active");
  });
});
