const assert = require("assert");
const { finEnchere, enchereOuverte, classementMises, vueEnchere, validerMise, resultatEnchere } = require("../../lib/radar-enchere");
const { cloturerEncheres } = require("../../lib/radar-enchere-serveur");
const { etatPosition, soldeJetons, positionsAvecEtat } = require("../../lib/radar-jetons");

// Enchère des chantiers de plus de 60 000 € (propositions d'Imed, point 6).
const OFFRE = { id: "radar-9", userId: "cli-1", status: "Publiee", publishedAt: "2026-12-04T10:00:00.000Z", enchere: true };
const mise = (id, e, jetons, miseLe, extra = {}) => ({ id, offerId: "radar-9", entrepriseUserId: e, status: "Active", enchere: true, jetons, miseLe, createdAt: miseLe, message: `Bonjour, ici ${e}`, creneaux: ["2026-12-20T09:00:00.000Z"], ...extra });

describe("enchère des chantiers de plus de 60 000 €", () => {
  it("dure 48 h à partir de la publication", () => {
    assert.strictEqual(finEnchere(OFFRE), "2026-12-06T10:00:00.000Z");
    assert.strictEqual(enchereOuverte(OFFRE, "2026-12-06T09:59:00.000Z"), true);
    assert.strictEqual(enchereOuverte(OFFRE, "2026-12-06T10:00:00.000Z"), false);
  });

  it("classe les mises, la plus ancienne passe devant à égalité, sans montrer les noms", () => {
    const positions = [mise("a", "e1", 30, "2026-12-04T11:00:00Z"), mise("b", "e2", 40, "2026-12-04T12:00:00Z"), mise("c", "e3", 30, "2026-12-04T10:30:00Z"), mise("d", "e4", 26, "2026-12-04T13:00:00Z")];
    assert.deepStrictEqual(classementMises(positions, "radar-9").map((p) => p.id), ["b", "c", "a", "d"]);
    const v = vueEnchere(positions, OFFRE, "e1", "2026-12-05T10:00:00Z");
    assert.deepStrictEqual([v.ouverte, v.heuresRestantes, v.maMise, v.monRang, v.seuil, v.nombreMises], [true, 24, 30, 3, 30, 4]);
    assert.ok(v.mises.every((m) => !("entrepriseUserId" in m)));
  });

  it("refuse une mise trop basse, qui descend, ou sans les jetons", () => {
    assert.match(validerMise({ mise: 20, solde: 100 }).erreur, /25 jetons/);
    assert.match(validerMise({ mise: 30, maMise: 30, solde: 100 }).erreur, /seulement monter/);
    assert.deepStrictEqual(validerMise({ mise: 40, maMise: 30, solde: 4 }).manque, 6);
    assert.deepStrictEqual(validerMise({ mise: 40, maMise: 30, solde: 10 }), { mise: 40 });
    assert.match(validerMise({ mise: 40, solde: 100, ouverte: false }).erreur, /terminée/);
  });

  it("réserve la mise pendant l'enchère", () => {
    const p = mise("a", "e1", 30, "2026-12-04T11:00:00Z");
    const e = etatPosition(p, { offre: OFFRE, maintenant: "2026-12-05T10:00:00Z" });
    assert.deepStrictEqual([e.etat, e.jetons.etat, e.jetons.n], ["enchere", "reserves", 30]);
    const solde = soldeJetons({ positions: [e], achats: [{ quantite: 50 }] });
    assert.deepStrictEqual([solde.reserves, solde.solde], [30, 20]);
  });

  it("à la fin, les 3 meilleures gagnent la place, les autres récupèrent tout", () => {
    const db = {
      chantierOffres: [{ ...OFFRE }],
      chantierPositionnements: [mise("a", "e1", 30, "2026-12-04T11:00:00Z"), mise("b", "e2", 40, "2026-12-04T12:00:00Z"), mise("c", "e3", 30, "2026-12-04T10:30:00Z"), mise("d", "e4", 26, "2026-12-04T13:00:00Z")],
      chantierOffreMessages: [],
      notifications: [],
      users: []
    };
    assert.deepStrictEqual(cloturerEncheres(db, "2026-12-05T10:00:00Z"), []);
    const fin = "2026-12-06T11:00:00.000Z";
    assert.deepStrictEqual(cloturerEncheres(db, fin), ["radar-9"]);
    assert.deepStrictEqual(cloturerEncheres(db, fin), []);
    const par = Object.fromEntries(db.chantierPositionnements.map((p) => [p.id, p]));
    assert.deepStrictEqual([par.a.enchereResultat, par.b.enchereResultat, par.c.enchereResultat, par.d.enchereResultat], ["gagnee", "gagnee", "gagnee", "perdue"]);
    assert.strictEqual(par.d.status, "Perdue");
    // Les gagnants : message et créneau partis au client.
    assert.strictEqual(db.chantierOffreMessages.filter((m) => m.kind === "rdv_proposal").length, 3);
    const e1 = positionsAvecEtat(db, "e1", "2026-12-07T10:00:00Z")[0];
    assert.deepStrictEqual([e1.etat, e1.jetons.etat], ["attente", "reserves"]);
    const e4 = positionsAvecEtat(db, "e4", "2026-12-07T10:00:00Z")[0];
    assert.deepStrictEqual([e4.etat, e4.jetons.etat], ["perdue", "rendus"]);
    assert.strictEqual(resultatEnchere(db.chantierPositionnements, "radar-9").gagnantes.length, 0);
  });
});
