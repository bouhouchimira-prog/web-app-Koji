import assert from "node:assert/strict";
import {
  toAnthropicMessages, normaliserValeurChamp, normaliserDonnees, resumeProjet, tourRadar, texteChamp, enregistrerInfo,
  TEXTE_PHOTO_SEULE, QUESTION_DE_SECOURS, CONSIGNE_RELANCE
} from "../../lib/radar-chat-engine.js";
import { detailsPourEntreprises, detailsAffiches, masquerIdentite, CHAMPS_PROJET } from "../../lib/radar-details.js";
import { brouillonUtile, listeProjets, projetBrouillon, titreBrouillon } from "../../lib/projets-client.js";
import { memeAuteur } from "../../lib/ai-chat-logs.js";
import { dimensionsCible, poidsDataUrl } from "../../lib/photo-compression.js";

// Lot D (2 déc. 2026) : assistant IA du particulier. Aucun appel à l'IA ni
// à la base : un faux client Anthropic et un faux magasin de brouillons.

const PHOTO = "data:image/jpeg;base64,AAAA";

// Faux client : chaque appel à messages.stream rejoue la réponse suivante
// du scénario et garde les paramètres reçus.
function fauxAnthropic(reponses) {
  const appels = [];
  return {
    appels,
    messages: {
      stream(params) {
        appels.push(JSON.parse(JSON.stringify(params)));
        const reponse = reponses.shift();
        const ecouteurs = [];
        return {
          on(evt, cb) { if (evt === "text") ecouteurs.push(cb); return this; },
          async finalMessage() {
            if (reponse instanceof Error) throw reponse;
            for (const b of reponse.content) if (b.type === "text") ecouteurs.forEach((cb) => cb(b.text));
            return reponse;
          }
        };
      }
    }
  };
}

const texte = (t) => ({ type: "text", text: t });
const outil = (id, name, input) => ({ type: "tool_use", id, name, input });

// Mêmes outils que lib/radar-assistant-tools.js (qui charge le catalogue
// de prix, hors de portée des tests unitaires).
async function executeRadarTool(name, input, { draftId, store }) {
  if (name === "enregistrer_info") return enregistrerInfo(input, { draftId, updateDraftData: store.updateDraftData });
  if (name === "terminer_collecte") { await store.finishDraft(draftId); return { content: "{\"ok\":true}", finished: true }; }
  return { content: "{\"ok\":true}", finished: false };
}

function fauxMagasin(data = {}) {
  const draft = { id: "radar-draft-1", user_id: "p1", status: "en_cours", data: { ...data } };
  return {
    draft,
    store: {
      updateDraftData: async (id, partiel) => { Object.assign(draft.data, partiel); return { ...draft, data: { ...draft.data } }; },
      finishDraft: async () => { draft.status = "termine"; return { ...draft }; }
    },
    getDraft: async () => ({ ...draft, data: { ...draft.data } })
  };
}

async function jouerTour(reponses, { turns = [{ role: "user", text: "Bonjour" }], photos = [], data = {} } = {}) {
  const anthropic = fauxAnthropic(reponses);
  const m = fauxMagasin(data);
  const evenements = [];
  const journal = [];
  const resultat = await tourRadar({
    anthropic,
    tools: [],
    buildSystem: () => [{ type: "text", text: "système" }],
    executeTool: (name, input, draftId) => executeRadarTool(name, input, { draftId, store: m.store }),
    getDraft: m.getDraft,
    send: (event, d) => evenements.push({ event, data: d }),
    log: async (t) => { journal.push(t); }
  }, { turns, photos, draft: m.draft, conversationId: "conv-1" });
  return { resultat, evenements, journal, anthropic, draft: m.draft };
}

