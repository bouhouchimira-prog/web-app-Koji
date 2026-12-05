const assert = require("assert");
const {
  formuleSouscrite, essaiPro, droits, moisParis, devisEnvoyesCeMois, facturesEmisesCeMois, avenantsEmisCeMois, documentsCeMois, chantierActif, blocageStart, refusStart
} = require("../../lib/droits");
const { buildWebUser } = require("../../lib/user-profile");

// Droits de la note v3 du 2 décembre (lot 2) : formules, essai de Pro de
// 30 jours, limites de Start.
const MAINTENANT = "2026-12-15T10:00:00.000Z";

describe("droits des formules (note v3, lot 2)", () => {
  it("reconnaît la formule souscrite", () => {
    assert.strictEqual(formuleSouscrite({ plan: "trial" }), "start");
    assert.strictEqual(formuleSouscrite({ plan: "" }), "start");
    assert.strictEqual(formuleSouscrite({ plan: "pro" }), "pro");
    assert.strictEqual(formuleSouscrite({ plan: "active" }), "pro");
    assert.strictEqual(formuleSouscrite({ plan: "business" }), "business");
    assert.strictEqual(formuleSouscrite({ plan: "standard" }), "standard");
    assert.strictEqual(formuleSouscrite({ plan: "trial", isAdmin: true }), "business");
  });

  it("donne Pro pendant 30 jours d'essai, puis Start avec ses limites", () => {
    const nouveau = { plan: "trial", trialStartedAt: "2026-12-01T09:00:00.000Z" };
    const e = essaiPro(nouveau, MAINTENANT);
    assert.strictEqual(e.actif, true);
    assert.strictEqual(e.joursRestants, 16);
    const d = droits(nouveau, MAINTENANT);
    assert.deepStrictEqual([d.formule, d.formuleSouscrite, d.limites, d.avenants, d.reseau], ["pro", "start", null, true, true]);

    const ancien = { plan: "trial", trialStartedAt: "2026-10-01T09:00:00.000Z" };
    const s = droits(ancien, MAINTENANT);
    assert.strictEqual(s.formule, "start");
    assert.strictEqual(s.essai.actif, false);
    assert.deepStrictEqual(s.limites, { documentsMois: 3 });
    assert.deepStrictEqual([s.avenants, s.gestion, s.reseau], [true, false, false]);
    const std = droits({ plan: "standard" }, MAINTENANT);
    assert.deepStrictEqual([std.formule, std.limites, std.gestion, std.reseau], ["standard", { documentsMois: 8 }, false, false]);

    // Sans première connexion : la date de création compte.
    assert.strictEqual(droits({ plan: "trial", createdAt: "2026-12-10T09:00:00.000Z" }, MAINTENANT).formule, "pro");
    assert.strictEqual(droits({ plan: "pro" }, MAINTENANT).essai, null);
  });

  it("compte les devis par mois de premier envoi, sans les réponses au Radar", () => {
    const devis = [
      { id: "a", premierEnvoiLe: "2026-12-03T10:00:00Z", sentAt: "2026-12-10T10:00:00Z" },
      { id: "b", sentAt: "2026-11-28T10:00:00Z" },
      { id: "c", premierEnvoiLe: "2026-11-20T10:00:00Z", sentAt: "2026-12-12T10:00:00Z" },
      { id: "d", sentAt: "2026-12-05T10:00:00Z", chantierOffreId: "radar-1" },
      { id: "e" }
    ];
    assert.strictEqual(devisEnvoyesCeMois(devis, MAINTENANT), 1);
    // Minuit à Paris : le 30 nov. à 23 h 30 UTC est déjà décembre.
    assert.strictEqual(moisParis("2026-11-30T23:30:00Z"), "2026-12");
  });

  it("compte les factures émises du mois, acomptes compris, sans les avoirs", () => {
    const factures = [
      { userId: "u1", emiseLe: "2026-12-02T10:00:00Z", type: "Facture d'acompte" },
      { userId: "u1", issuedAt: "2026-12-04T10:00:00Z" },
      { userId: "u1", kind: "avoir", emiseLe: "2026-12-05T10:00:00Z" },
      { userId: "u1", status: "Brouillon" },
      { userId: "u2", emiseLe: "2026-12-06T10:00:00Z" },
      { userId: "u1", emiseLe: "2026-11-06T10:00:00Z" }
    ];
    assert.strictEqual(facturesEmisesCeMois(factures, "u1", MAINTENANT), 2);
  });

  it("ne compte pas comme actifs les chantiers terminés, archivés ou support de devis", () => {
    assert.strictEqual(chantierActif({ status: "En cours" }), true);
    assert.strictEqual(chantierActif({ status: "En attente" }), true);
    assert.strictEqual(chantierActif({ status: "Termine" }), false);
    assert.strictEqual(chantierActif({ status: "Archive" }), false);
    assert.strictEqual(chantierActif({ status: "Devis genere" }), false);
    assert.strictEqual(chantierActif({ status: "En attente signature" }), false);
    assert.strictEqual(chantierActif({ status: "En cours", archived_at: "2026-12-01" }), false);
  });

  it("compte un seul compteur de documents, sans les chantiers trouvés sur Koji", () => {
    const devis = [
      { id: "q1", premierEnvoiLe: "2026-12-03T10:00:00Z" },
      { id: "q2", premierEnvoiLe: "2026-12-04T10:00:00Z", chantierOffreId: "radar-1" }
    ];
    const factures = [
      { userId: "u1", quoteId: "q1", emiseLe: "2026-12-05T10:00:00Z" },
      { userId: "u1", quoteId: "q2", emiseLe: "2026-12-06T10:00:00Z" }
    ];
    const avenants = [
      { userId: "u1", quoteId: "q1", emisLe: "2026-12-07T10:00:00Z" },
      { userId: "u1", quoteId: "q2", sentAt: "2026-12-08T10:00:00Z" },
      { userId: "u1", quoteId: "q1", status: "Brouillon" }
    ];
    assert.strictEqual(avenantsEmisCeMois(avenants, "u1", MAINTENANT), 3 - 1);
    // Devis q1 + sa facture + son avenant ; rien du chantier Koji (q2).
    assert.strictEqual(documentsCeMois({ devis, factures, avenants, userId: "u1", maintenant: MAINTENANT }), 3);
  });

  it("propose Pro d'abord, puis Standard à un compte Start à court de documents", () => {
    const b = blocageStart("document", "start");
    assert.strictEqual(b.pro.prix, 39);
    assert.deepStrictEqual(b.standard, { prix: 15, documents: 8 });
    assert.match(b.message, /Start permet 3 documents par mois/);
    assert.strictEqual(blocageStart("document", "standard").standard, null);
    assert.match(blocageStart("document", "standard").message, /Standard permet 8 documents/);
    assert.strictEqual(blocageStart("reseau").standard, null);
    const r = refusStart("document");
    assert.deepStrictEqual([r.code, r.upgradeRequired], ["limite_start", true]);
  });

  it("ouvre les outils de gestion pendant l'essai (buildWebUser)", () => {
    const essai = buildWebUser({ id: "u", email: "x@ex.fr", profile: { business_info: { _trialStartedAt: new Date().toISOString() } } });
    assert.deepStrictEqual([essai.plan, essai.formule, essai.premiumTools], ["trial", "pro", true]);
    const start = buildWebUser({ id: "u", email: "x@ex.fr", profile: { business_info: { _trialStartedAt: "2026-01-01T00:00:00Z" } } });
    assert.deepStrictEqual([start.formule, start.premiumTools], ["start", false]);
  });
});
