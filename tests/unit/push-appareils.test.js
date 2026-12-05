const assert = require("assert");
const { enregistrerAppareil, retirerAppareil } = require("../../lib/push-appareils");

// Faux client Supabase : table device_tokens en mémoire, filtres eq/neq.
function fauxSupabase(lignes = []) {
  const table = [...lignes];
  const client = {
    table,
    from(nom) {
      assert.strictEqual(nom, "device_tokens");
      return {
        async upsert(ligne) {
          const i = table.findIndex((l) => l.user_id === ligne.user_id && l.device_token === ligne.device_token);
          if (i >= 0) table[i] = { ...table[i], ...ligne };
          else table.push({ ...ligne });
          return { error: null };
        },
        delete() {
          const filtres = [];
          const requete = {
            eq(col, v) { filtres.push((l) => l[col] === v); return requete; },
            neq(col, v) { filtres.push((l) => l[col] !== v); return requete; },
            then(resoudre) {
              for (let i = table.length - 1; i >= 0; i -= 1) {
                if (filtres.every((f) => f(table[i]))) table.splice(i, 1);
              }
              resoudre({ error: null });
            }
          };
          return requete;
        }
      };
    }
  };
  return client;
}

describe("lib/push-appareils (audit du 1er déc., n° 28)", () => {
  it("se déconnecter retire le jeton de ce compte seulement", async () => {
    const sb = fauxSupabase([
      { user_id: "a", device_token: "tel-1" },
      { user_id: "a", device_token: "tablette" },
      { user_id: "b", device_token: "tel-2" }
    ]);
    const r = await retirerAppareil(sb, { userId: "a", deviceToken: "tel-1" });
    assert.strictEqual(r.error, null);
    assert.deepStrictEqual(sb.table.map((l) => `${l.user_id}:${l.device_token}`), ["a:tablette", "b:tel-2"]);
  });

  it("une autre personne se connecte sur le même téléphone : l'ancien compte n'y reçoit plus rien", async () => {
    const sb = fauxSupabase([
      { user_id: "a", device_token: "tel-1" },
      { user_id: "a", device_token: "tablette" }
    ]);
    const r = await enregistrerAppareil(sb, { userId: "b", deviceToken: "tel-1", platform: "android", maintenant: new Date("2026-12-01T10:00:00Z") });
    assert.strictEqual(r.error, null);
    assert.deepStrictEqual(sb.table.map((l) => `${l.user_id}:${l.device_token}`).sort(), ["a:tablette", "b:tel-1"]);
    const ligne = sb.table.find((l) => l.user_id === "b");
    assert.strictEqual(ligne.platform, "android");
    assert.strictEqual(ligne.updated_at, "2026-12-01T10:00:00.000Z");
  });

  it("réenregistrer le même jeton du même compte ne crée pas de doublon", async () => {
    const sb = fauxSupabase([{ user_id: "a", device_token: "tel-1", platform: "ios" }]);
    await enregistrerAppareil(sb, { userId: "a", deviceToken: "tel-1", platform: "ios" });
    assert.strictEqual(sb.table.length, 1);
  });

  it("échec de l'enregistrement : l'erreur remonte, rien n'est retiré", async () => {
    const sb = fauxSupabase([{ user_id: "a", device_token: "tel-1" }]);
    const enPanne = { from: () => ({ upsert: async () => ({ error: { message: "panne" } }), delete: () => { throw new Error("ne doit pas nettoyer"); } }) };
    const r = await enregistrerAppareil(enPanne, { userId: "b", deviceToken: "tel-1", platform: "ios" });
    assert.strictEqual(r.error.message, "panne");
    assert.strictEqual(sb.table.length, 1);
  });
});