describe("lot D · historique envoyé à l'IA (A2, B2)", () => {
  it("une photo sans texte : bloc image + texte « (photo jointe) », jamais de texte vide", () => {
    const messages = toAnthropicMessages([{ role: "user", text: "" }], [PHOTO]);
    assert.equal(messages.length, 1);
    const blocs = messages[0].content;
    assert.equal(blocs[0].type, "image");
    assert.deepEqual(blocs[1], { type: "text", text: TEXTE_PHOTO_SEULE });
  });

  it("aux tours suivants, l'ancien message photo seule n'est jamais vide", () => {
    const messages = toAnthropicMessages([
      { role: "user", text: "Bonjour" }, { role: "assistant", text: "Quelle pièce ?" },
      { role: "user", text: "" }, { role: "assistant", text: "" }, { role: "assistant", text: "Merci, je vois un mur abîmé. Quelle surface ?" },
      { role: "user", text: "10 m²" }
    ]);
    for (const m of messages) assert.ok(typeof m.content === "string" && m.content.trim(), "aucun contenu vide");
    assert.deepEqual(messages.map((m) => m.role), ["user", "assistant", "user", "assistant", "user"]);
    assert.equal(messages[2].content, TEXTE_PHOTO_SEULE);
  });

  it("l'historique commence toujours par le client (le « Bonjour » d'ouverture n'est pas gardé)", () => {
    const messages = toAnthropicMessages([{ role: "assistant", text: "Bonjour Claire, quels travaux ?" }, { role: "user", text: "Peinture" }]);
    assert.equal(messages[0].role, "user");
    assert.equal(messages[1].role, "assistant");
  });
});

describe("lot D · valeurs enregistrées par l'IA (A4, B6, B7)", () => {
  it("une liste devient du texte, un objet aussi", () => {
    assert.deepEqual(normaliserValeurChamp("cadragePrecisions", ["murs sains", "pas d'humidité"]), { ok: true, valeur: "murs sains ; pas d'humidité" });
    assert.equal(normaliserValeurChamp("etage", 3).valeur, "3");
    assert.equal(texteChamp({ a: "x", b: ["y", "z"] }), "x, y ; z");
  });

  it("valeur absente ou vide : refusée, le champ n'est jamais effacé", () => {
    assert.equal(normaliserValeurChamp("cotes", undefined).ok, false);
    assert.equal(normaliserValeurChamp("cotes", "  ").ok, false);
  });

  it("rooms et complements remis à la forme attendue", () => {
    assert.deepEqual(normaliserValeurChamp("rooms", ["Cuisine", { name: "Chambre", resume: "peinture", metiers: "Peinture, Sol" }]).valeur, [
      { label: "Cuisine", summary: "", metiers: [] },
      { label: "Chambre", summary: "peinture", metiers: ["Peinture", "Sol"] }
    ]);
    assert.deepEqual(normaliserValeurChamp("complements", "WC ; lavabo").valeur, [{ item: "WC", precision: "" }, { item: "lavabo", precision: "" }]);
    assert.equal(normaliserValeurChamp("rooms", 42).ok, false);
  });

  it("enregistrer_info : champ hors liste refusé, valeur vide refusée, liste remise en texte", async () => {
    const m = fauxMagasin({ cotes: "10 m²" });
    const hors = JSON.parse((await executeRadarTool("enregistrer_info", { champ: "telephone", valeur: "06" }, { draftId: "d", store: m.store })).content);
    assert.equal(hors.ok, false);
    const vide = JSON.parse((await executeRadarTool("enregistrer_info", { champ: "cotes" }, { draftId: "d", store: m.store })).content);
    assert.equal(vide.ok, false);
    assert.equal(m.draft.data.cotes, "10 m²", "le champ n'est pas effacé");
    await executeRadarTool("enregistrer_info", { champ: "fournitures", valeur: ["carrelage par le client", "colle par l'entreprise"] }, { draftId: "d", store: m.store });
    assert.equal(m.draft.data.fournitures, "carrelage par le client ; colle par l'entreprise");
  });

  it("anciens brouillons relus sans casser (rooms en texte, intro en liste)", () => {
    const d = normaliserDonnees({ intro: ["Refaire", "la cuisine"], rooms: "Cuisine", photos: [PHOTO, 3] });
    assert.equal(d.intro, "Refaire ; la cuisine");
    assert.deepEqual(d.rooms, [{ label: "Cuisine", summary: "", metiers: [] }]);
    assert.deepEqual(d.photos, [PHOTO]);
  });
});

