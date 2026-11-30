import assert from "node:assert/strict";
import { adresseExacteDonnee, adresseExacteManquante, budgetDonne, lieuDePublication, MESSAGE_LIEU } from "../../lib/adresse-demande.js";

// Maquette PRO-13.5 : ville et code postal à la publication, adresse exacte
// à la confirmation d'une visite, budget facultatif.
describe("Adresse et budget d'une demande", () => {
  it("publie avec la ville et le code postal seuls", () => {
    assert.deepEqual(lieuDePublication({ city: "Lyon", postalCode: "69003" }), { address: "", city: "Lyon", postalCode: "69003" });
  });

  it("accepte encore l'adresse complète des anciennes versions de l'app", () => {
    const lieu = lieuDePublication({ address: "12 rue des Lilas 69003 Lyon" });
    assert.equal(lieu.address, "12 rue des Lilas 69003 Lyon");
    assert.equal(lieu.erreur, undefined);
  });

  it("refuse une demande sans ville ni adresse, ou avec un code postal faux", () => {
    assert.equal(lieuDePublication({}).erreur, MESSAGE_LIEU);
    assert.equal(lieuDePublication({ city: "Lyon", postalCode: "690" }).erreur, MESSAGE_LIEU);
  });

  it("sait quand l'adresse exacte manque", () => {
    assert.equal(adresseExacteManquante({ city: "Lyon", postalCode: "69003", address: "" }), true);
    assert.equal(adresseExacteManquante({ city: "Lyon", postalCode: "69003", address: "69003 Lyon" }), true);
    assert.equal(adresseExacteManquante({ city: "Lyon", postalCode: "69003", address: "12 rue des Lilas" }), false);
  });

  it("n'accepte qu'une adresse exacte assez longue", () => {
    assert.equal(adresseExacteDonnee("  12 rue des  Lilas "), "12 rue des Lilas");
    assert.equal(adresseExacteDonnee("12"), "");
    assert.equal(adresseExacteDonnee(undefined), "");
  });

  it("garde le budget tel que donné, ou rien", () => {
    assert.equal(budgetDonne("7 000 €"), "7 000 €");
    assert.equal(budgetDonne("Je préfère ne pas le dire"), "");
    assert.equal(budgetDonne(""), "");
  });
});
