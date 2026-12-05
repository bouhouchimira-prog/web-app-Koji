import { parsePhoto } from "./ai-photo";
import { fixText } from "./text";
import { etapeAssistant } from "./radar-etapes";

// Moteur d'un tour de l'assistant Radar (lot D, 2 déc. 2026). Sorti de
// app/api/radar-chat/route.js pour être testé avec un faux client Anthropic
// et un faux magasin de brouillons : la route ne fait plus que brancher les
// vraies dépendances (Supabase, Anthropic, journal).

export const MAX_TOOL_ROUNDS = 6;
const NON_REACTIVE_TOOLS = new Set(["enregistrer_info"]);
const CHOICE_TOOL = "proposer_choix";
const PHOTO_REQUEST_TOOL = "demander_photo";

// Texte mis à la place d'un message qui ne contient qu'une photo : l'API
// refuse un bloc texte vide (audit A2).
export const TEXTE_PHOTO_SEULE = "(photo jointe)";
export const QUESTION_DE_SECOURS = "Pouvez-vous m'en dire un peu plus sur votre projet ?";
// Consigne ajoutée quand l'IA s'arrête sans question ni conclusion (B4).
export const CONSIGNE_RELANCE = "[Consigne de Koji, pas du client] Ta réponse ne pose aucune question. Pose maintenant UNE question courte sur l'information suivante qui manque (ou appelle proposer_choix), ou appelle terminer_collecte si tout ce qui est pertinent est connu.";

export const MESSAGE_ASSISTANT_INDISPONIBLE = "L'assistant est momentanément indisponible. Réessayez dans un instant.";
const MESSAGE_INDISPONIBLE = MESSAGE_ASSISTANT_INDISPONIBLE;

// ── Valeurs enregistrées par l'IA (A4, B6) ────────────────────────────────

const CHAMPS_LISTE = new Set(["rooms", "complements"]);
const LONGUEUR_MAX = { intro: 4000, travauxDetail: 3000, cadragePrecisions: 3000 };

// Une valeur quelconque en texte lisible : une liste devient « a ; b », un
// objet la suite de ses valeurs.
export function texteChamp(valeur) {
  if (valeur == null) return "";
  if (typeof valeur === "string") return valeur.trim();
  if (typeof valeur === "number" || typeof valeur === "boolean") return String(valeur);
  if (Array.isArray(valeur)) return valeur.map(texteChamp).filter(Boolean).join(" ; ");
  if (typeof valeur === "object") return Object.values(valeur).map(texteChamp).filter(Boolean).join(", ");
  return "";
}

function piece(r) {
  if (typeof r === "string") return r.trim() ? { label: r.trim().slice(0, 120), summary: "", metiers: [] } : null;
  if (!r || typeof r !== "object") return null;
  const label = texteChamp(r.label ?? r.name ?? r.nom ?? r.room ?? r.piece).slice(0, 120);
  const summary = texteChamp(r.summary ?? r.resume ?? r.travaux ?? r.description).slice(0, 1000);
  const metiers = (Array.isArray(r.metiers) ? r.metiers : typeof r.metiers === "string" ? r.metiers.split(/[,;]/) : [])
    .map(texteChamp).filter(Boolean).slice(0, 8);
  return label || summary ? { label: label || "Pièce", summary, metiers } : null;
}

function complement(c) {
  if (typeof c === "string") return c.trim() ? { item: c.trim().slice(0, 200), precision: "" } : null;
  if (!c || typeof c !== "object") return null;
  const item = texteChamp(c.item ?? c.element ?? c.label).slice(0, 200);
  const precision = texteChamp(c.precision ?? c.detail).slice(0, 500);
  return item ? { item, precision } : null;
}

function enListe(valeur) {
  if (Array.isArray(valeur)) return valeur;
  if (typeof valeur === "string") {
    try { const lu = JSON.parse(valeur); if (Array.isArray(lu)) return lu; } catch { /* texte simple */ }
    return valeur.split(/\s*;\s*|\n+/);
  }
  return valeur && typeof valeur === "object" ? [valeur] : [];
}

