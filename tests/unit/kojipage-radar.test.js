const assert = require("assert");
const { radarSansReponse, demandesAProposerRadar, notifDemandeSansReponse } = require("../../lib/kojipage");
const { passerDemandesSansReponse } = require("../../lib/kojipage-radar-serveur");

// Demande KojiPage sans réponse (note v3, décision du 3 déc.) : au bout de
// 48 h, Koji propose au client le Radar ; c'est lui qui publie.
const LEAD = { id: "lead-1", userId: "pro-1", siteId: "s1", clientUserId: "cli-1", createdAt: "2026-12-01T10:00:00.000Z", message: "Refaire la salle de bain" };

describe("demande KojiPage sans réponse : Radar proposé au client après 48 h", () => {
  it("compte les heures restantes, puis propose", () => {
    const avant = radarSansReponse(LEAD, "2026-12-02T10:00:00.000Z");
    assert.strictEqual(avant.heuresRestantes, 24);
    assert.match(avant.texte, /pourra partir sur le Radar dans 24 h/);
    assert.strictEqual(radarSansReponse(LEAD, "2026-12-03T11:00:00.000Z").heuresRestantes, 0);
  });

  it("ne dit rien quand l'entreprise a répondu, préparé un devis, ou sans espace Koji", () => {
    const t = "2026-12-04T10:00:00.000Z";
    assert.strictEqual(radarSansReponse({ ...LEAD, reponduLe: "2026-12-01T12:00:00Z" }, t), null);
    assert.strictEqual(radarSansReponse({ ...LEAD, declineeLe: "2026-12-01T12:00:00Z" }, t), null);
    assert.strictEqual(radarSansReponse({ ...LEAD, quoteId: "q1" }, t), null);
    assert.strictEqual(radarSansReponse({ ...LEAD, clientUserId: "" }, t), null);
    assert.strictEqual(radarSansReponse({ ...LEAD, radarPublieLe: t }, t), null);
  });

  it("prévient le client une seule fois, avec un lien vers la publication préremplie", () => {
    const db = {
      companySiteLeads: [LEAD, { ...LEAD, id: "lead-2", createdAt: "2026-12-03T09:00:00.000Z" }],
      companySites: [{ id: "s1", title: "Plomberie Martin" }],
      users: [{ id: "cli-1", accountType: "particulier" }],
      notifications: []
    };
    const t = "2026-12-04T07:00:00.000Z";
    assert.deepStrictEqual(demandesAProposerRadar(db.companySiteLeads, t).map((d) => d.id), ["lead-1"]);
    assert.deepStrictEqual(passerDemandesSansReponse(db, { maintenant: t }), ["lead-1"]);
    const n = db.notifications[0];
    assert.deepStrictEqual([n.userId, n.type, n.actionUrl], ["cli-1", "kojipage.sans_reponse", "/client/radar/new?depuis=lead-1"]);
    assert.match(n.title, /Plomberie Martin n'a pas encore répondu/);
    assert.deepStrictEqual(passerDemandesSansReponse(db, { maintenant: t }), []);
    assert.strictEqual(db.notifications.length, 1);
    assert.match(notifDemandeSansReponse(LEAD).texte, /rien ne part sans vous/);
  });
});
