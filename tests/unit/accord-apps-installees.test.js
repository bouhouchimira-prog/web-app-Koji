const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  INFORMATION_RGPD,
  LIEN_CONDITIONS,
  LIEN_CONFIDENTIALITE,
  VERSION_CONDITIONS,
  accordManquant,
  appSansChampAccord,
  conditionsParticulier,
  consentementDonne,
  enregistrerConsentement,
  noterAccordNonTransmis,
  versionAcceptee
} = require("../../lib/consentement-inscription");

// Panne du 5 déc. 2026 : depuis le lot E (2 déc.), le site refusait (409)
// de créer l'espace d'un compte de l'app sans l'accord aux conditions. Les
// apps installées (iPhone build 80, Android 93) n'envoient pas l'accord et
// ne lisent pas ce refus : tout nouveau compte retombait sur « Retrouver mon
// projet », dont le code ne partait jamais (aucun espace pour l'adresse).
describe("Accord aux conditions et apps déjà installées", () => {
  it("le corps « {} » des apps d'avant le lot E est reconnu", () => {
    assert.equal(appSansChampAccord({}), true);
    assert.equal(appSansChampAccord(null), true);
    assert.equal(appSansChampAccord(undefined), true);
    assert.equal(appSansChampAccord("{}"), true);
  });

  it("une app qui envoie le champ, vrai ou faux, suit la règle du lot E", () => {
    assert.equal(appSansChampAccord({ consentement: true }), false);
    assert.equal(appSansChampAccord({ consentement: false }), false);
    assert.equal(appSansChampAccord({ consentement: null }), false);
    // Le refus 409 ne vaut que pour elle.
    const refuse = (body) => !consentementDonne(body) && !appSansChampAccord(body);
    assert.equal(refuse({ consentement: false }), true);
    assert.equal(refuse({ consentement: true }), false);
    assert.equal(refuse({}), false);
  });

  it("sans accord transmis, aucun accord n'est inscrit sur le compte", () => {
    const u = noterAccordNonTransmis({ id: "client-1" }, { moyen: "app-email", maintenant: "2026-12-05T12:00:00Z" });
    assert.deepEqual(u.consentementNonTransmis, { le: "2026-12-05T12:00:00Z", moyen: "app-email" });
    assert.equal(u.consentementInscription, undefined);
    assert.equal(u.consentementInscriptionLe, undefined);
    const v = enregistrerConsentement({ id: "client-2" }, { moyen: "app-email", maintenant: "2026-12-05T12:00:00Z" });
    assert.equal(v.consentementNonTransmis, undefined);
    assert.equal(v.consentementInscriptionLe, "2026-12-05T12:00:00Z");
  });

  it("la route applique les deux cas et l'app envoie toujours le champ", () => {
    const racine = path.join(__dirname, "..", "..");
    const route = fs.readFileSync(path.join(racine, "app/api/auth/particulier-depuis-app/route.js"), "utf8");
    assert.match(route, /if \(!accord && !appSansChampAccord\(body\)\)/);
    assert.match(route, /if \(accord\) enregistrerConsentement\(/);
    assert.match(route, /else noterAccordNonTransmis\(/);
    const app = fs.readFileSync(path.join(racine, "mobile/lib/app/koji_web_api_client.dart"), "utf8");
    assert.match(app, /jsonEncode\(\{\s*'consentement': consentement,/);
  });
});

// Décision du 5 déc. 2026 : « le site et l'app ont un accord aux conditions,
// et l'application applique les conditions du site ».
describe("Accord aux conditions : une seule source, le site", () => {
  const racine = path.join(__dirname, "..", "..");
  const lire = (chemin) => fs.readFileSync(path.join(racine, chemin), "utf8");

  it("le site sert ses conditions telles qu'il les montre", () => {
    const c = conditionsParticulier();
    assert.equal(c.version, VERSION_CONDITIONS);
    assert.equal(c.lienConditions, LIEN_CONDITIONS);
    assert.equal(c.lienConfidentialite, LIEN_CONFIDENTIALITE);
    assert.equal(c.information, INFORMATION_RGPD);
    assert.ok(c.libelle.includes("conditions d'utilisation") && c.libelle.includes("politique de confidentialité"));
    assert.match(lire("app/api/conditions-particulier/route.js"), /return ok\(conditionsParticulier\(\)\)/);
  });

  it("la copie intégrée à l'app est celle du site (texte, liens, version)", () => {
    const dart = lire("mobile/lib/features/auth/conditions_site.dart");
    // Chaînes Dart mises bout à bout : une par ligne, entre apostrophes ou guillemets.
    const bloc = dart.split("const informationRgpd =")[1].split("class ConditionsSite")[0];
    const texte = bloc.split(String.fromCharCode(10)).map((l) => l.trim().replace(/;$/, ""))
      .filter((l) => l.length > 1 && (l[0] === "'" || l[0] === '"') && l[l.length - 1] === l[0])
      .map((l) => l.slice(1, -1)).join("");
    assert.equal(texte, INFORMATION_RGPD, "information RGPD différente du site");
    assert.ok(dart.includes(`version: '${VERSION_CONDITIONS}'`), "version intégrée différente du site");
    assert.ok(dart.includes(`lienConditions: '${LIEN_CONDITIONS}'`));
    assert.ok(dart.includes(`lienConfidentialite: '${LIEN_CONFIDENTIALITE}'`));
  });

  it("l'app n'écrit plus les liens en dur dans ses écrans d'accord", () => {
    for (const f of [
      "mobile/lib/features/auth/regles_connexion.dart",
      "mobile/lib/features/auth/koji_auth_screen.dart",
      "mobile/lib/features/marketplace/inscription_publication.dart",
      "mobile/lib/features/marketplace/marketplace_new_screen.dart"
    ]) {
      const source = lire(f);
      assert.ok(!source.includes("/legal/conditions-particuliers"), `${f} : lien des conditions en dur`);
      assert.ok(/ConditionsSite\s*\.courantes/.test(source), `${f} : conditions du site non utilisées`);
    }
  });

  it("un compte sans accord enregistré doit encore accepter", () => {
    assert.equal(accordManquant({ id: "a" }), true);
    assert.equal(accordManquant({ id: "a", consentementNonTransmis: { le: "2026-12-05T11:05:00Z", moyen: "app-email" } }), true);
    assert.equal(accordManquant(enregistrerConsentement({ id: "a" })), false);
    assert.equal(accordManquant(null), false);
  });

  it("l'accord donné efface la trace « non transmis » et garde la version montrée", () => {
    const u = noterAccordNonTransmis({ id: "a" }, { moyen: "app-email", maintenant: "2026-12-05T11:05:00Z" });
    enregistrerConsentement(u, { moyen: "app-ouverture", maintenant: "2026-12-06T09:00:00Z", version: versionAcceptee({ version: "2026-12-02" }) });
    assert.equal(u.consentementNonTransmis, undefined);
    assert.deepEqual(u.consentementInscription, { le: "2026-12-06T09:00:00Z", version: "2026-12-02", moyen: "app-ouverture" });
  });

  it("la version déclarée n'est gardée que si c'est une date", () => {
    assert.equal(versionAcceptee({ version: "2026-11-01" }), "2026-11-01");
    for (const v of [undefined, "", "v2", "<script>", 20261202, null]) assert.equal(versionAcceptee({ version: v }), VERSION_CONDITIONS);
    assert.equal(versionAcceptee(null), VERSION_CONDITIONS);
  });

  it("la route de l'accord exige la session et la case, et ne réécrit pas un accord déjà donné", () => {
    const route = lire("app/api/client/consentement/route.js");
    assert.match(route, /getVerifiedPortalUserId\(request\)/);
    assert.match(route, /if \(!consentementDonne\(body\)\) return badRequest/);
    assert.match(route, /if \(accordManquant\(user\)\) \{/);
    assert.match(route, /requis: accordManquant\(user\)/);
  });

  it("le site demande l'accord sur toutes les pages de Koji Client", () => {
    assert.match(lire("app/client/layout.jsx"), /<AccordConditions \/>/);
    const c = lire("components/AccordConditions.jsx");
    assert.match(c, /fetch\("\/api\/client\/consentement"/);
    assert.match(c, /disabled=\{!coche \|\| envoi\}/);
    assert.ok(!/useState\(true\)/.test(c), "case pré-cochée");
  });

  it("l'app demande l'accord à la connexion, après le code et au démarrage", () => {
    for (const f of [
      "mobile/lib/features/auth/koji_auth_screen.dart",
      "mobile/lib/features/splash/splash_screen.dart",
      "mobile/lib/apps/client/screens/client_retrouver_screen.dart",
      "mobile/lib/features/marketplace/marketplace_login_screen.dart"
    ]) assert.match(lire(f), /exigerAccord\(context, /, f);
  });
});