describe("lot D · un tour de l'assistant avec un faux client Anthropic", () => {
  it("l'identifiant du brouillon part avant le premier appel à l'IA (A5)", async () => {
    const { evenements } = await jouerTour([{ stop_reason: "end_turn", content: [texte("Bonjour, quels travaux souhaitez-vous ?")] }]);
    assert.equal(evenements[0].event, "draft");
    assert.equal(evenements[0].data.draftId, "radar-draft-1");
  });

  it("une erreur après un enregistrement garde le brouillon et ne montre aucun détail technique (A5, B13)", async () => {
    const err = Object.assign(new Error("credit balance too low"), { status: 429 });
    const { evenements, draft } = await jouerTour([
      { stop_reason: "tool_use", content: [outil("t1", "enregistrer_info", { champ: "metier", valeur: "Peinture" })] },
      err
    ]);
    assert.equal(draft.data.metier, "Peinture");
    const erreur = evenements.find((e) => e.event === "error");
    assert.ok(erreur);
    assert.equal(erreur.data.draftId, "radar-draft-1");
    assert.doesNotMatch(erreur.data.message, /Claude|crédit|API/i);
  });

  it("photo seule : la requête a un bloc image et un texte non vide (A2)", async () => {
    const { anthropic } = await jouerTour([{ stop_reason: "end_turn", content: [texte("Je vois un carrelage ancien. Quelle surface ?")] }], {
      turns: [{ role: "assistant", text: "Avez-vous une photo ?" }, { role: "user", text: "" }], photos: [PHOTO]
    });
    const msgs = anthropic.appels[0].messages;
    assert.equal(msgs[0].role, "user", "premier message du client (B2)");
    const dernier = msgs[msgs.length - 1].content;
    assert.equal(dernier[0].type, "image");
    assert.ok(dernier[dernier.length - 1].text.trim());
  });

  it("réponse sans question et sans outil : une relance, puis la question (B4)", async () => {
    const { anthropic, resultat, evenements } = await jouerTour([
      { stop_reason: "end_turn", content: [texte("Merci, c'est noté.")] },
      { stop_reason: "end_turn", content: [texte("Quelle est la surface de la pièce ?")] }
    ]);
    assert.equal(anthropic.appels.length, 2);
    const relance = anthropic.appels[1].messages.at(-1);
    assert.equal(relance.role, "user");
    assert.equal(relance.content, CONSIGNE_RELANCE);
    assert.match(resultat.visibleReply, /surface/);
    assert.equal(evenements.at(-1).event, "done");
  });

  it("toujours pas de question après la relance : texte de secours (B4)", async () => {
    const { resultat } = await jouerTour([
      { stop_reason: "end_turn", content: [texte("D'accord.")] },
      { stop_reason: "end_turn", content: [texte("Très bien.")] }
    ]);
    assert.ok(resultat.visibleReply.endsWith(QUESTION_DE_SECOURS));
  });

  it("enregistrement sans question : Claude est rappelé avec les résultats des outils", async () => {
    const { anthropic, draft, resultat } = await jouerTour([
      { stop_reason: "tool_use", content: [texte("Merci."), outil("t1", "enregistrer_info", { champ: "cotes", valeur: "12 m²" })] },
      { stop_reason: "end_turn", content: [texte("Les murs sont-ils en bon état ?")] }
    ]);
    assert.equal(draft.data.cotes, "12 m²");
    assert.equal(anthropic.appels.length, 2);
    assert.equal(anthropic.appels[1].messages.at(-1).content[0].type, "tool_result");
    assert.match(resultat.visibleReply, /bon état \?/);
  });

  it("proposer_choix : l'évènement choice, sans relance, la question part au journal (B5)", async () => {
    const { anthropic, evenements, journal } = await jouerTour([
      { stop_reason: "tool_use", content: [outil("t1", "proposer_choix", { question: "Quelle pièce ?", options: ["Cuisine", "Salle de bain"], multiple: false })] }
    ]);
    assert.equal(anthropic.appels.length, 1);
    assert.deepEqual(evenements.find((e) => e.event === "choice").data.options, ["Cuisine", "Salle de bain"]);
    assert.match(journal[0].at(-1).text, /Quelle pièce/);
  });

  it("terminer_collecte avec un choix : le choix n'est pas affiché, done finished avec le projet", async () => {
    const { evenements, draft } = await jouerTour([
      { stop_reason: "tool_use", content: [
        outil("t1", "enregistrer_info", { champ: "adresse", valeur: "69003 Lyon" }),
        outil("t2", "proposer_choix", { question: "Autre chose ?", options: ["Oui", "Non"], multiple: false }),
        outil("t3", "terminer_collecte", {})
      ] }
    ], { data: { metier: "Peinture", budget: "3 000 €" } });
    assert.equal(draft.status, "termine");
    assert.equal(evenements.some((e) => e.event === "choice"), false);
    const done = evenements.find((e) => e.event === "done").data;
    assert.equal(done.finished, true);
    assert.equal(done.projet.ville, "69003 Lyon");
    assert.equal(done.projet.budget, "3 000 €");
  });

  it("réponse coupée (max_tokens) : l'appel d'outil vide n'est ni exécuté ni renvoyé à l'API", async () => {
    const { anthropic } = await jouerTour([
      { stop_reason: "max_tokens", content: [texte("Merci."), outil("t1", "enregistrer_info", {})] },
      { stop_reason: "end_turn", content: [texte("Quelle surface ?")] }
    ]);
    const historique = JSON.stringify(anthropic.appels[1].messages);
    assert.doesNotMatch(historique, /"tool_use"/);
  });
});

