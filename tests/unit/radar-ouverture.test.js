const assert = require("assert");
const { dateOuverture, radarOuvert, accesRadar, jourOuverture, messageAvantOuverture } = require("../../lib/radar-ouverture");
const { entreprisesAPrevenir } = require("../../lib/radar-diffusion");

// Accès au Radar avant l'ouverture publique : pionniers et administrateur.
describe("Radar : accès avant l'ouverture publique", () => {
  it("lit la date d'ouverture (minuit à Paris, hiver et été)", () => {
    assert.strictEqual(dateOuverture(""), "");
    assert.strictEqual(dateOuverture(undefined), process.env.RADAR_OUVERTURE_PUBLIQUE ? dateOuverture(process.env.RADAR_OUVERTURE_PUBLIQUE) : "");
    assert.strictEqual(dateOuverture("n'importe quoi"), "");
    assert.strictEqual(dateOuverture("2027-01-15"), "2027-01-14T23:00:00.000Z");
    assert.strictEqual(dateOuverture("2027-07-01"), "2027-06-30T22:00:00.000Z");
    assert.strictEqual(dateOuverture("2027-01-15T08:00:00Z"), "2027-01-15T08:00:00.000Z");
    assert.strictEqual(jourOuverture(dateOuverture("2027-01-15")), "15 janvier 2027");
    assert.ok(messageAvantOuverture(dateOuverture("2027-01-15")).includes("le 15 janvier 2027"));
  });

  it("sans date, ou date passée : ouvert à tous, sans accès anticipé", () => {
    assert.strictEqual(radarOuvert("", "2026-12-05T10:00:00Z"), true);
    assert.deepStrictEqual(accesRadar({ ouverture: "", maintenant: "2026-12-05T10:00:00Z" }), { ouvert: true, acces: true, anticipe: false, le: "" });
    assert.deepStrictEqual(accesRadar({ ouverture: "2026-12-01T00:00:00.000Z", maintenant: "2026-12-05T10:00:00Z", pionnier: true }), { ouvert: true, acces: true, anticipe: false, le: "" });
  });

  it("avant la date : pionniers et administrateur seulement", () => {
    const ouverture = dateOuverture("2027-01-15");
    const maintenant = "2026-12-05T10:00:00.000Z";
    assert.deepStrictEqual(accesRadar({ ouverture, maintenant }), { ouvert: false, acces: false, anticipe: false, le: ouverture });
    assert.deepStrictEqual(accesRadar({ ouverture, maintenant, pionnier: true }), { ouvert: false, acces: true, anticipe: true, le: ouverture });
    assert.strictEqual(accesRadar({ ouverture, maintenant, admin: true }).acces, true);
    // Le jour J, minuit à Paris : ouvert.
    assert.strictEqual(accesRadar({ ouverture, maintenant: "2027-01-14T23:00:00.000Z" }).ouvert, true);
  });

  it("alerte « nouveau chantier » : seulement les pionniers avant l'ouverture", () => {
    const pro = (id) => ({ id, email: `${id}@exemple.invalid`, is_pro: true, account_type: "entreprise", business_info: {} });
    const db = { pionniers: [{ userId: "p1", statut: "actif" }, { userId: "p2", statut: "perdu" }] };
    const rows = [pro("p1"), pro("p2"), pro("x")];
    const avant = { ouverture: dateOuverture("2027-01-15"), maintenant: "2026-12-05T10:00:00.000Z" };
    assert.deepStrictEqual(entreprisesAPrevenir(rows, {}, db, avant).map((e) => e.id), ["p1"]);
    const apres = { ouverture: dateOuverture("2027-01-15"), maintenant: "2027-01-20T10:00:00.000Z" };
    assert.deepStrictEqual(entreprisesAPrevenir(rows, {}, db, apres).map((e) => e.id), ["p1", "p2", "x"]);
    assert.deepStrictEqual(entreprisesAPrevenir(rows, {}, db, { ouverture: "" }).map((e) => e.id), ["p1", "p2", "x"]);
  });
});