/** { ok, valeur } ou { ok:false, error } : jamais de champ vidé par un appel incomplet. */
export function normaliserValeurChamp(champ, valeur) {
  if (valeur === undefined || valeur === null) return { ok: false, error: "Valeur manquante : rien n'a été enregistré." };
  if (champ === "rooms") {
    const rooms = enListe(valeur).map(piece).filter(Boolean).slice(0, 20);
    return rooms.length ? { ok: true, valeur: rooms } : { ok: false, error: "rooms doit être une liste de {label, summary, metiers}." };
  }
  if (champ === "complements") {
    const liste = enListe(valeur).map(complement).filter(Boolean).slice(0, 20);
    return liste.length ? { ok: true, valeur: liste } : { ok: false, error: "complements doit être une liste de {item, precision}." };
  }
  const texte = fixText(texteChamp(valeur)).slice(0, LONGUEUR_MAX[champ] || 1000);
  return texte ? { ok: true, valeur: texte } : { ok: false, error: "Valeur vide : rien n'a été enregistré." };
}

// Champs que l'IA peut enregistrer (même liste que DRAFT_FIELDS de
// lib/radar-offer-draft.js, sans les photos, jamais écrites par l'IA).
export const CHAMPS_IA = [
  "intro", "metier", "cadragePrecisions", "rooms",
  "adresse", "cotes", "disposition", "etage", "ascenseur", "acces", "stationnement", "logementOccupe",
  "fournitures", "nettoyage", "etat", "complements",
  "photoPropositions", "equipements", "style", "etatGeneral", "travauxDetail", "travauxPrecisions",
  "budget", "delai"
];

/** Outil enregistrer_info : champ connu, valeur remise en forme, jamais un champ effacé. */
export async function enregistrerInfo(input, { draftId, updateDraftData }) {
  const champ = input?.champ;
  if (!champ) return { content: JSON.stringify({ ok: false, error: "Champ manquant." }), finished: false };
  if (!CHAMPS_IA.includes(champ)) return { content: JSON.stringify({ ok: false, error: `Champ inconnu : ${champ}.` }), finished: false };
  const normalise = normaliserValeurChamp(champ, input.valeur);
  if (!normalise.ok) return { content: JSON.stringify({ ok: false, error: normalise.error }), finished: false };
  const updated = await updateDraftData(draftId, { [champ]: normalise.valeur });
  const { photos, ...data } = updated?.data || {};
  return { content: JSON.stringify({ ok: true, data }), finished: false };
}

/** Données d'un brouillon relues de façon tolérante (anciens brouillons compris). */
export function normaliserDonnees(data = {}) {
  const sortie = {};
  for (const [cle, valeur] of Object.entries(data || {})) {
    if (cle === "photos") { sortie.photos = Array.isArray(valeur) ? valeur.filter((p) => typeof p === "string") : []; continue; }
    if (CHAMPS_LISTE.has(cle)) {
      const r = normaliserValeurChamp(cle, valeur);
      if (r.ok) sortie[cle] = r.valeur;
      continue;
    }
    const texte = texteChamp(valeur);
    if (texte) sortie[cle] = texte;
  }
  return sortie;
}

// ── Historique envoyé à l'API (A2, B2) ────────────────────────────────────

