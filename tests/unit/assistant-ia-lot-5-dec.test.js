import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  appliquerProposition, brouillonVisiteur, descriptionPhoto, donneesARenvoyer, donneesVisiteur, enregistrerInfo,
  MESSAGE_ASSISTANT_INDISPONIBLE, photosVuesAvec, propositionsKoji, resumeProjet, tourRadar
} from "../../lib/radar-chat-engine.js";
import { buildRadarSystemPrompt } from "../../lib/radar-chat-prompt.js";
import { autoriserVisiteur, creerLimiteur, ipDeLaRequete, LIMITE_IA_VISITEUR, LIMITE_IA } from "../../lib/limite-ia.js";
import { DRAFT_FIELDS } from "../../lib/radar-offer-draft.js";
import { detailsPourEntreprises } from "../../lib/radar-details.js";

// Contrôle du 5 déc. 2026 (audit 4, lignes restantes) et accès sans compte à
// l'assistant depuis le CTA « Décrire mon projet ». Aucun appel à l'IA ni à
// la base : faux client Anthropic, magasin en mémoire, lecture du code des
// routes.

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const lire = (fichier) => fs.readFileSync(path.join(RACINE, fichier), "utf8").split(String.fromCharCode(13)).join("");

const PHOTO = "data:image/jpeg;base64,AAAA";
const texte = (t) => ({ type: "text", text: t });
const outil = (id, name, input) => ({ type: "tool_use", id, name, input });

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

async function executeTool(name, input, { draftId, store }) {
  if (name === "enregistrer_info") return enregistrerInfo(input, { draftId, updateDraftData: store.updateDraftData });
  if (name === "terminer_collecte") { await store.finishDraft(draftId); return { content: "{\"ok\":true}", finished: true }; }
  return { content: "{\"ok\":true}", finished: false };
}

