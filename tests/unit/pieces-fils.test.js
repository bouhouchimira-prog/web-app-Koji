import assert from "node:assert/strict";
import { cheminPieceDevis, cheminPieceKojiPage, piecesDevis, lirePiece, texteDePiece } from "../../lib/pieces-radar.js";
import { ecrireKojiPage, filKojiPage, messageDevis, messagesKojiPage } from "../../lib/fils-client.js";

// Audit messagerie n° 20 (contrôle du 5 déc.) : pièces jointes dans les fils
// « devis » et « KojiPage », mêmes règles et même stockage privé que le
// Radar. Règles pures seulement : aucun stockage, aucune base réelle.

const PDF = `data:application/pdf;base64,${Buffer.from("%PDF-1.4 test").toString("base64")}`;

describe("Pièces jointes des fils devis et KojiPage", () => {
  it("range les pièces sous le devis et le message, ou sous la demande KojiPage", () => {
    assert.equal(cheminPieceDevis("q-1", "m-2", "abc", "pdf"), "quotes/q-1/m-2/abc.pdf");
    assert.equal(cheminPieceKojiPage("lead_9", "x", "jpg"), "kojipage-pieces/lead_9/x.jpg");
    // Un identifiant forgé ne sort pas du dossier.
    assert.equal(cheminPieceDevis("../../autre", "m", "i", "pdf"), "quotes/autre/m/i.pdf");
    assert.equal(cheminPieceKojiPage("a/../b", "i", "png"), "kojipage-pieces/ab/i.png");
  });

  it("refuse un type ou un poids hors règle avant tout enregistrement", () => {
    assert.ok(lirePiece({ nom: "x.exe", dataUrl: "data:application/x-msdownload;base64,AAAA" }).erreur);
    const gros = `data:application/pdf;base64,${Buffer.alloc(4 * 1024 * 1024 + 1).toString("base64")}`;
    assert.match(lirePiece({ nom: "gros.pdf", dataUrl: gros }).erreur, /trop lourde/);
    const ok = lirePiece({ nom: "attestation.pdf", dataUrl: PDF });
    assert.equal(ok.type, "application/pdf");
    assert.equal(texteDePiece(ok.nom), "Pièce jointe : attestation.pdf");
  });

  it("montre nom, type et lien signé d'une pièce de devis, des deux côtés", () => {
    const lignes = [{ original_name: "plan.pdf", mime_type: "application/pdf", signedUrl: "https://s/plan" }, {}];
    assert.deepEqual(piecesDevis(lignes), [
      { nom: "plan.pdf", type: "application/pdf", url: "https://s/plan" },
      { nom: "pièce jointe", type: "", url: "" }
    ]);
    const m = messageDevis({ id: "1", text: "Voici le plan", author_email: "a@b.fr", quote_message_attachments: lignes.slice(0, 1) }, "a@b.fr");
    assert.deepEqual(m.pieces, [{ nom: "plan.pdf", type: "application/pdf", url: "https://s/plan" }]);
  });

  it("garde la pièce d'un message KojiPage et la montre avec son lien signé, jamais son chemin", () => {
    const lead = { id: "L1", userId: "pro", clientUserId: "cli", message: "Bonjour", createdAt: "2026-12-01T08:00:00Z", messages: [] };
    const entree = ecrireKojiPage(lead, "Photo du compteur", { maintenant: "2026-12-02T08:00:00Z", pieces: [{ nom: "compteur.jpg", type: "image/jpeg", path: "kojipage-pieces/L1/a.jpg" }] });
    assert.equal(entree.pieces.length, 1);
    const liens = new Map([["kojipage-pieces/L1/a.jpg", "https://s/signe"]]);
    const dernier = messagesKojiPage(lead, { liens }).at(-1);
    assert.deepEqual(dernier.pieces, [{ nom: "compteur.jpg", type: "image/jpeg", url: "https://s/signe" }]);
    assert.ok(!JSON.stringify(filKojiPage(lead, { liens })).includes("kojipage-pieces/"));
    // Sans pièce, le message n'a pas de champ « pieces ».
    ecrireKojiPage(lead, "Merci", { maintenant: "2026-12-02T09:00:00Z" });
    assert.equal(messagesKojiPage(lead).at(-1).pieces, undefined);
  });
});
