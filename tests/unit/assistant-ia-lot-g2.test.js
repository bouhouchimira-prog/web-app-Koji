import assert from "node:assert/strict";
import { etapeAssistant, texteQuestionsRestantes, TOTAL_ETAPES } from "../../lib/radar-etapes.js";
import { resumeProjet } from "../../lib/radar-chat-engine.js";
import { buildRadarSystemPrompt } from "../../lib/radar-chat-prompt.js";
import { toursAReprendre } from "../../lib/ai-chat-logs.js";
import { expertiseRemplacable, MESSAGE_ANALYSE_INDISPONIBLE } from "../../lib/radar-expertise.js";
import { projetBrouillon } from "../../lib/projets-client.js";

// Lot G2 (2 déc. 2026) : finitions de l'assistant IA du particulier
// (audit 4, lignes mineures). Fonctions pures, aucun appel à l'IA ni à la base.

describe("lot G2 · « Étape N sur 6 » (F3) et questions restantes (E2, audit 2 n° 2)", () => {
  it("rien de connu : étape 1, vos travaux, 5 groupes restants", () => {
    assert.deepEqual(etapeAssistant({}), { numero: 1, total: TOTAL_ETAPES, libelle: "vos travaux", restantes: 5 });
  });

  it("avance avec les groupes couverts, le budget refusé compte comme répondu", () => {
    const e = etapeAssistant({ metier: "Peinture", cotes: "12 m²", budget: "Je préfère ne pas le dire" });
    assert.equal(e.numero, 4);
    assert.equal(e.libelle, "l'accès au chantier");
    assert.equal(e.restantes, 2);
  });

  it("infos pratiques : le logement occupé, ou trois réponses", () => {
    assert.equal(etapeAssistant({ intro: "x", etage: "2e", ascenseur: "oui", acces: "digicode" }).restantes, 3);
    assert.equal(etapeAssistant({ intro: "x", logementOccupe: "vide" }).restantes, 3);
  });

  it("jamais plus de 5 pendant le chat ; le récapitulatif est la 6e", () => {
    const tout = { intro: "x", cotes: "5 m²", budget: "5 000 €", logementOccupe: "occupé", adresse: "69003 Lyon" };
    assert.equal(etapeAssistant(tout).numero, 5);
    assert.equal(etapeAssistant(tout, "termine").numero, 6);
    assert.equal(etapeAssistant(tout, "termine").libelle, "récapitulatif");
  });

  it("le panneau du projet porte l'étape", () => {
    assert.equal(resumeProjet({ metier: "Plomberie" }).etape.numero, 2);
    assert.equal(resumeProjet({}, "termine").etape.numero, 6);
  });

  it("carte du brouillon : « N questions restent à répondre », au moins une", () => {
    assert.equal(texteQuestionsRestantes({ intro: "x", cotes: "5 m²", budget: "1 000 €" }), "2 questions restent à répondre");
    assert.equal(texteQuestionsRestantes({ intro: "x", cotes: "5 m²", budget: "1 000 €", logementOccupe: "vide", adresse: "Lyon" }), "1 question reste à répondre");
    const p = projetBrouillon({ id: "d1", status: "en_cours", data: { metier: "Peinture" }, created_at: "2026-12-01T10:00:00Z" });
    assert.equal(p.detail, "brouillon · 4 questions restent à répondre");
  });
});

describe("lot G2 · prompt de l'assistant (B3, B7)", () => {
  const texte = (data) => buildRadarSystemPrompt({ draft: { data } })[1].text;

  it("budget refusé : enregistré pour ne jamais être redemandé", () => {
    assert.match(texte({}), /enregistre quand même budget = « Je préfère ne pas le dire »/);
  });

  it("« compléments » figure dans la liste des champs", () => {
    assert.match(texte({}), /Éléments ajoutés par le client/);
  });

  it("relance « il ne manque plus que la ville » : sur les groupes pertinents, pas sur tous les champs", () => {
    const avant = { metier: "Peinture", cotes: "12 m²", budget: "Je préfère ne pas le dire" };
    assert.doesNotMatch(texte(avant), /Il ne manque plus que la ville/);
    // Disposition, style, nettoyage… restent vides : la relance part quand même.
    assert.match(texte({ ...avant, logementOccupe: "vide" }), /Il ne manque plus que la ville/);
  });
});

describe("lot G2 · reprise d'un brouillon avec sa conversation (E2)", () => {
  it("garde les tours lisibles, sans les ouvertures synthétiques, 40 au plus", () => {
    const tours = toursAReprendre([
      { role: "user", text: "Bonjour" },
      { role: "assistant", text: "Bonjour Claire, quels travaux ?" },
      { role: "user", text: "Bonjour, je reprends ma demande là où je l'avais laissée." },
      { role: "user", text: " Refaire la cuisine " },
      { role: "system", text: "consigne" },
      { role: "assistant", text: "" },
      null
    ]);
    assert.deepEqual(tours, [
      { role: "assistant", text: "Bonjour Claire, quels travaux ?" },
      { role: "user", text: "Refaire la cuisine" }
    ]);
    const longs = Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `t${i}` }));
    assert.equal(toursAReprendre(longs).length, 40);
    assert.deepEqual(toursAReprendre("rien"), []);
  });
});

describe("lot G2 · « Relancer l'analyse » ne laisse plus d'analyse orpheline (D5) ; messages (B13)", () => {
  const quote = { internalOnly: true, userId: "admin", clientPortalUserId: "p1" };
  const ctx = { adminUserId: "admin", portalUserId: "p1" };

  it("supprime seulement l'analyse interne de ce particulier, jamais publiée", () => {
    assert.equal(expertiseRemplacable(quote, ctx), true);
    assert.equal(expertiseRemplacable({ ...quote, clientPortalUserId: "p2" }, ctx), false);
    assert.equal(expertiseRemplacable({ ...quote, internalOnly: false }, ctx), false);
    assert.equal(expertiseRemplacable({ ...quote, userId: "entreprise-1" }, ctx), false);
    assert.equal(expertiseRemplacable(quote, { ...ctx, extras: { chantierOffreId: "radar-1" } }), false);
    assert.equal(expertiseRemplacable(null, ctx), false);
    assert.equal(expertiseRemplacable(quote, { adminUserId: "admin" }), false);
  });

  it("message d'échec sans détail technique", () => {
    assert.doesNotMatch(MESSAGE_ANALYSE_INDISPONIBLE, /API|Claude|clé|crédit/i);
  });
});