describe("5 déc. · propositions de Koji et ligne « Quand » du panneau (F1)", () => {
  const data = {
    metier: "Peinture",
    cotes: "environ 12 m² (hypothèse Koji)",
    etage: "2e étage (Hypothèse Koji)",
    fournitures: "par l'entreprise",
    delai: "avant l'été"
  };

  it("les hypothèses de Koji sont listées sans leur marque, les autres champs non", () => {
    assert.deepEqual(propositionsKoji(data), [
      { cle: "cotes", libelle: "Dimensions", valeur: "environ 12 m²" },
      { cle: "etage", libelle: "Étage", valeur: "2e étage" }
    ]);
  });

  it("accepter retire la marque, retirer vide le champ ; rien d'autre n'est modifiable par là", () => {
    assert.deepEqual(appliquerProposition(data, "cotes", "accepter"), { cotes: "environ 12 m²" });
    assert.deepEqual(appliquerProposition(data, "etage", "retirer"), { etage: "" });
    assert.equal(appliquerProposition(data, "fournitures", "retirer"), null, "pas une proposition");
    assert.equal(appliquerProposition(data, "photos", "retirer"), null);
    assert.equal(appliquerProposition(data, "__proto__", "retirer"), null);
    assert.equal(appliquerProposition(data, "cotes", "effacer"), null);
  });

  it("le panneau a « Quand » (délai donné spontanément) et les propositions, jamais de prix", () => {
    const r = resumeProjet(data);
    assert.equal(r.quand, "avant l'été");
    assert.equal(r.propositions.length, 2);
    assert.equal(resumeProjet({}).quand, "");
    assert.deepEqual(resumeProjet({}).propositions, []);
    assert.ok(!/€/.test(JSON.stringify(r)));
  });

  it("la route ne laisse écrire que la proposition, sur son propre brouillon non publié", () => {
    const source = lire("app/api/radar-chat/draft/[id]/route.js");
    assert.match(source, /export async function PATCH/);
    assert.match(source, /draft\.user_id !== portalUserId \|\| draft\.status === "publie"/);
    assert.match(source, /appliquerProposition\(/);
  });

  it("le site : panneau à côté du chat sur ordinateur, Accepter / Retirer, Quand", () => {
    const page = lire("app/client/radar/new/page.jsx");
    assert.match(page, /kcr-chat-grille/);
    assert.match(page, /\["Quand", projet\?\.quand\]/);
    assert.match(page, /proposée par Koji/);
    assert.match(lire("app/client/radar/radar-client.css"), /\.kcr-chat-grille\{display:grid;grid-template-columns:minmax\(0,1fr\) 320px/);
  });
});

describe("5 déc. · ce que l'IA a vu sur les photos est gardé (B8)", () => {
  it("première phrase descriptive, jamais une question ni un simple « Merci. »", () => {
    assert.equal(
      descriptionPhoto("Merci. Je vois une baignoire encastrée et un carrelage ancien jusqu'à mi-hauteur. À quel étage est le logement ?"),
      "Je vois une baignoire encastrée et un carrelage ancien jusqu'à mi-hauteur."
    );
    assert.equal(descriptionPhoto("Quelle surface fait la pièce ?"), "");
    assert.equal(descriptionPhoto(""), "");
    assert.ok(descriptionPhoto("Je vois " + "un mur abîmé ".repeat(40)).length <= 240);
  });

  it("au plus 4 descriptions, sans doublon", () => {
    let l = [];
    for (const d of ["a1 mur", "a2 sol", "a3 plafond", "a4 porte", "a5 fenêtre", "a5 fenêtre"]) l = photosVuesAvec(l, d);
    assert.deepEqual(l, ["a2 sol", "a3 plafond", "a4 porte", "a5 fenêtre"]);
  });

  it("un tour avec photo enregistre la description, sans appel à l'IA en plus", async () => {
    const m = brouillonVisiteur({});
    const ecritures = [];
    const anthropic = fauxAnthropic([{ stop_reason: "end_turn", content: [texte("Merci. Je vois un mur fissuré au-dessus de la fenêtre. Quelle surface fait la pièce ?")] }]);
    await tourRadar({
      anthropic, tools: [], buildSystem: () => [], send: () => {},
      executeTool: (n, i, id) => executeTool(n, i, { draftId: id, store: m.store }),
      getDraft: m.getDraft,
      updateDraftData: async (id, partiel) => { ecritures.push(partiel); return m.store.updateDraftData(id, partiel); }
    }, { turns: [{ role: "user", text: "" }], photos: [PHOTO], draft: m.draft, conversationId: "c" });
    assert.equal(anthropic.appels.length, 1);
    assert.deepEqual(ecritures, [{ photosVues: ["Je vois un mur fissuré au-dessus de la fenêtre."] }]);
  });

  it("sans photo, rien n'est écrit ; la description est redonnée aux tours suivants", async () => {
    const m = brouillonVisiteur({});
    let ecrit = false;
    await tourRadar({
      anthropic: fauxAnthropic([{ stop_reason: "end_turn", content: [texte("Je vois. Quelle surface ?")] }]),
      tools: [], buildSystem: () => [], send: () => {},
      executeTool: (n, i, id) => executeTool(n, i, { draftId: id, store: m.store }),
      getDraft: m.getDraft, updateDraftData: async () => { ecrit = true; }
    }, { turns: [{ role: "user", text: "Bonjour" }], photos: [], draft: m.draft, conversationId: "c" });
    assert.equal(ecrit, false);

    const systeme = buildRadarSystemPrompt({ draft: { data: { intro: "x", photosVues: ["Je vois un mur fissuré."] } }, prenom: "" });
    assert.match(systeme[1].text, /Ce que tu as déjà vu sur les photos du client[\s\S]*- Je vois un mur fissuré\./);
    assert.doesNotMatch(buildRadarSystemPrompt({ draft: { data: { intro: "x" } } })[1].text, /déjà vu sur les photos/);
  });

  it("champ du brouillon autorisé côté serveur, jamais par l'IA, jamais publié", async () => {
    assert.ok(DRAFT_FIELDS.includes("photosVues"));
    const r = await enregistrerInfo({ champ: "photosVues", valeur: "x" }, { draftId: "d", updateDraftData: async () => ({}) });
    assert.equal(JSON.parse(r.content).ok, false);
    const details = detailsPourEntreprises({ intro: "Peinture", photosVues: ["Je vois un mur."] });
    assert.ok(!JSON.stringify(details).includes("Je vois un mur"));
  });
});

describe("5 déc. · erreurs de l'assistant (B13) et ancien journal (B15)", () => {
  it("jamais « clé API manquante » au particulier ; un bouton « Réessayer » des deux côtés", () => {
    const route = lire("app/api/radar-chat/route.js");
    assert.doesNotMatch(route, /clé API/);
    assert.match(route, /MESSAGE_ASSISTANT_INDISPONIBLE, 503/);
    assert.match(MESSAGE_ASSISTANT_INDISPONIBLE, /momentanément indisponible/);
    assert.match(lire("app/client/radar/new/page.jsx"), />Réessayer</);
    assert.match(lire("mobile/lib/features/marketplace/marketplace_new_screen.dart"), /'Réessayer'/);
  });

  it("/api/radar-assistant/log ne lit ni n'écrit plus rien, et répond toujours ok", () => {
    const source = lire("app/api/radar-assistant/log/route.js");
    assert.doesNotMatch(source, /readDb|writeDb/);
    assert.match(source, /return ok\(\{ saved: true \}\)/);
    assert.doesNotMatch(lire("app/client/radar/new/page.jsx"), /fetch\([^)]*radar-assistant\/log/);
  });

  it("la publication ne relie l'ancien journal que sans brouillon", () => {
    assert.match(lire("app/api/chantier-offres/route.js"), /if \(!offer\.draftId && conversationId && Array\.isArray\(db\.radarConversations\)\)/);
  });

  it("la liste de choix du site est nommée par sa question (F8)", () => {
    assert.match(lire("app/client/radar/new/page.jsx"), /question=\{pendingChoice\.question\}\s*\n\s*questionCachee/);
    assert.match(lire("components/ChoiceList.jsx"), /aria-label=\{question && questionCachee \? question/);
  });
});

describe("5 déc. · visiteur sans compte : l'assistant sans impasse « Session expirée »", () => {
  it("le brouillon renvoyé par la page est relu strictement : champs connus, bornés, sans photo", () => {
    const d = donneesVisiteur({
      intro: "x".repeat(9000),
      metier: ["Peinture", "Sol"],
      photos: [PHOTO],
      user_id: "autre-compte",
      chantierOffreId: "radar-1",
      __proto__: { pollue: true },
      photosVues: ["Je vois un mur.", 3, "y".repeat(500)],
      inconnu: "z"
    });
    assert.equal(d.intro.length, 4000);
    assert.equal(d.metier, "Peinture ; Sol");
    assert.deepEqual(Object.keys(d).sort(), ["intro", "metier", "photosVues"]);
    assert.ok(d.photosVues.every((v) => v.length <= 240));
    assert.equal({}.pollue, undefined);
    assert.deepEqual(donneesVisiteur(null), {});
    assert.deepEqual(donneesVisiteur(["a"]), {});
  });

  it("un tour complet en mémoire : les infos repartent vers la page, sans photo, rien en base", async () => {
    const m = brouillonVisiteur({ metier: "Peinture" }, [PHOTO]);
    const evenements = [];
    await tourRadar({
      anthropic: fauxAnthropic([{ stop_reason: "end_turn", content: [
        texte("Merci. Je vois un mur jauni par le temps dans le séjour."),
        outil("t1", "enregistrer_info", { champ: "cotes", valeur: "12 m²" }),
        outil("t2", "proposer_choix", { question: "Quelle finition ?", options: ["Mat", "Satiné"], multiple: false })
      ] }]),
      tools: [], buildSystem: () => [],
      send: (event, data) => evenements.push({ event, data }),
      executeTool: (n, i, id) => executeTool(n, i, { draftId: id, store: m.store }),
      getDraft: m.getDraft,
      updateDraftData: m.store.updateDraftData,
      renvoyerDonnees: true
    }, { turns: [{ role: "user", text: "" }], photos: [PHOTO], draft: m.draft, conversationId: "c" });
    const done = evenements.find((e) => e.event === "done").data;
    assert.equal(done.draftId, "");
    assert.deepEqual(done.donnees, { metier: "Peinture", cotes: "12 m²", photosVues: ["Je vois un mur jauni par le temps dans le séjour."] });
    assert.equal(done.projet.photos, 1);
    assert.equal(evenements.find((e) => e.event === "draft").data.draftId, "");
  });

  it("une erreur garde ce que le visiteur a déjà dit", async () => {
    const m = brouillonVisiteur({ metier: "Peinture" });
    const evenements = [];
    await tourRadar({
      anthropic: fauxAnthropic([
        { stop_reason: "tool_use", content: [outil("t1", "enregistrer_info", { champ: "cotes", valeur: "12 m²" })] },
        new Error("panne")
      ]),
      tools: [], buildSystem: () => [], send: (event, data) => evenements.push({ event, data }),
      executeTool: (n, i, id) => executeTool(n, i, { draftId: id, store: m.store }),
      getDraft: m.getDraft, renvoyerDonnees: true
    }, { turns: [{ role: "user", text: "12 m²" }], draft: m.draft, conversationId: "c" });
    const err = evenements.find((e) => e.event === "error").data;
    assert.equal(err.message, MESSAGE_ASSISTANT_INDISPONIBLE);
    assert.deepEqual(err.donnees, { metier: "Peinture", cotes: "12 m²" });
  });

  it("le magasin en mémoire refuse les champs hors liste et ne renvoie jamais les photos", async () => {
    const m = brouillonVisiteur({}, [PHOTO]);
    const apres = await m.store.updateDraftData("", { user_id: "x", status: "publie", etage: "2e" });
    assert.equal(apres.user_id, null);
    assert.equal(apres.status, "en_cours");
    assert.equal(apres.data.etage, "2e");
    assert.deepEqual(donneesARenvoyer(apres.data), { etage: "2e" });
  });

  it("limite plus stricte par adresse IP, et un plafond commun à tous les visiteurs", () => {
    assert.ok(LIMITE_IA_VISITEUR.appels < LIMITE_IA.appels);
    let t = 0;
    const parIp = creerLimiteur({ appels: 2, fenetreMs: 1000, maintenant: () => t });
    const tous = creerLimiteur({ appels: 3, fenetreMs: 1000, maintenant: () => t });
    assert.ok(autoriserVisiteur("1.1.1.1", { parIp, tous }).ok);
    assert.ok(autoriserVisiteur("1.1.1.1", { parIp, tous }).ok);
    assert.equal(autoriserVisiteur("1.1.1.1", { parIp, tous }).ok, false, "même adresse");
    assert.ok(autoriserVisiteur("2.2.2.2", { parIp, tous }).ok);
    assert.equal(autoriserVisiteur("3.3.3.3", { parIp, tous }).ok, false, "plafond commun atteint");
    const req = (h) => ({ headers: { get: (n) => h[n] } });
    assert.equal(ipDeLaRequete(req({ "x-forwarded-for": "9.9.9.9, 10.0.0.1" })), "9.9.9.9");
    assert.equal(ipDeLaRequete(req({ "x-real-ip": "8.8.8.8" })), "8.8.8.8");
    assert.equal(ipDeLaRequete(req({})), "inconnue");
  });

  it("la route : sans session, aucun brouillon, journal ni outil admin, et la limite visiteur", () => {
    const route = lire("app/api/radar-chat/route.js");
    assert.doesNotMatch(route, /Session expirée/);
    assert.match(route, /if \(!portalUserId\) return visiteur\(request, body\);/);
    const visiteur = route.slice(route.indexOf("async function visiteur("));
    assert.match(visiteur, /autoriserVisiteur\(ipDeLaRequete\(request\)\)/);
    assert.match(visiteur, /brouillonVisiteur\(body\.donnees, photos\)/);
    assert.match(visiteur, /tools: RADAR_TOOLS,/);
    assert.match(visiteur, /db: null, store: memoire\.store/);
    assert.match(visiteur, /isAdmin: false/);
    assert.doesNotMatch(visiteur, /createDraft|getDraft\(body|[^.]updateDraftData,|logConversationSafely|writeDb|ADMIN_INSTRUCTION_TOOL/);
  });

  it("la page : brouillon gardé et renvoyé, récapitulatif local, compte créé à l'analyse ; un 401 ouvre l'inscription", () => {
    const page = lire("app/client/radar/new/page.jsx");
    assert.match(page, /donnees: donneesVisiteurRef\.current \|\| undefined/);
    assert.match(page, /if \(deVisiteur\) remplirRecap\(data\.donnees, photosEnvoyees\)/);
    assert.match(page, /response\.status === 401\) \{\s*\n\s*setInscription\(\{ action: "continuer avec l'assistant Koji"/);
    assert.match(page, /exigerCompte\("lancer l'analyse de votre projet"/);
  });
});
