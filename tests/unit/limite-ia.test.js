import assert from "node:assert/strict";
import { creerLimiteur, historiqueBorne, messageLimiteIA } from "../../lib/limite-ia.js";

// Limite d'appels à l'IA (assistant du Radar, chiffrage interne).
describe("Limite d'appels à l'IA", () => {
  it("autorise 30 appels par 10 minutes et par personne, puis bloque", () => {
    let t = 0;
    const l = creerLimiteur({ appels: 3, fenetreMs: 600_000, maintenant: () => t });
    assert.ok(l.autoriser("a").ok && l.autoriser("a").ok && l.autoriser("a").ok);
    const bloque = l.autoriser("a");
    assert.equal(bloque.ok, false);
    assert.equal(bloque.reessayerDansS, 600);
    assert.ok(l.autoriser("b").ok, "chaque personne a son compteur");
    t = 600_001;
    assert.ok(l.autoriser("a").ok, "la fenêtre glisse");
  });

  it("message lisible, en minutes", () => {
    assert.equal(messageLimiteIA(30), "Beaucoup de messages en peu de temps : réessayez dans 1 min.");
    assert.equal(messageLimiteIA(600), "Beaucoup de messages en peu de temps : réessayez dans 10 min.");
  });

  it("borne l'historique : 60 derniers messages, 4 000 caractères chacun", () => {
    const turns = Array.from({ length: 70 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: "x".repeat(5000) }));
    const h = historiqueBorne(turns);
    assert.equal(h.length, 60);
    assert.equal(h[0], h[0]);
    assert.ok(h.every((t) => t.text.length === 4000));
    assert.deepEqual(historiqueBorne(null), []);
  });
});
