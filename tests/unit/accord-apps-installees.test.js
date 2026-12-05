const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  appSansChampAccord,
  consentementDonne,
  enregistrerConsentement,
  noterAccordNonTransmis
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
    assert.match(app, /body: jsonEncode\(\{'consentement': consentement\}\)/);
  });
});