export function toAnthropicMessages(turns, photos) {
  const bruts = (Array.isArray(turns) ? turns : [])
    .filter((t) => t && (t.role === "user" || t.role === "assistant"))
    .map((t) => {
      const texte = typeof t.text === "string" ? t.text.trim() : "";
      if (texte) return { role: t.role, content: texte };
      // Un message client vide est une photo seule ; une réponse vide de
      // l'assistant ne porte rien et disparaît.
      return t.role === "user" ? { role: "user", content: TEXTE_PHOTO_SEULE } : null;
    })
    .filter(Boolean);

  // Deux messages du même côté à la suite sont réunis.
  const messages = [];
  for (const m of bruts) {
    const dernier = messages[messages.length - 1];
    if (dernier && dernier.role === m.role) dernier.content = `${dernier.content}\n\n${m.content}`;
    else messages.push({ ...m });
  }
  // Le premier message doit venir du client : le « Bonjour » d'ouverture
  // n'est pas gardé par les écrans, l'historique commence alors par la
  // réponse de l'assistant.
  if (messages.length && messages[0].role !== "user") messages.unshift({ role: "user", content: "Bonjour" });

  const last = messages[messages.length - 1];
  if (photos && photos.length > 0 && last && last.role === "user") {
    const imageBlocks = [];
    for (const dataUrl of photos.slice(0, 8)) {
      const photo = parsePhoto(dataUrl);
      if (photo) imageBlocks.push({ type: "image", source: { type: "base64", media_type: photo.mediaType, data: photo.data } });
    }
    if (imageBlocks.length > 0) last.content = [...imageBlocks, { type: "text", text: last.content || TEXTE_PHOTO_SEULE }];
  }
  return messages;
}

// ── Propositions de Koji (F1, maquette PRO-13.5) ──────────────────────────
// Quand le client ne sait pas, l'assistant enregistre l'hypothèse la plus
// courante suivie de « (hypothèse Koji) » (règle 5 du prompt). Le panneau
// les montre « proposées par Koji », à accepter ou à retirer : accepter
// retire la marque (le client la reprend à son compte), retirer vide le
// champ (l'assistant pourra reposer la question).

const MARQUE_HYPOTHESE = /\s*\(\s*hypoth[eè]se\s+koji\s*\)/giu;

const LIBELLES_PROPOSITION = {
  intro: "Description", metier: "Métier", cadragePrecisions: "Précisions sur les travaux",
  cotes: "Dimensions", disposition: "Disposition", etage: "Étage", ascenseur: "Ascenseur",
  acces: "Accès", stationnement: "Stationnement", logementOccupe: "Logement pendant les travaux",
  fournitures: "Fournitures", nettoyage: "Nettoyage de fin de chantier", etat: "État actuel de la pièce",
  photoPropositions: "Travaux choisis d'après les photos", equipements: "Équipements souhaités",
  style: "Style / gamme", etatGeneral: "État général", travauxDetail: "Travaux",
  travauxPrecisions: "Mesures et quantités", delai: "Quand"
};

const estProposition = (texte) => new RegExp(MARQUE_HYPOTHESE.source, "iu").test(texte);
const sansMarque = (texte) => texte.replace(MARQUE_HYPOTHESE, "").replace(/\s+([,.;:])/g, "$1").trim();

/** Champs dont la valeur est une hypothèse de Koji : { cle, libelle, valeur } (sans la marque). */
export function propositionsKoji(data = {}) {
  const sortie = [];
  for (const cle of Object.keys(LIBELLES_PROPOSITION)) {
    const texte = texteChamp(data?.[cle]);
    if (texte && estProposition(texte)) sortie.push({ cle, libelle: LIBELLES_PROPOSITION[cle], valeur: sansMarque(texte).slice(0, 300) });
  }
  return sortie;
}

/**
 * Réponse du client à une proposition : le champ à écrire ({ [cle]: valeur })
 * ou null si ce champ n'est pas une proposition de Koji.
 */
export function appliquerProposition(data = {}, cle, action) {
  if (!Object.hasOwn(LIBELLES_PROPOSITION, cle) || !["accepter", "retirer"].includes(action)) return null;
  const texte = texteChamp(data?.[cle]);
  if (!texte || !estProposition(texte)) return null;
  return { [cle]: action === "accepter" ? sansMarque(texte) : "" };
}

