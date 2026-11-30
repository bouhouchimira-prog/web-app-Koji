import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { configurationApple, revoquerApple, secretClientApple } from "../../lib/apple-revocation.js";

// Révocation de « Se connecter avec Apple » à la suppression du compte.
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" });
const env = { APPLE_TEAM_ID: "TEAM123", APPLE_SIGNIN_KEY_ID: "KEY456", APPLE_SIGNIN_PRIVATE_KEY: pem.replace(/\n/g, "\\n") };

function fauxApple(reponses) {
  const appels = [];
  const fetchImpl = async (url, init) => {
    appels.push({ url, champs: Object.fromEntries(new URLSearchParams(init.body)) });
    const r = reponses.shift();
    return { ok: r.ok, status: r.status || (r.ok ? 200 : 400), json: async () => r.json || {} };
  };
  return { appels, fetchImpl };
}

describe("Révocation de « Se connecter avec Apple »", () => {
  it("lit la configuration, clé .p8 avec retours à la ligne échappés", () => {
    assert.equal(configurationApple({}), null);
    const conf = configurationApple(env);
    assert.equal(conf.teamId, "TEAM123");
    assert.ok(conf.cle.includes("\n-----END PRIVATE KEY-----"));
  });

  it("signe un client_secret ES256 valide pour Apple", () => {
    const jwt = secretClientApple(configurationApple(env), "com.koji.client", 1_800_000_000);
    const [h, c, s] = jwt.split(".");
    assert.deepEqual(JSON.parse(Buffer.from(h, "base64url")), { alg: "ES256", kid: "KEY456" });
    const corps = JSON.parse(Buffer.from(c, "base64url"));
    assert.deepEqual(corps, { iss: "TEAM123", iat: 1_800_000_000, exp: 1_800_000_300, aud: "https://appleid.apple.com", sub: "com.koji.client" });
    const ok = verify("sha256", Buffer.from(`${h}.${c}`), { key: createPublicKey(privateKey), dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
    assert.ok(ok, "signature vérifiable avec la clé publique");
  });

  it("échange le code puis révoque le jeton", async () => {
    const { appels, fetchImpl } = fauxApple([{ ok: true, json: { refresh_token: "rt-1", access_token: "at-1" } }, { ok: true }]);
    const r = await revoquerApple({ code: "c-1", clientId: "com.koji.client" }, { env, fetchImpl });
    assert.deepEqual(r, { statut: "revoque" });
    assert.equal(appels[0].url, "https://appleid.apple.com/auth/token");
    assert.equal(appels[0].champs.grant_type, "authorization_code");
    assert.equal(appels[0].champs.code, "c-1");
    assert.equal(appels[1].url, "https://appleid.apple.com/auth/revoke");
    assert.deepEqual([appels[1].champs.token, appels[1].champs.token_type_hint], ["rt-1", "refresh_token"]);
  });

  it("ne lève jamais : non configuré, app inconnue, refus d'Apple", async () => {
    assert.equal((await revoquerApple({ code: "c", clientId: "com.koji.client" }, { env: {} })).statut, "non_configure");
    assert.equal((await revoquerApple({ code: "c", clientId: "com.autre.app" }, { env })).statut, "refuse");
    assert.equal((await revoquerApple({ code: "", clientId: "com.koji.client" }, { env })).statut, "refuse");
    const { fetchImpl } = fauxApple([{ ok: false, json: { error: "invalid_grant" } }]);
    assert.deepEqual(await revoquerApple({ code: "c", clientId: "com.koji.pro" }, { env, fetchImpl }), { statut: "echec", detail: "jeton : invalid_grant" });
    const casse = async () => { throw new Error("réseau"); };
    assert.equal((await revoquerApple({ code: "c", clientId: "com.koji.pro" }, { env, fetchImpl: casse })).statut, "echec");
  });
});
