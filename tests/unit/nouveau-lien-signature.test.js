import assert from "node:assert/strict";
import { devisPourNouveauLien, devisRenvoyable, emailNormalise, finNouvelAcces, DEVIS_PAR_DEMANDE } from "../../lib/nouveau-lien-signature.js";

// « Recevoir un nouveau lien » (maquette CLI-07) : à qui un nouveau lien
// peut partir, sans jamais dire si l'adresse existe.
const MAINTENANT = "2026-11-30T15:00:00.000Z";
const devis = (champs = {}) => ({
  id: "q1",
  status: "Envoye",
  signatureStatus: "En attente",
  clientEmail: "Marie@Exemple.fr",
  signatureToken: "sig-1",
  sentAt: "2026-11-20T10:00:00.000Z",
  validityDays: 30,
  ...champs
});

describe("Nouveau lien de signature", () => {
  it("normalise l'adresse et refuse ce qui n'en est pas une", () => {
    assert.equal(emailNormalise("  Marie@Exemple.FR "), "marie@exemple.fr");
    assert.equal(emailNormalise("marie"), "");
    assert.equal(emailNormalise("a b@c.fr"), "");
    assert.equal(emailNormalise(""), "");
  });

  it("renvoie un devis à signer, à l'adresse inscrite sur le devis seulement", () => {
    assert.equal(devisRenvoyable(devis(), "marie@exemple.fr", MAINTENANT), true);
    assert.equal(devisRenvoyable(devis(), "autre@exemple.fr", MAINTENANT), false);
    assert.equal(devisRenvoyable(devis({ clientEmail: "" }), "marie@exemple.fr", MAINTENANT), false);
  });

  it("ne renvoie rien pour un devis signé, annulé, refusé ou sans lien", () => {
    for (const champs of [
      { status: "Signe", signatureStatus: "Signe" },
      { signedAt: "2026-11-21T10:00:00.000Z" },
      { status: "Annule" },
      { status: "Refuse" },
      { status: "Brouillon en cours" },
      { signatureToken: "" },
      { archived: true }
    ]) {
      assert.equal(devisRenvoyable(devis(champs), "marie@exemple.fr", MAINTENANT), false, JSON.stringify(champs));
    }
  });

  it("renvoie un devis envoyé depuis l'app avant le lot A1 (sans jeton), qui reçoit alors son accès", () => {
    assert.equal(devisRenvoyable(devis({ signatureToken: "", ancienEnvoiApp: true }), "marie@exemple.fr", MAINTENANT), true);
    assert.equal(devisRenvoyable(devis({ signatureToken: "", ancienEnvoiApp: true, status: "Signe", signatureStatus: "Signe" }), "marie@exemple.fr", MAINTENANT), false);
  });

  it("ne renvoie rien après la fin de validité du devis", () => {
    const ancien = devis({ sentAt: "2026-10-01T10:00:00.000Z", validityDays: 30 });
    assert.equal(devisRenvoyable(ancien, "marie@exemple.fr", MAINTENANT), false);
    assert.equal(devisRenvoyable(ancien, "marie@exemple.fr", "2026-10-30T10:00:00.000Z"), true);
  });

  it("attend 10 minutes entre deux envois pour le même devis", () => {
    const recent = devis({ nouveauLienEnvoyeLe: "2026-11-30T14:55:00.000Z" });
    assert.equal(devisRenvoyable(recent, "marie@exemple.fr", MAINTENANT), false);
    assert.equal(devisRenvoyable(recent, "marie@exemple.fr", "2026-11-30T15:06:00.000Z"), true);
  });

  it("garde les plus récents, trois au plus", () => {
    const liste = [1, 2, 3, 4, 5].map((n) => devis({ id: `q${n}`, sentAt: `2026-11-2${n}T10:00:00.000Z` }));
    const choisis = devisPourNouveauLien(liste, "marie@exemple.fr", MAINTENANT);
    assert.equal(choisis.length, DEVIS_PAR_DEMANDE);
    assert.deepEqual(choisis.map((q) => q.id), ["q5", "q4", "q3"]);
  });

  // Lot B (audit n° 45) : l'accès dure la validité du devis, ni plus ni
  // moins (un devis valable 90 jours se signe 90 jours).
  it("donne un accès jusqu'à la fin de validité du devis", () => {
    assert.equal(finNouvelAcces(devis(), MAINTENANT), "2026-12-20T23:59:59.000Z");
    assert.equal(finNouvelAcces(devis({ validityDays: 90 }), MAINTENANT), "2027-02-18T23:59:59.000Z");
  });

  // Lot B (audit n° 39) : signé, le délai de rétractation court encore.
  it("renvoie un lien à un devis signé pendant le délai de rétractation, jusqu'à sa fin", () => {
    const signe = devis({ status: "Signe", signatureStatus: "Signe", signedAt: "2026-11-25T10:00:00.000Z", retractationJusquau: "2026-12-09" });
    assert.equal(devisRenvoyable(signe, "marie@exemple.fr", MAINTENANT), true);
    assert.equal(finNouvelAcces(signe, MAINTENANT), "2026-12-09T23:59:59.000Z");
    assert.equal(devisRenvoyable({ ...signe, retractationJusquau: "2026-11-29" }, "marie@exemple.fr", MAINTENANT), false);
    assert.equal(devisRenvoyable({ ...signe, retracteLe: "2026-11-28T10:00:00.000Z", status: "Annule" }, "marie@exemple.fr", MAINTENANT), false);
  });
});
