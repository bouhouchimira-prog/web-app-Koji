import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PREFIXE_DEMANDE_MODIFICATION,
  TEXTE_MAX_DEMANDE,
  confirmationDemande,
  estDemandeModification,
  refusDemandeModification,
  texteDemandeModification
} from "../../lib/demande-modification.js";
import { enregistrerDemandeModification } from "../../lib/demande-modification-serveur.js";
import { avenantDuClient, avenantsDuDevisPourClient, etatAvenantClient } from "../../lib/avenants-client.js";
import { notifDevisSigne, notifRetractationEnregistree } from "../../lib/notifications-particulier.js";
import { envoisPour, familleDuType, PREFERENCES_DEFAUT } from "../../lib/notifications-particulier-envoi.js";
import { TYPES_CLIENT, actionsNotification, estPourClient, titreCourt } from "../../lib/notifications-client.js";
import { enregistrerConsentement, VERSION_CONDITIONS } from "../../lib/consentement-inscription.js";

// Contrôle du 5 déc. 2026 (audits 1 et 5) : restes de l'authentification et
// de la signature. Rien ne part sur le réseau : base et Supabase simulés.

const NOW = "2026-12-05T10:00:00.000Z";
const sp = (x) => String(x).split(String.fromCharCode(160)).join(" ").split(String.fromCharCode(8239)).join(" ");
const source = (chemin) => readFileSync(new URL(`../../${chemin}`, import.meta.url), "utf8");

