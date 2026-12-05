import Anthropic from "@anthropic-ai/sdk";
import { badRequest } from "../../../lib/http";
import { getVerifiedPortalUserId } from "../../../lib/portal-session";
import { fixText } from "../../../lib/text";
import { createDraft, finishDraft, getDraft, updateDraftData } from "../../../lib/radar-offer-draft";
import { RADAR_TOOLS, executeRadarTool } from "../../../lib/radar-assistant-tools";
import { buildRadarSystemPrompt } from "../../../lib/radar-chat-prompt";
import { readDb } from "../../../lib/db";
import { ADMIN_INSTRUCTION_TOOL, requesterIsAdmin } from "../../../lib/ai-assistant-instructions";
import { logConversationSafely } from "../../../lib/ai-chat-logs";
import { autoriserVisiteur, historiqueBorne, ipDeLaRequete, limiteurIA, messageLimiteIA } from "../../../lib/limite-ia";
import { MESSAGE_ASSISTANT_INDISPONIBLE, brouillonVisiteur, resumeProjet, tourRadar } from "../../../lib/radar-chat-engine";

// Assistant Radar des Chantiers côté particulier (web app/client/radar/new,
// app Koji marketplace_new_screen.dart) : un seul system prompt
// (lib/radar-chat-prompt.js), Claude pose lui-même la question suivante et
// appelle ses outils (lib/radar-assistant-tools.js). Le tour lui-même est
// dans lib/radar-chat-engine.js (testé avec un faux client Anthropic) ; ici,
// la session, la limite d'appels, le brouillon et les vraies dépendances.
//
// Flux SSE : « draft » (identifiant du brouillon, dès le début), « delta »
// (texte au fil de l'eau), « choice », « photo-request », puis « done »
// (finished, message, projet = panneau « Votre projet se remplit ») ou
// « error ».

// Jusqu'à 6 allers-retours de 4 096 jetons (audit B14).
export const maxDuration = 60;

