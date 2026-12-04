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
import { historiqueBorne, limiteurIA, messageLimiteIA } from "../../../lib/limite-ia";
import { resumeProjet, tourRadar } from "../../../lib/radar-chat-engine";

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
  if (!portalUserId) return badRequest("Session expirée. Reconnectez-vous.", 401);
  if (!process.env.ANTHROPIC_API_KEY) return badRequest("L'assistant IA n'est pas configuré (clé API manquante).", 500);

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
    return badRequest("L'assistant est momentanément indisponible. Réessayez dans un instant.", 500);
  }

  if (draft.status === "termine") {
    return new Response(
      sseFrame("draft", { conversationId, draftId: draft.id }) +
      sseFrame("delta", { text: "Cette demande est déjà complète — direction le récapitulatif." }) +
      sseFrame("done", { conversationId, draftId: draft.id, finished: true, projet: resumeProjet(draft.data, "termine") }),
      { headers: SSE_HEADERS }
    );
  }

  const newPhotos = (Array.isArray(body.photos) ? body.photos : []).filter((p) => typeof p === "string").slice(0, 8);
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
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event, data) => controller.enqueue(encoder.encode(sseFrame(event, data)));
      try {
        await tourRadar({
          anthropic,
          tools,
          send,
          buildSystem: (d) => buildRadarSystemPrompt({ draft: d, prenom, db, isAdmin }),
          executeTool: (name, input, draftId) => executeRadarTool(name, input, { draftId, db, store: { updateDraftData, finishDraft } }),
          getDraft,
          // Journal admin : la conversation lisible, jamais bloquant.
          log: (allTurns, d) => logConversationSafely({
            kind: "radar",
            conversationId,
            particulierUserId: portalUserId,
            draftId: d.id,
            turns: allTurns.map(({ role, text }) => ({ role, text: text || (role === "user" ? "(photo jointe)" : "") }))
          })
        }, { turns, photos: newPhotos, draft, conversationId });
      } finally {
        controller.close();
      }
    }
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