// ── Ce que l'IA a vu sur les photos (B8) ──────────────────────────────────
// Au tour où une photo arrive, l'assistant la décrit en une phrase (règle 13
// du prompt). Cette phrase est gardée dans le brouillon (`photosVues`, au
// plus 4, 240 caractères chacune) et redonnée aux tours suivants, où l'IA ne
// voit plus l'image. Aucun appel à l'IA en plus.

export const PHOTOS_VUES_MAX = 4;

/** Première phrase descriptive (pas une question) d'une réponse, ou "". */
export function descriptionPhoto(texte) {
  const phrases = String(texte || "").replace(/\s+/g, " ").trim().match(/[^.!?…]+[.!?…]*/g) || [];
  for (const brute of phrases) {
    const phrase = brute.trim();
    if (!phrase || phrase.endsWith("?")) continue;
    if (phrase.replace(/[^\p{L}]/gu, "").length < 12) continue;
    if (phrase === QUESTION_DE_SECOURS) continue;
    return phrase.slice(0, 240);
  }
  return "";
}

/** Liste `photosVues` mise à jour avec la nouvelle description (la plus ancienne sort). */
export function photosVuesAvec(anciennes, description) {
  const liste = (Array.isArray(anciennes) ? anciennes : typeof anciennes === "string" && anciennes ? [anciennes] : [])
    .map(texteChamp).filter(Boolean);
  if (!description || liste.includes(description)) return liste.slice(-PHOTOS_VUES_MAX);
  return [...liste, description].slice(-PHOTOS_VUES_MAX);
}

// ── Visiteur sans compte (CTA « Décrire mon projet » du site) ─────────────
// Un visiteur sans session discute avec l'assistant sans que rien ne soit
// écrit en base : le brouillon vit dans la page, renvoyé à chaque tour
// (`donnees`), relu ici de façon stricte (champs connus, valeurs bornées,
// jamais de photo). Le compte est créé à l'analyse ou à la publication
// (InscriptionPublication), et la demande publiée avec ce que le visiteur a
// relu au récapitulatif.

/** Brouillon envoyé par la page d'un visiteur : champs de l'IA seulement, bornés. */
export function donneesVisiteur(brut) {
  const source = brut && typeof brut === "object" && !Array.isArray(brut) ? brut : {};
  const sortie = {};
  for (const champ of CHAMPS_IA) {
    if (source[champ] === undefined || source[champ] === null || source[champ] === "") continue;
    const r = normaliserValeurChamp(champ, source[champ]);
    if (r.ok) sortie[champ] = r.valeur;
  }
  const vues = photosVuesAvec(source.photosVues, "").map((v) => fixText(v).slice(0, 240));
  if (vues.length) sortie.photosVues = vues;
  return sortie;
}

/** Ce que la page du visiteur garde après un tour : sans les photos. */
export function donneesARenvoyer(data = {}) {
  const { photos: _photos, ...reste } = data || {};
  return reste;
}

/**
 * Magasin en mémoire, le temps d'un tour, pour un visiteur sans compte :
 * mêmes fonctions que lib/radar-offer-draft.js, rien n'est écrit en base.
 */
export function brouillonVisiteur(donnees, photosDuTour = []) {
  const etat = { id: "", user_id: null, status: "en_cours", data: { ...donneesVisiteur(donnees) } };
  if (photosDuTour.length) etat.data.photos = photosDuTour.slice(0, 8);
  const copie = () => ({ ...etat, data: { ...etat.data } });
  const champsPermis = new Set([...CHAMPS_IA, "photosVues", "photos"]);
  return {
    draft: copie(),
    getDraft: async () => copie(),
    store: {
      updateDraftData: async (_id, partiel) => {
        for (const [cle, valeur] of Object.entries(partiel || {})) if (champsPermis.has(cle)) etat.data[cle] = valeur;
        return copie();
      },
      finishDraft: async () => { etat.status = "termine"; return copie(); }
    }
  };
}

// ── Panneau « Votre projet se remplit » (F1) ──────────────────────────────