describe("lot D · panneau « Votre projet se remplit » (F1)", () => {
  it("résume pièces, travaux, budget, photos, accès et ville, sans prix ni photo brute", () => {
    const r = resumeProjet({
      metier: "Plomberie", cotes: "5 m²", rooms: [{ label: "Salle de bain", summary: "douche à la place de la baignoire", metiers: ["Plomberie"] }],
      budget: "9 000 €", photos: [PHOTO, PHOTO], etage: "2e", ascenseur: "oui", adresse: "75010 Paris"
    });
    assert.equal(r.piece, "Salle de bain · 5 m²");
    assert.deepEqual(r.travaux, ["Salle de bain : douche à la place de la baignoire"]);
    assert.equal(r.photos, 2);
    assert.equal(r.acces, "2e · oui");
    assert.doesNotMatch(JSON.stringify(r), /base64/);
  });
});

describe("lot D · ce que les entreprises reçoivent (A1)", () => {
  const reponses = {
    intro: "Rénovation de la salle de bain de Claire Martin, 12 rue des Lilas, tél. 06 12 34 56 78, claire@exemple.fr",
    rooms: [{ label: "Salle de bain", summary: "douche italienne", metiers: ["Plomberie"] }],
    etage: "3e", ascenseur: "non", acces: "digicode", stationnement: "rue payante", logementOccupe: "occupé",
    fournitures: "le client fournit le carrelage", cotes: "5 m²", complements: [{ item: "WC", precision: "suspendu" }],
    adresse: "75010 Paris", photos: [PHOTO], budget: "9 000 €"
  };

  it("garde le résumé, les pièces, les infos pratiques, les fournitures et les dimensions", () => {
    const d = detailsPourEntreprises(reponses, { nomClient: "Claire Martin" });
    const cles = d.champs.map((c) => c.cle);
    for (const cle of ["etage", "ascenseur", "acces", "stationnement", "logementOccupe", "fournitures", "cotes"]) assert.ok(cles.includes(cle), cle);
    assert.equal(d.pieces[0].label, "Salle de bain");
    assert.deepEqual(d.complements, [{ item: "WC", precision: "suspendu" }]);
  });

  it("jamais l'identité ni l'adresse du client, ni les photos, ni le budget (affiché à part)", () => {
    const tout = JSON.stringify(detailsPourEntreprises(reponses, { nomClient: "Claire Martin" }));
    for (const interdit of ["Claire", "Martin", "Lilas", "06 12", "claire@", "75010", "base64", "9 000"]) assert.ok(!tout.includes(interdit), interdit);
  });

  it("masque téléphones, e-mails et numéros de rue", () => {
    assert.equal(masquerIdentite("appelez le +33 6 12 34 56 78"), "appelez le [masqué]");
    assert.equal(masquerIdentite("au 3 bis avenue Foch, 2e étage"), "au [masqué], 2e étage");
    assert.equal(masquerIdentite("2 pièces, 3e étage"), "2 pièces, 3e étage");
  });

  it("rien à publier : null ; une offre ancienne sans détails s'affiche sans", () => {
    assert.equal(detailsPourEntreprises({ adresse: "Lyon" }), null);
    assert.equal(detailsAffiches({}), null);
    assert.equal(detailsAffiches({ details: detailsPourEntreprises({ intro: "Peinture du séjour" }) }).resume, "Peinture du séjour");
  });

  it("le récapitulatif et la fiche partagent la même liste de champs", () => {
    assert.equal(CHAMPS_PROJET[0].cle, "intro");
    assert.ok(CHAMPS_PROJET.some((c) => c.cle === "logementOccupe"));
    assert.ok(!CHAMPS_PROJET.some((c) => ["adresse", "budget", "photos", "delai"].includes(c.cle)));
  });
});

