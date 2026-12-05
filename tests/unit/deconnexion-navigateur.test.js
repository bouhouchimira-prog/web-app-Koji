const assert = require("assert");
const { clesSessionSupabase, oublierSessionSupabase } = require("../../lib/deconnexion-navigateur");

// Faux localStorage (même interface : length, key, removeItem).
function stockage(entrees) {
  const m = new Map(Object.entries(entrees));
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => { m.delete(k); },
    cles: () => [...m.keys()].sort()
  };
}

describe("lib/deconnexion-navigateur (audit du 1er déc., n° 27)", () => {
  it("trouve la session Supabase gardée après Google ou Apple", () => {
    const s = stockage({
      "sb-abcd-auth-token": "{}",
      "sb-abcd-auth-token-code-verifier": "v",
      "koji-user": "{}",
      "koji-langue": "fr",
      "sb-abcd-autre": "x"
    });
    assert.deepStrictEqual(clesSessionSupabase(s).sort(), ["sb-abcd-auth-token", "sb-abcd-auth-token-code-verifier"]);
  });

  it("l'efface sans toucher aux autres réglages", () => {
    const s = stockage({ "sb-abcd-auth-token": "{}", "sb-abcd-auth-token-code-verifier": "v", "koji-langue": "fr" });
    oublierSessionSupabase(s);
    assert.deepStrictEqual(s.cles(), ["koji-langue"]);
  });

  it("stockage absent ou bloqué : ne lève jamais", () => {
    assert.deepStrictEqual(clesSessionSupabase(null), []);
    const bloque = { get length() { throw new Error("SecurityError"); } };
    assert.deepStrictEqual(clesSessionSupabase(bloque), []);
    assert.doesNotThrow(() => oublierSessionSupabase(bloque));
  });
});
