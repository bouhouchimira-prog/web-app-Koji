const assert = require("assert");
const { planRemiseAZero, notificationDuRadar } = require("../../lib/lancement-remise-a-zero");

// Remise à zéro du jour du lancement : le Radar repart de 0, le reste du
// compte ne bouge pas.
describe("Lancement : remise à zéro du Radar", () => {
  const db = () => ({
    _version: 12,
    chantierOffres: [{ id: "o1", photos: ["a.jpg", "b.jpg"] }],
    chantierOffreMessages: [{ id: "m1", offerId: "o1" }],
    chantierPositionnements: [{ id: "p1", offerId: "o1", enchere: true }],
    jetonsAchats: [{ id: "j1", userId: "u1", quantite: 1, montantTtc: 7, le: "2026-12-05T10:00:00Z" }, { id: "j2", userId: "u1", quantite: 10, montantTtc: 0, offert: "activation" }],
    pionniers: [{ userId: "u1", statut: "actif" }],
    radarConversations: [{ id: "c1" }],
    notifications: [
      { id: "n1", type: "radar.jetons" },
      { id: "n2", type: "quote", offerId: "o1" },
      { id: "n3", type: "quote" }
    ],
    quotes: [{ id: "q1" }],
    invoices: [{ id: "f1" }],
    avenants: [{ id: "a1" }],
    companySites: [{ id: "s1" }],
    radarChatIncidents: [{ id: "i1" }]
  });

  it("vide le Radar, les jetons, les pionniers et leurs notifications", () => {
    const { nouveau } = planRemiseAZero(db());
    for (const cle of ["chantierOffres", "chantierOffreMessages", "chantierPositionnements", "jetonsAchats", "pionniers", "radarConversations"]) {
      assert.deepStrictEqual(nouveau[cle], [], cle);
    }
    assert.deepStrictEqual(nouveau.notifications.map((n) => n.id), ["n3"]);
  });

  it("garde devis, factures, avenants, KojiPages et journaux", () => {
    const avant = db();
    const { nouveau } = planRemiseAZero(avant);
    for (const cle of ["quotes", "invoices", "avenants", "companySites", "radarChatIncidents"]) {
      assert.deepStrictEqual(nouveau[cle], avant[cle], cle);
    }
    assert.strictEqual(nouveau._version, 12);
  });

  it("ne modifie pas la base reçue et ne crée pas de collection absente", () => {
    const avant = db();
    const { nouveau } = planRemiseAZero(avant);
    assert.strictEqual(avant.chantierOffres.length, 1);
    assert.ok(!("radarMasques" in nouveau));
  });

  it("signale l'argent réel, les pionniers actifs et les photos", () => {
    const { effaces, alerte } = planRemiseAZero(db());
    assert.strictEqual(alerte.jetonsPayes.length, 1);
    assert.strictEqual(alerte.jetonsPayes[0].montantTtc, 7);
    assert.strictEqual(alerte.pionniersActifs, 1);
    assert.strictEqual(alerte.photosChantiers, 2);
    assert.strictEqual(effaces.find((e) => e.cle === "notifications").n, 2);
  });

  it("reconnaît les notifications du Radar", () => {
    assert.ok(notificationDuRadar({ type: "radar" }));
    assert.ok(notificationDuRadar({ type: "client", offerId: "o9" }));
    assert.ok(!notificationDuRadar({ type: "quote" }));
  });
});