describe("lot D · « Mes projets » garde un projet terminé non publié (A3)", () => {
  const termine = { id: "d1", status: "termine", data: { metier: "Peinture", rooms: [{ label: "Séjour" }] }, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-02T09:00:00Z" };

  it("terminé mais pas publié : visible, « Reprendre et publier », vers le récapitulatif", () => {
    assert.equal(brouillonUtile(termine), true);
    const p = projetBrouillon(termine);
    assert.equal(p.type, "brouillon");
    assert.equal(p.action, "Reprendre et publier");
    assert.equal(p.etiquette, "À publier");
    assert.equal(p.lien, "/client/radar/new?draftId=d1");
    assert.equal(listeProjets({ brouillons: [termine] }).length, 1);
  });

  it("publié : n'apparaît plus ; le titre lit le nom des pièces", () => {
    assert.equal(brouillonUtile({ ...termine, status: "publie" }), false);
    assert.equal(titreBrouillon(termine.data), "Séjour");
  });
});

describe("lot D · journal et photos", () => {
  it("le journal n'écrase jamais la conversation d'un autre compte (B15)", () => {
    assert.equal(memeAuteur({ particulier_user_id: "p1", entreprise_user_id: null }, { particulierUserId: "p1" }), true);
    assert.equal(memeAuteur({ particulier_user_id: "p2", entreprise_user_id: null }, { particulierUserId: "p1" }), false);
  });

  it("photos réduites à 1 600 px au plus, proportions gardées, jamais agrandies (A6)", () => {
    assert.deepEqual(dimensionsCible(4000, 3000), { largeur: 1600, hauteur: 1200 });
    assert.deepEqual(dimensionsCible(3000, 4000), { largeur: 1200, hauteur: 1600 });
    assert.deepEqual(dimensionsCible(800, 600), { largeur: 800, hauteur: 600 });
    assert.equal(poidsDataUrl("data:image/jpeg;base64,AAAA"), 3);
  });
});

describe("lot D · aide CLI-06 : une seule FAQ pour le site et l'app (G1, G2)", () => {
  it("chaque réponse renvoie à une page du site et de l'app, aucune adresse aide@ ni prix Koji", async () => {
    const { THEMES_AIDE } = await import("../../lib/aide-client.js");
    const questions = THEMES_AIDE.flatMap((t) => t.questions);
    for (const x of questions.filter((x) => x.lien)) {
      assert.match(x.lien.web, /^\/client/);
      assert.match(x.lien.app, /^\/client/);
    }
    for (const attendue of ["Comment comparer les propositions ?", "Puis-je changer d'avis après signature ?", "Qui voit mes photos ?", "Comment signaler un problème ?", "Qu'est-ce qu'une réserve ?", "Quand payer ?", "Qu'est-ce que la retenue de garantie ?", "Où est mon reçu ?"]) {
      assert.ok(questions.some((x) => x.question === attendue), attendue);
    }
    assert.ok(!JSON.stringify(THEMES_AIDE).includes("par e-mail. Pour un double"), "les factures sont dans Paiements et Documents");
  });

  it("la copie de l'app (aide_client_faq.g.dart) est à jour", async () => {
    const fs = await import("node:fs");
    const { codeDart, CHEMIN_DART } = await import("../../scripts/generer-aide-client-dart.mjs");
    const surDisque = fs.readFileSync(CHEMIN_DART, "utf8").replace(/\r\n/g, "\n");
    assert.equal(surDisque, codeDart(), "relancer : node scripts/generer-aide-client-dart.mjs");
  });
});