/** Ce que le particulier voit se remplir à côté du chat : jamais de prix.
 * `etape` : « Étape N sur 6 » (audit F3). `quand` : le délai, seulement
 * s'il a été donné spontanément (jamais demandé). `propositions` : les
 * hypothèses de Koji à accepter ou retirer. */
export function resumeProjet(data = {}, status = "en_cours") {
  const d = normaliserDonnees(data);
  const pieces = (d.rooms || []).map((r) => r.label).filter(Boolean);
  const travaux = [
    ...(d.rooms || []).map((r) => (r.summary ? `${r.label} : ${r.summary}` : "")).filter(Boolean),
    ...(d.rooms?.length ? [] : [d.travauxDetail || d.cadragePrecisions || ""]).filter(Boolean),
    ...(d.complements || []).map((c) => (c.precision ? `${c.item} (${c.precision})` : c.item))
  ];
  const acces = [d.etage, d.ascenseur, d.acces, d.stationnement, d.logementOccupe].filter(Boolean).join(" · ");
  return {
    metier: d.metier || "",
    piece: [pieces.join(", "), d.cotes].filter(Boolean).join(" · "),
    travaux: travaux.slice(0, 8),
    budget: d.budget || "",
    photos: (d.photos || []).length,
    acces,
    quand: d.delai ? sansMarque(d.delai) : "",
    ville: d.adresse || "",
    propositions: propositionsKoji(d),
    etape: etapeAssistant(d, status)
  };
}

// ── Un tour ───────────────────────────────────────────────────────────────

/**
 * deps : { anthropic, model, tools, buildSystem(draft), executeTool(name, input, draftId),
 *          getDraft(id), send(event, data), log(turns), updateDraftData?(id, partiel) }
 * Renvoie { finished, visibleReply, draft }.
 */