const SSE_HEADERS = { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" };

function sseFrame(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

// Prénom pour l'accueil : celui du compte, jamais du texte libre envoyé par
// l'écran (audit B1) ; à défaut, un prénom envoyé, réduit à des lettres.
function prenomDuCompte(requester, envoye) {
  const compte = String(requester?.personal?.firstName || requester?.name || "").trim().split(/\s+/)[0] || "";
  const brut = compte || String(envoye || "");
  return fixText(brut).replace(/[^\p{L}' -]/gu, "").trim().slice(0, 30);
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const portalUserId = await getVerifiedPortalUserId(request, body);
  // Jamais de détail technique au particulier (audit B13) : la cause reste
  // dans le journal du serveur.
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("[radar-chat] ANTHROPIC_API_KEY manquante");
    return badRequest(MESSAGE_ASSISTANT_INDISPONIBLE, 503);
  }
  // Visiteur sans compte (CTA « Décrire mon projet ») : plus de « Session
  // expirée » en impasse, il discute avec l'assistant ; rien n'est lu ni
  // écrit en base pour lui (voir visiteur() plus bas).
  if (!portalUserId) return visiteur(request, body);

  // Limite d'appels et historique borné (revue du 30 nov.).
  const limite = limiteurIA.autoriser(`radar:${portalUserId}`);
  if (!limite.ok) return badRequest(messageLimiteIA(limite.reessayerDansS), 429);
  const turns = historiqueBorne(body.turns);
  if (turns.length === 0 || turns[turns.length - 1].role !== "user") {
    return badRequest("Message manquant.");
  }

  const conversationId = String(body.conversationId || "") || `radarchat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  let draft;
  try {
    draft = body.draftId ? await getDraft(body.draftId) : null;
    // Jamais le brouillon d'un autre particulier, ni un brouillon déjà publié.
    if (draft && (draft.user_id !== portalUserId || draft.status === "publie")) draft = null;
    if (!draft) draft = await createDraft({ userId: portalUserId, conversationId });
  } catch (err) {
    console.error("[radar-chat] brouillon :", err.message);
    return badRequest(MESSAGE_ASSISTANT_INDISPONIBLE, 500);
  }

  if (draft.status === "termine") {
    return new Response(
      sseFrame("draft", { conversationId, draftId: draft.id }) +
      sseFrame("delta", { text: "Cette demande est déjà complète — direction le récapitulatif." }) +
      sseFrame("done", { conversationId, draftId: draft.id, finished: true, projet: resumeProjet(draft.data, "termine") }),
      { headers: SSE_HEADERS }
    );
  }

  const newPhotos = photosDuTour(body);
  // Les photos sont un simple attachement, jamais une décision de l'IA :
  // enregistrées dès qu'elles arrivent, avec celles déjà connues.
  if (newPhotos.length > 0) {
    const existingPhotos = Array.isArray(draft.data?.photos) ? draft.data.photos : [];
    const merged = [...existingPhotos, ...newPhotos.filter((p) => !existingPhotos.includes(p))].slice(0, 8);
    if (merged.length !== existingPhotos.length) {
      draft = await updateDraftData(draft.id, { photos: merged });
    }
  }

  // Consignes admin (17 oct) : vérifiées à partir du compte réellement
  // authentifié, jamais d'une valeur envoyée par le client.
  const db = await readDb();
  const requester = db.users.find((entry) => entry.id === portalUserId);
  const isAdmin = requesterIsAdmin(requester?.email);
  const tools = isAdmin ? [...RADAR_TOOLS, ADMIN_INSTRUCTION_TOOL] : RADAR_TOOLS;
  const prenom = prenomDuCompte(requester, body.prenom);

  return flux({
    tools,
    buildSystem: (d) => buildRadarSystemPrompt({ draft: d, prenom, db, isAdmin }),
    executeTool: (name, input, draftId) => executeRadarTool(name, input, { draftId, db, store: { updateDraftData, finishDraft } }),
    getDraft,
    // Ce que l'IA a vu sur une photo, gardé pour la suite (audit B8).
    updateDraftData,
    // Journal admin : la conversation lisible, jamais bloquant.
    log: (allTurns, d) => logConversationSafely({
      kind: "radar",
      conversationId,
      particulierUserId: portalUserId,
      draftId: d.id,
      turns: allTurns.map(({ role, text }) => ({ role, text: text || (role === "user" ? "(photo jointe)" : "") }))
    })
  }, { turns, photos: newPhotos, draft, conversationId });
}

function photosDuTour(body) {
  return (Array.isArray(body.photos) ? body.photos : []).filter((p) => typeof p === "string").slice(0, 8);
}

// Un tour de l'assistant, diffusé en SSE.
function flux(deps, tour) {
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event, data) => controller.enqueue(encoder.encode(sseFrame(event, data)));
      try {
        await tourRadar({ anthropic, send, ...deps }, tour);
      } finally {
        controller.close();
      }
    }
  });
  return new Response(stream, { headers: SSE_HEADERS });
}

// Visiteur sans compte. Le brouillon vit dans la page (`donnees`, relu de
// façon stricte par donneesVisiteur) et repart dans `done` ; aucun
// brouillon, journal ni compte n'est lu ou écrit en base (un `draftId`
// envoyé est ignoré) ; jamais l'outil admin. Limite plus stricte, par
// adresse IP et pour l'ensemble des visiteurs (lib/limite-ia.js). Le compte
// est créé à l'analyse ou à la publication (InscriptionPublication).
async function visiteur(request, body) {
  const limite = autoriserVisiteur(ipDeLaRequete(request));
  if (!limite.ok) return badRequest(messageLimiteIA(limite.reessayerDansS), 429);
  const turns = historiqueBorne(body.turns, { max: 40 });
  if (turns.length === 0 || turns[turns.length - 1].role !== "user") {
    return badRequest("Message manquant.");
  }
  const conversationId = String(body.conversationId || "").slice(0, 80) || `radarchat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const photos = photosDuTour(body);
  const memoire = brouillonVisiteur(body.donnees, photos);
  // Consignes permanentes de l'admin, en lecture seulement.
  let db = null;
  try { db = await readDb(); } catch { /* sans les consignes */ }
  const prenom = prenomDuCompte(null, body.prenom);

  return flux({
    tools: RADAR_TOOLS,
    buildSystem: (d) => buildRadarSystemPrompt({ draft: d, prenom, db, isAdmin: false }),
    executeTool: (name, input, draftId) => executeRadarTool(name, input, { draftId, db: null, store: memoire.store }),
    getDraft: memoire.getDraft,
    updateDraftData: memoire.store.updateDraftData,
    renvoyerDonnees: true
  }, { turns, photos, draft: memoire.draft, conversationId });
}