describe("« Demander une modification » côté client (audit 5, n° 31)", () => {
  const aSigner = { id: "q1", userId: "pro-1", status: "Envoye", signatureStatus: "Envoye", client: "Sophie Lefèvre", quoteNumber: "2026-041", company: { name: "ABL Expert Renov" } };

  it("texte préfixé, vide refusé, longueur bornée", () => {
    assert.equal(texteDemandeModification("  Parquet plutôt que carrelage  "), `${PREFIXE_DEMANDE_MODIFICATION}Parquet plutôt que carrelage`);
    assert.equal(texteDemandeModification("   "), "");
    assert.equal(texteDemandeModification("x".repeat(5000)).length, PREFIXE_DEMANDE_MODIFICATION.length + TEXTE_MAX_DEMANDE);
    assert.ok(estDemandeModification(texteDemandeModification("a")));
    assert.ok(!estDemandeModification("Bonjour"));
  });

  it("seulement sur un devis à signer : signé, annulé ou brouillon refusés", () => {
    assert.equal(refusDemandeModification(aSigner), null);
    assert.equal(refusDemandeModification({ ...aSigner, status: "Signe", signatureStatus: "Signe" }).code, 409);
    assert.equal(refusDemandeModification({ ...aSigner, retracteLe: NOW }).code, 409);
    assert.equal(refusDemandeModification({ ...aSigner, status: "Brouillon" }).code, 409);
  });

  it("confirmation nommant l'entreprise", () => {
    assert.match(confirmationDemande("ABL Expert Renov"), /^Demande envoyée\. ABL Expert Renov la lit/);
    assert.match(confirmationDemande(""), /L'entreprise la lit/);
  });

  it("écrit dans le fil du devis et prévient l'entreprise (notification habituelle)", async () => {
    const insertions = [];
    const supabase = {
      from(table) {
        assert.equal(table, "quote_messages");
        return {
          insert(ligne) {
            insertions.push(ligne);
            return { select: () => ({ single: async () => ({ data: { id: "m1", created_at: NOW, ...ligne }, error: null }) }) };
          }
        };
      }
    };
    const db = { notifications: [], blocages: [] };
    let ecrit = 0;
    const r = await enregistrerDemandeModification({ quote: aSigner, texte: "Parquet dans la chambre", auteurNom: "Sophie Lefèvre", auteurEmail: "Sophie@Exemple.fr ", db, particulierUserId: "cli-1", supabase, ecrire: async () => { ecrit += 1; }, maintenant: NOW });
    assert.equal(r.ok, true);
    assert.equal(insertions.length, 1);
    assert.equal(insertions[0].quote_id, "q1");
    assert.ok(insertions[0].text.startsWith(PREFIXE_DEMANDE_MODIFICATION));
    assert.equal(insertions[0].author_email, "sophie@exemple.fr");
    assert.equal(ecrit, 1);
    assert.equal(db.notifications.length, 1);
    const n = db.notifications[0];
    assert.equal(n.userId, "pro-1");
    assert.equal(n.type, "quote.message");
    assert.equal(n.cle, "devis:q1");
    assert.match(n.message, /^Demande de modification : Parquet/);
  });

  it("devis signé : rien n'est écrit", async () => {
    const supabase = { from() { throw new Error("aucune écriture attendue"); } };
    const r = await enregistrerDemandeModification({ quote: { ...aSigner, status: "Signe", signatureStatus: "Signe" }, texte: "x", db: { notifications: [] }, supabase, ecrire: async () => { throw new Error("aucune écriture attendue"); } });
    assert.equal(r.code, 409);
  });

  it("routes : session vérifiée, même enregistrement pour Koji Client et le lien", () => {
    const client = source("app/api/client/chantier/[quoteId]/modification/route.js");
    assert.match(client, /clientConnecte\(request\)/);
    assert.match(client, /devisDuParticulier\(/);
    assert.match(client, /refusEcriture\(/);
    assert.match(client, /enregistrerDemandeModification\(/);
    const lien = source("app/api/signatures/[token]/modification/route.js");
    assert.match(lien, /getVerifiedSignatureToken\(request, token\)/);
    assert.match(lien, /signatureAccessExpired\(/);
    assert.match(lien, /enregistrerDemandeModification\(/);
  });
});

describe("avenants dans Koji Client (audit 5, n° 57)", () => {
  const quote = { id: "q1", userId: "pro-1" };
  const avenants = [
    { id: "a0", quoteId: "q1", userId: "pro-1", numero: "AV-2026-001", status: "Brouillon", totalHtDelta: 100 },
    { id: "a1", quoteId: "q1", userId: "pro-1", numero: "AV-2026-002", status: "Envoye", sentAt: "2026-12-01T09:00:00.000Z", signatureToken: "avsig-1", signatureExpiresAt: "2026-12-31T09:00:00.000Z", totalHtDelta: 450, motif: "Faïence toute hauteur" },
    { id: "a2", quoteId: "q1", userId: "pro-1", numero: "AV-2026-003", status: "Signe", sentAt: "2026-11-20T09:00:00.000Z", signedAt: "2026-11-22T09:00:00.000Z", signerName: "S. Lefèvre", signatureToken: "avsig-2", totalHtDelta: -120 },
    { id: "a3", quoteId: "q1", userId: "pro-1", numero: "AV-2026-004", status: "Envoye", sentAt: "2026-10-01T09:00:00.000Z", signatureToken: "avsig-3", signatureExpiresAt: "2026-10-31T09:00:00.000Z", totalHtDelta: 80 },
    { id: "a4", quoteId: "q2", userId: "pro-1", status: "Envoye", signatureToken: "autre" },
    { id: "a5", quoteId: "q1", userId: "pro-2", status: "Envoye", signatureToken: "intrus" }
  ];

  it("brouillons, autres devis et autres entreprises exclus ; triés par envoi", () => {
    const liste = avenantsDuDevisPourClient(avenants, quote, { now: NOW });
    assert.deepEqual(liste.map((a) => a.id), ["a3", "a2", "a1"]);
  });

  it("état, détail, lien de signature et PDF", () => {
    const [expire, signe, aSigner] = avenantsDuDevisPourClient(avenants, quote, { now: NOW }).map((a) => ({ ...a, detail: sp(a.detail) }));
    assert.equal(aSigner.etat, "a_signer");
    assert.equal(aSigner.titre, "Avenant A002");
    assert.equal(aSigner.detail, "+ 450,00 € HT · à signer avant le 31 décembre 2026");
    assert.equal(aSigner.lienSignature, "/signature/avenant/avsig-1");
    assert.equal(aSigner.pdf, "/api/client/chantier/q1/avenants/a1/pdf");
    assert.equal(signe.etat, "signe");
    assert.match(signe.detail, /^− 120,00 € HT · signé le 22 novembre 2026 par S\. Lefèvre$/);
    assert.equal(signe.lienSignature, "/signature/avenant/avsig-2");
    assert.equal(expire.etat, "expire");
    assert.equal(expire.lienSignature, "");
    assert.equal(etatAvenantClient({ status: "Refuse" }), "refuse");
  });

  it("PDF : seulement un avenant visible de ce devis", () => {
    assert.equal(avenantDuClient(avenants, quote, "a1")?.id, "a1");
    assert.equal(avenantDuClient(avenants, quote, "a0"), null);
    assert.equal(avenantDuClient(avenants, quote, "a4"), null);
    assert.equal(avenantDuClient(avenants, quote, "a5"), null);
  });
});

describe("notifications Koji Client « Devis signé » et « Rétractation enregistrée » (audit 5, n° 67)", () => {
  const q = { id: "q1", userId: "pro-1", quoteNumber: "2026-041", totalTtc: 5798.54, company: { name: "ABL Expert Renov" }, project: "Salle de bain", signedAt: "2026-11-03T08:12:00.000Z", retractationJusquau: "2026-11-17", signatureProvider: "en-ligne" };

  it("devis signé : confirmation, délai de rétractation, lien vers l'onglet Devis", () => {
    const n = notifDevisSigne(q);
    assert.equal(n.type, "devis.signe");
    assert.equal(n.title, "Devis signé");
    assert.match(sp(n.texte), /^Vous avez signé le devis 2026-041 de ABL Expert Renov le 3 novembre : 5 798,54 € TTC\./);
    assert.equal(n.rappel, "Vous pouvez changer d'avis sans motif jusqu'au 17 novembre inclus (formulaire dans Documents).");
    assert.equal(n.actionUrl, "/client/chantier/q1?onglet=devis");
    assert.equal(notifDevisSigne({ ...q, signatureProvider: "manuel" }).title, "Devis accepté");
  });

  it("rétractation enregistrée", () => {
    const n = notifRetractationEnregistree({ ...q, retracteLe: "2026-11-05T10:00:00.000Z" });
    assert.equal(n.type, "devis.retractation");
    assert.equal(n.title, "Rétractation enregistrée");
    assert.match(n.texte, /est enregistrée le 5 novembre\. Le devis est annulé ; ABL Expert Renov est prévenue et vous rembourse les sommes versées sous 14 jours\./);
  });

  it("famille « devis » : push et e-mail selon les réglages, comme les autres", () => {
    for (const type of ["devis.signe", "devis.retractation"]) {
      assert.equal(familleDuType(type), "devis");
      assert.deepEqual(envoisPour({ type }, PREFERENCES_DEFAUT), { push: true, email: false });
      assert.deepEqual(envoisPour({ type }, { ...PREFERENCES_DEFAUT, email: true }), { push: true, email: true });
      assert.deepEqual(envoisPour({ type }, { ...PREFERENCES_DEFAUT, devis: false, email: true }), { push: false, email: false });
      assert.ok(TYPES_CLIENT.has(type));
      assert.ok(estPourClient({ type }));
    }
    assert.equal(titreCourt({ type: "devis.signe" }), "Devis signé");
    assert.equal(actionsNotification(notifDevisSigne(q)).principale.lien, "/client/chantier/q1?onglet=devis");
  });

  it("branchées sur la signature (lien, Koji Client, sur place) et la rétractation", () => {
    assert.match(source("lib/signature-en-ligne.js"), /notifierParticuliersDuDevis\(db, updated, notifDevisSigne\(updated\)/);
    assert.match(source("app/api/quotes/signer-app/route.js"), /notifDevisSigne\(quote\)/);
    assert.match(source("app/api/quotes/route.js"), /notifierParticuliersDuDevis\(sideDb, quote, notifDevisSigne\(quote\)/);
    assert.match(source("lib/retractation-devis.js"), /notifRetractationEnregistree\(updated\)/);
  });
});

describe("authentification (audit 1, n° 13, 36, 37)", () => {
  it("inscription à la publication : date, version et moyen gardés", () => {
    const user = enregistrerConsentement({}, { moyen: "publication", maintenant: NOW });
    assert.deepEqual(user.consentementInscription, { le: NOW, version: VERSION_CONDITIONS, moyen: "publication" });
    const route = source("app/api/auth/particulier-inscription/route.js");
    // Depuis le 5 déc. : la version des conditions montrées est gardée aussi.
    assert.match(route, /enregistrerConsentement\(r\.user, \{ moyen: "publication", maintenant, version: versionAcceptee\(body\) \}\)/);
    assert.match(route, /consentementDonne\(body\)/);
    assert.match(source("components/InscriptionPublication.jsx"), /\{INFORMATION_RGPD\}/);
  });

  it("lien « Mot de passe oublié » de l'app Koji : écran Client, plus l'ancien écran", () => {
    const page = source("app/set-password/page.jsx");
    assert.match(page, /entrepriseReset && app === "koji"[\s\S]*?<NouveauMotDePasseClient token=\{params\.get\("token"\)\} app="koji" accountType="entreprise" \/>/);
    const ecran = source("components/MotDePasseClient.jsx");
    assert.match(ecran, /&type=\$\{type\}/);
    assert.match(ecran, /accountType: type/);
    assert.match(ecran, /<LienExpireClient emailInitial=\{lien\.email\} app=\{app\} accountType=\{type\} \/>/);
  });
});
