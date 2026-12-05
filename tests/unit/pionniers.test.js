const assert = require("assert");
const {
  placesRestantes, departementDe, metierDe, eligibilitePionnier, nouveauPionnier, estPionnier, jetonsActivation
} = require("../../lib/pionniers");
const { soldeJetons } = require("../../lib/radar-jetons");

// Programme pionniers (propositions d'Imed, points 9 à 11) et jetons offerts
// avec date limite (point 8).
const actif = (userId, metier, departement, formule = "pro") => ({ userId, metier, departement, formule, statut: "actif" });

describe("programme pionniers", () => {
  it("compte les places restantes sur un seul compteur", () => {
    assert.strictEqual(placesRestantes([]), 150);
    assert.strictEqual(placesRestantes([actif("a", "plombier", "93"), { ...actif("b", "plombier", "93"), statut: "perdu" }]), 149);
  });

  it("lit le département et le métier", () => {
    assert.deepStrictEqual(["93200", "75011", "20000", "20200", "97400", "123"].map(departementDe), ["93", "75", "2A", "2B", "974", ""]);
    assert.strictEqual(metierDe(["Électricien", "Plombier"]), "electricien");
  });

  it("applique le quota de 10 par métier et département, et 30 places Business", () => {
    const dix = Array.from({ length: 10 }, (_, i) => actif(`u${i}`, "plombier", "93"));
    assert.strictEqual(eligibilitePionnier({ pionniers: dix, userId: "x", metier: "plombier", departement: "93" }).raison, "quota");
    assert.strictEqual(eligibilitePionnier({ pionniers: dix, userId: "x", metier: "plombier", departement: "94" }).ok, true);
    assert.strictEqual(eligibilitePionnier({ pionniers: dix, userId: "x", metier: "peintre", departement: "93" }).ok, true);
    const trente = Array.from({ length: 30 }, (_, i) => actif(`b${i}`, `m${i}`, "75", "business"));
    assert.strictEqual(eligibilitePionnier({ pionniers: trente, userId: "x", formule: "business", metier: "plombier", departement: "93" }).raison, "business");
    assert.strictEqual(eligibilitePionnier({ pionniers: trente, userId: "x", formule: "pro", metier: "plombier", departement: "93" }).ok, true);
    const pleins = Array.from({ length: 150 }, (_, i) => actif(`p${i}`, `m${i}`, "75"));
    assert.strictEqual(eligibilitePionnier({ pionniers: pleins, userId: "x", metier: "plombier", departement: "93" }).raison, "complet");
    assert.strictEqual(eligibilitePionnier({ pionniers: [], userId: "x", metier: "", departement: "93" }).raison, "profil");
    assert.strictEqual(eligibilitePionnier({ pionniers: [{ ...actif("x", "plombier", "93"), statut: "perdu" }], userId: "x", metier: "plombier", departement: "93" }).raison, "perdu");
  });

  it("bloque le prix 24 mois et reconnaît un pionnier actif", () => {
    const p = nouveauPionnier({ userId: "x", formule: "pro", interval: "year", metier: "plombier", departement: "93", maintenant: "2026-12-04T10:00:00.000Z" });
    assert.strictEqual(p.prixBloqueJusquA, "2028-12-04T10:00:00.000Z");
    assert.strictEqual(estPionnier([p], "x"), true);
  });

  it("offre 10 jetons en passant à Pro, 10 ou 30 aux pionniers, une seule fois", () => {
    const m = "2026-12-04T10:00:00.000Z";
    const pro = jetonsActivation({ userId: "x", formule: "pro", maintenant: m });
    assert.deepStrictEqual([pro.quantite, pro.offert, pro.expireLe], [10, "activation", "2027-02-02T10:00:00.000Z"]);
    assert.strictEqual(jetonsActivation({ userId: "x", formule: "pro", pionnier: true, interval: "year", maintenant: m }).quantite, 30);
    assert.strictEqual(jetonsActivation({ userId: "x", formule: "business", pionnier: true, interval: "month", maintenant: m }).quantite, 10);
    assert.strictEqual(jetonsActivation({ userId: "x", formule: "standard", maintenant: m }), null);
    assert.strictEqual(jetonsActivation({ achats: [pro], userId: "x", formule: "business", maintenant: m }), null);
  });
});

describe("solde : jetons achetés sans date limite, jetons offerts qui expirent", () => {
  const achats = [
    { quantite: 10, offert: "activation", le: "2026-12-01T00:00:00Z", expireLe: "2027-01-30T00:00:00Z" },
    { quantite: 20, le: "2026-12-02T00:00:00Z" }
  ];
  it("prend d'abord les jetons offerts", () => {
    const positions = [{ jetons: { n: 8, etat: "debites", le: "2026-12-10T00:00:00Z" } }];
    const s = soldeJetons({ positions, achats, maintenant: "2026-12-15T00:00:00Z" });
    assert.deepStrictEqual([s.solde, s.expires], [22, 0]);
    // Après la date limite : les 2 jetons offerts restants disparaissent.
    const apres = soldeJetons({ positions, achats, maintenant: "2027-02-01T00:00:00Z" });
    assert.deepStrictEqual([apres.solde, apres.expires], [20, 2]);
  });
  it("ne fait jamais expirer un jeton acheté", () => {
    const s = soldeJetons({ achats: [{ quantite: 5, le: "2020-01-01T00:00:00Z" }], maintenant: "2030-01-01T00:00:00Z" });
    assert.strictEqual(s.solde, 5);
  });
});
