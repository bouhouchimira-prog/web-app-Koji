const assert = require("assert");
const fs = require("fs");
const path = require("path");

// Lot G2 de la mise en conformité (audit du 1er déc. 2026, outils du
// particulier, lignes mineures) : règles pures seulement, rien ne part sur
// le réseau.

const { echeancesGaranties } = require("../../lib/cloture-chantier");
const { etatSignalementClient, signalementsDuClient } = require("../../lib/signalement-chantier");
const { devisSepareClient } = require("../../lib/urgences");
const { proposition } = require("../../lib/projets-client");

const racine = path.join(__dirname, "..", "..");
const lire = (f) => fs.readFileSync(path.join(racine, f), "utf8");

describe("Lot G2 · outils du particulier", () => {
  it("n° 24 : les trois garanties datées depuis la réception (heure de Paris)", () => {
    assert.deepEqual(echeancesGaranties("2026-12-04T15:20:00.000Z"), {
      parfaitJusqua: "2027-12-04",
      fonctionnementJusqua: "2028-12-04",
      decennaleJusqua: "2036-12-04"
    });
    // Réception tard le soir en UTC : déjà le lendemain à Paris.
    assert.equal(echeancesGaranties("2026-12-31T23:30:00.000Z").parfaitJusqua, "2028-01-01");
    assert.deepEqual(echeancesGaranties(""), { parfaitJusqua: "", fonctionnementJusqua: "", decennaleJusqua: "" });
  });

  it("n° 24 : site et app affichent bon fonctionnement et décennale datés", () => {
    assert.match(lire("components/ClientFinChantier.jsx"), /bon fonctionnement \$\{jusqua\(fin\.fonctionnementJusqua/);
    assert.match(lire("lib/projets-client-serveur.js"), /\.\.\.echeancesGaranties\(receptionLe\)/);
    assert.match(lire("mobile/lib/apps/client/client_fin_chantier.dart"), /fonctionnementJusqua/);
  });

  it("n° 25 : « Vos signalements » ne montre que ceux du client, sur ce chantier, du plus récent au plus ancien", () => {
    const reserves = [
      { id: "r1", projectId: "p1", numero: "R1", titre: "Joint fissuré", lieu: "Salle de bain", statut: "a_faire", source: "client", creeLe: "2026-11-20T09:00:00.000Z" },
      { id: "r2", projectId: "p1", numero: "R2", titre: "Réserve de l'entreprise", statut: "a_faire", creeLe: "2026-11-21T09:00:00.000Z" },
      { id: "r3", projectId: "p2", numero: "R1", titre: "Autre chantier", statut: "proposee", source: "client", creeLe: "2026-11-22T09:00:00.000Z" },
      { id: "r4", projectId: "p1", numero: "R3", titre: "Porte qui frotte", statut: "levee", leveeLe: "2026-11-25T14:00:00.000Z", source: "client", creeLe: "2026-11-23T09:00:00.000Z", attribueeNom: "Rui C.", note: "interne" }
    ];
    const liste = signalementsDuClient(reserves, "p1");
    assert.deepEqual(liste.map((s) => s.numero), ["R3", "R1"]);
    assert.deepEqual(liste[1], { id: "r1", numero: "R1", titre: "Joint fissuré", detail: "signalé le 20 nov. · Salle de bain", etat: "a_faire", libelle: "Pris en compte · à corriger" });
    assert.equal(liste[0].libelle, "Levé le 25 nov.");
    // Rien de l'organisation interne de l'entreprise.
    assert.equal(JSON.stringify(liste).includes("Rui"), false);
    assert.equal(JSON.stringify(liste).includes("interne"), false);
    assert.deepEqual(signalementsDuClient(reserves, ""), []);
  });

  it("n° 25 : libellés des états vus par le client", () => {
    assert.equal(etatSignalementClient({ statut: "proposee" }).libelle, "Reçu par l'entreprise");
    assert.equal(etatSignalementClient({ statut: "faite" }).libelle, "Corrigé · vérification par l'entreprise");
    assert.equal(etatSignalementClient({ statut: "levee" }).libelle, "Levé");
    assert.equal(etatSignalementClient({}).etat, "proposee");
  });

  it("n° 25 : la route GET des signalements vérifie le chantier du client", () => {
    const route = lire("app/api/client/reserves/route.js");
    assert.match(route, /export async function GET/);
    assert.match(route, /chantierDuClient\(request, db, quoteId\)/);
    assert.match(lire("app/client/chantier/[id]/page.jsx"), /<ClientSignalements quoteId=\{vue\.id\}/);
  });

  it("n° 40 : le suivi d'une urgence renvoie au devis séparé préparé sur place", () => {
    assert.equal(devisSepareClient(null), null);
    assert.equal(devisSepareClient({ devisSepareId: "" }), null);
    assert.deepEqual(devisSepareClient({ devisSepareId: "q 41" }), {
      titre: "Devis proposé en plus",
      texte: "travaux en plus de l'intervention · 14 jours pour changer d'avis",
      quoteId: "q 41",
      lien: "/client/chantier/q%2041?onglet=devis"
    });
    assert.match(lire("lib/urgences-serveur.js"), /devisSepare: devisSepareClient\(i\)/);
  });

  it("n° 11 : « 10 ans » seulement avec une décennale vérifiée", () => {
    const offre = { id: "radar-1" };
    const position = { entrepriseUserId: "e1", entrepriseSnapshot: { raisonSociale: "ABL" }, createdAt: "2026-11-11T07:00:00.000Z" };
    const maintenant = "2026-11-28T10:00:00.000Z";
    const sans = proposition(offre, position, { maintenant });
    assert.equal(sans.garanties, "1 et 2 ans · décennale non renseignée");
    const avec = proposition(offre, position, { business: { siret: "123 456 789 00012", decennaleInsurer: "AXA", decennaleUntil: "2027-06-30" }, maintenant });
    assert.equal(avec.garanties, "1, 2 et 10 ans");
  });

  it("n° 67 : « Prévenir le support » sous chaque « Réessayer » de l'espace client", () => {
    for (const f of ["app/client/page.jsx", "app/client/chantier/[id]/page.jsx", "app/client/notifications/page.jsx", "app/client/notifications/[id]/page.jsx", "app/client/paiements/page.jsx", "app/client/profil/page.jsx", "app/client/projet/[id]/page.jsx", "app/client/messages/page.jsx"]) {
      const src = lire(f);
      const reessayer = (src.match(/>Réessayer<\/button>/g) || []).length;
      const support = (src.match(/>Réessayer<\/button><PrevenirSupport \/>/g) || []).length;
      assert.ok(reessayer > 0, f);
      assert.equal(support, reessayer, f);
    }
    const composant = lire("components/PrevenirSupport.jsx");
    assert.match(composant, /\/api\/support\/report/);
    assert.match(composant, /accountType: "particulier"/);
  });
});
