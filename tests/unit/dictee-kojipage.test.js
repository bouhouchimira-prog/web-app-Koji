import assert from "node:assert/strict";
import { ajouterDictee, reconnaissanceVocale } from "../../components/useDictee.js";

// Audit messagerie n° 47 (contrôle du 5 déc.) : dictée dans l'assistant de
// la KojiPage, mêmes règles que l'assistant du Radar.
describe("Dictée de l'assistant KojiPage", () => {
  it("ajoute le texte dicté à la suite, sans écraser ce qui est écrit", () => {
    assert.equal(ajouterDictee("", "carrelage à refaire"), "carrelage à refaire");
    assert.equal(ajouterDictee("Je garde la baignoire. ", "carrelage à refaire"), "Je garde la baignoire. carrelage à refaire");
    assert.equal(ajouterDictee("rien", "  "), "rien");
  });

  it("sans navigateur (serveur), pas de dictée proposée", () => {
    assert.equal(reconnaissanceVocale(), null);
  });
});