export async function tourRadar(deps, { turns, photos = [], draft, conversationId }) {
  const { anthropic, model = "claude-sonnet-5", tools, buildSystem, executeTool, getDraft, send, log, updateDraftData, renvoyerDonnees = false } = deps;
  // Visiteur sans compte : le brouillon repart vers la page (sans photo).
  const pourLaPage = () => (renvoyerDonnees ? { donnees: donneesARenvoyer(draft.data) } : {});
  const messages = toAnthropicMessages(turns, photos);
  let finished = false;
  let finalText = "";
  let questionOutil = "";
  let choixAffiche = false;
  let relanceFaite = false;

  // L'identifiant du brouillon part tout de suite (A5) : une erreur plus
  // loin ne fait plus perdre les informations déjà enregistrées.
  send("draft", { conversationId, draftId: draft.id });

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      const claudeStream = anthropic.messages.stream({
        model,
        max_tokens: 4096,
        thinking: { type: "disabled" },
        system: buildSystem(draft),
        tools,
        messages
      });
      claudeStream.on("text", (delta) => send("delta", { text: delta }));
      const response = await claudeStream.finalMessage();

      const coupee = response.stop_reason === "max_tokens";
      const toolUseBlocks = response.content.filter((b) => b.type === "tool_use" && !(coupee && Object.keys(b.input || {}).length === 0));
      const roundText = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      if (roundText) finalText = finalText ? `${finalText}\n\n${roundText}` : roundText;

      let fini = false;
      if (toolUseBlocks.length > 0) {
        const choiceBlock = toolUseBlocks.find((b) => b.name === CHOICE_TOOL);
        const photoRequestBlock = toolUseBlocks.find((b) => b.name === PHOTO_REQUEST_TOOL);
        const allNonReactive = toolUseBlocks.every((b) => NON_REACTIVE_TOOLS.has(b.name));

        // Un appel d'outil coupé (max_tokens) n'est ni exécuté ni renvoyé.
        messages.push({ role: "assistant", content: response.content.filter((b) => b.type !== "tool_use" || toolUseBlocks.includes(b)) });
        const toolResults = [];
        for (const block of toolUseBlocks) {
          const { content, finished: didFinish } = await executeTool(block.name, block.input, draft.id);
          if (didFinish) finished = true;
          toolResults.push({ type: "tool_result", tool_use_id: block.id, content });
        }
        messages.push({ role: "user", content: toolResults });
        draft = (await getDraft(draft.id)) || draft;

        // Collecte terminée : le choix éventuel n'est plus affiché (B5).
        if (finished) break;
        if (choiceBlock) {
          const question = fixText(choiceBlock.input?.question || "");
          send("choice", {
            question,
            options: Array.isArray(choiceBlock.input?.options) ? choiceBlock.input.options.map((o) => fixText(String(o))) : [],
            multiple: Boolean(choiceBlock.input?.multiple),
            allowUnknown: choiceBlock.input?.allowUnknown !== false,
            allowOther: choiceBlock.input?.allowOther !== false
          });
          questionOutil = question;
          choixAffiche = true;
          break;
        }
        if (photoRequestBlock) {
          const sujet = fixText(photoRequestBlock.input?.sujet || "");
          send("photo-request", { sujet });
          questionOutil = `Une photo aiderait : ${sujet || "l'état actuel"}.`;
          choixAffiche = true;
          break;
        }
        if (roundText && allNonReactive && roundText.includes("?")) break;
        // Un outil dont le résultat compte, ou un enregistrement sans
        // question : Claude est rappelé pour poser la question suivante.
        if (response.stop_reason === "tool_use") continue;
        fini = true;
      } else {
        messages.push({ role: "assistant", content: roundText || "…" });
        fini = true;
      }

      // Toujours une question ou une conclusion (B4) : une relance, puis un
      // texte de secours.
      if (fini) {
        if (finalText.includes("?")) break;
        if (relanceFaite || round + 1 >= MAX_TOOL_ROUNDS) break;
        relanceFaite = true;
        const dernier = messages[messages.length - 1];
        if (dernier.role === "user" && Array.isArray(dernier.content)) dernier.content.push({ type: "text", text: CONSIGNE_RELANCE });
        else messages.push({ role: "user", content: CONSIGNE_RELANCE });
        if (finalText) send("delta", { text: "\n\n" });
      }
    }

    if (!finished && !choixAffiche && !finalText.includes("?")) {
      send("delta", { text: finalText ? `\n\n${QUESTION_DE_SECOURS}` : QUESTION_DE_SECOURS });
      finalText = finalText ? `${finalText}\n\n${QUESTION_DE_SECOURS}` : QUESTION_DE_SECOURS;
    }

    // Photo jointe à ce tour : la phrase où l'IA dit ce qu'elle voit est
    // gardée pour les tours suivants (B8). Jamais bloquant.
    if (photos.length > 0 && updateDraftData) {
      const vue = descriptionPhoto(finalText);
      if (vue) {
        try {
          const maj = await updateDraftData(draft.id, { photosVues: photosVuesAvec(draft.data?.photosVues, vue) });
          if (maj) draft = maj;
        } catch (err) {
          console.error("[radar-chat] description de photo non gardée :", err?.message || err);
        }
      }
    }

    const visibleReply = finalText || (finished ? "Merci, votre projet est complet." : questionOutil);
    send("done", { conversationId, draftId: draft.id, finished, message: visibleReply, projet: resumeProjet(draft.data, finished ? "termine" : draft.status), ...pourLaPage() });
    // Journal admin : la question à choix y figure, pas « D'accord. ».
    await log?.([...turns, { role: "assistant", text: [finalText, questionOutil].filter(Boolean).join("\n\n") || visibleReply }], draft);
    return { finished, visibleReply, draft };
  } catch (error) {
    // Jamais de détail technique au particulier (B13) ; trace côté serveur.
    console.error("[radar-chat] tour en échec :", error?.status || "", error?.message || error);
    send("error", { message: MESSAGE_INDISPONIBLE, draftId: draft.id, ...pourLaPage() });
    return { finished, visibleReply: "", draft, error };
  }
}
