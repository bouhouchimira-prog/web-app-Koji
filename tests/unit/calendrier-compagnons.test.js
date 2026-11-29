import assert from "node:assert/strict";
import { compagnonsValides, enrichirEvenements, oublierEvenement, poserCompagnons } from "../../lib/calendrier-compagnons.js";

// T-54 : les compagnons d'un événement sont ceux de la page Équipe.
const db = () => ({
  workers: [
    { id: "w1", userId: "u1", name: "Rui Costa", profession: "Carreleur" },
    { id: "w2", userId: "u1", name: "Léa Martin", role: "Peintre" },
    { id: "w3", userId: "u1", name: "Ancien", active: false },
    { id: "w4", userId: "u1", name: "Sous-traitant", type: "Sous-traitant" },
    { id: "w9", userId: "u2", name: "Autre entreprise" }
  ]
});

describe("Compagnons des événements du calendrier", () => {
  it("ne garde que les compagnons actifs de l'entreprise, sans doublon", () => {
    assert.deepEqual(compagnonsValides(db(), "u1", ["w1", "w1", "w2", "w3", "w4", "w9", "x"], "w2"), { workerIds: ["w1", "w2"], chefId: "w2" });
    assert.deepEqual(compagnonsValides(db(), "u1", ["w1"], "w9"), { workerIds: ["w1"], chefId: "" }, "un chef hors de l'équipe choisie est ignoré");
    assert.deepEqual(compagnonsValides(db(), "u1", "pas une liste"), { workerIds: [], chefId: "" });
  });

  it("enregistre, relit et retire les compagnons d'un événement", () => {
    const d = db();
    poserCompagnons(d, "u1", "e1", ["w2", "w1"], "w1", "2026-11-30T10:00:00Z");
    assert.deepEqual(d.compagnonsEvenements.e1, { userId: "u1", workerIds: ["w2", "w1"], chefId: "w1", le: "2026-11-30T10:00:00Z" });
    const [e] = enrichirEvenements([{ id: "e1", title: "Pose" }, { id: "e2" }], d, "u1");
    assert.deepEqual(e.workerIds, ["w2", "w1"]);
    assert.deepEqual(e.workers, [
      { id: "w2", nom: "Léa Martin", metier: "Peintre", chef: false },
      { id: "w1", nom: "Rui Costa", metier: "Carreleur", chef: true }
    ]);
    poserCompagnons(d, "u1", "e1", []);
    assert.equal(d.compagnonsEvenements.e1, undefined, "une liste vide retire le lien");
    poserCompagnons(d, "u1", "e1", ["w1"]);
    oublierEvenement(d, "e1");
    assert.equal(d.compagnonsEvenements.e1, undefined);
  });

  it("ne montre jamais les compagnons à une autre entreprise", () => {
    const d = db();
    poserCompagnons(d, "u1", "e1", ["w1"]);
    const [e] = enrichirEvenements([{ id: "e1", workerIds: [], workers: [] }], d, "u2");
    assert.deepEqual(e.workers, []);
    assert.deepEqual(poserCompagnons(d, "u2", "e5", ["w1"]).workerIds, [], "u2 ne peut pas affecter un compagnon de u1");
  });

  it("un compagnon sorti de l'équipe n'apparaît plus", () => {
    const d = db();
    poserCompagnons(d, "u1", "e1", ["w1", "w2"]);
    d.workers.find((w) => w.id === "w2").active = false;
    // Encore dans la liste des workers de l'entreprise : affiché tant que le lien existe.
    assert.equal(enrichirEvenements([{ id: "e1" }], d, "u1")[0].workers.length, 2);
    d.workers = d.workers.filter((w) => w.id !== "w2");
    assert.deepEqual(enrichirEvenements([{ id: "e1" }], d, "u1")[0].workerIds, ["w1"]);
  });
});
