const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

describe("sécurité du parcours de signature", () => {
  it("lecture, signature et rétractation exigent la session HttpOnly et l'expiration", () => {
    const signature = read("app/api/signatures/[token]/route.js");
    const retractation = read("app/api/signatures/[token]/retractation/route.js");
    for (const source of [signature, retractation]) {
      assert.ok(source.includes("getVerifiedSignatureToken"));
      assert.ok(source.includes("signatureAccessExpired"));
    }
    assert.ok((signature.match(/authorizeSignatureRequest\(request, token\)/g) || []).length >= 3);
  });

  it("la réponse publique ne renvoie plus le devis complet ni le mot de passe du portail", () => {
    const source = read("app/api/signatures/[token]/route.js");
    assert.ok(source.includes("publicQuoteView"));
    assert.ok(source.includes("publicClientAccess"));
    assert.strictEqual(source.includes("quote: fixObjectText(mapQuote(updatedRow))"), false);
    const dto = source.slice(source.indexOf("function publicClientAccess"), source.indexOf("function authorizeSignatureRequest"));
    assert.strictEqual(dto.includes("access.password"), false);
  });

  it("les RPC interdisent d'écraser une signature, sans bloquer les apps déjà publiées", () => {
    const sql = read("supabase/migrations/0012_securiser_signature_rpc.sql");
    // Le code SQL seul, sans les commentaires qui expliquent la décision.
    const code = sql.split(/\r?\n/).filter((line) => !line.trim().startsWith("--")).join("\n");
    assert.strictEqual((code.match(/CREATE OR REPLACE FUNCTION submit_quote_signature/g) || []).length, 2);
    assert.strictEqual((code.match(/AND signed_at IS NULL/g) || []).length, 2);
    assert.ok(code.includes("REVOKE ALL ON FUNCTION submit_quote_signature"));
    // Les apps publiées envoient p_email = '' : la fonction ne doit pas
    // comparer l'e-mail, sinon leur signature serait refusée. p_email
    // n'apparaît donc que dans les deux listes de paramètres.
    assert.strictEqual(/client_email|metadata/.test(code), false);
    assert.strictEqual((code.match(/p_email/g) || []).length, 2);
  });

  // Lot B (audit n° 69) : l'ancien parcours « Identifiant chantier » de
  // l'app Koji (RPC login_with_access_code, signature sans information de
  // rétractation) est retiré ; reste « J'ai reçu un lien de signature ».
  it("l'app Koji n'a plus l'ancien parcours « Identifiant chantier »", () => {
    assert.strictEqual(fs.existsSync(path.join(ROOT, "mobile/lib/features/quote/chantier_client_screen.dart")), false);
    assert.strictEqual(fs.existsSync(path.join(ROOT, "mobile/lib/features/quote/repositories/chantier_client_repository.dart")), false);
    const auth = read("mobile/lib/features/auth/koji_auth_screen.dart");
    assert.strictEqual(auth.includes("ChantierClientScreen"), false);
    assert.ok(auth.includes("J'ai reçu un lien de signature"));
    assert.strictEqual(read("mobile/lib/features/auth/repository/auth_repository.dart").includes("login_with_access_code"), false);
  });
});
