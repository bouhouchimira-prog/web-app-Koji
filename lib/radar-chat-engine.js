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

const MESSAGE_INDISPONIBLE = "L'assistant est momentanément indisponible. Réessayez dans un instant.";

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

// ── Panneau « Votre projet se remplit » (F1) ──────────────────────────────

/** Ce que le particulier voit se remplir à côté du chat : jamais de prix.
 * `etape` : « Étape N sur 6 » (audit F3). */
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
    ville: d.adresse || "",
    etape: etapeAssistant(d, status)
  };
}

// ── Un tour ───────────────────────────────────────────────────────────────

/**
 * deps : { anthropic, model, tools, buildSystem(draft), executeTool(name, input, draftId),
 *          getDraft(id), send(event, data), log(turns) }
 * Renvoie { finished, visibleReply, draft }.
 */
export async function tourRadar(deps, { turns, photos = [], draft, conversationId }) {
  const { anthropic, model = "claude-sonnet-5", tools, buildSystem, executeTool, getDraft, send, log } = deps;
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

    const visibleReply = finalText || (finished ? "Merci, votre projet est complet." : questionOutil);
    send("done", { conversationId, draftId: draft.id, finished, message: visibleReply, projet: resumeProjet(draft.data, finished ? "termine" : draft.status) });
    // Journal admin : la question à choix y figure, pas « D'accord. ».
    await log?.([...turns, { role: "assistant", text: [finalText, questionOutil].filter(Boolean).join("\n\n") || visibleReply }], draft);
    return { finished, visibleReply, draft };
  } catch (error) {
    // Jamais de détail technique au particulier (B13) ; trace côté serveur.
    console.error("[radar-chat] tour en échec :", error?.status || "", error?.message || error);
    send("error", { message: MESSAGE_INDISPONIBLE, draftId: draft.id });
    return { finished, visibleReply: "", draft, error };
  }
}
