import Anthropic from "@anthropic-ai/sdk";
import { badRequest, ok } from "../../../../lib/http";
import { resolveEntreprise } from "../../../../lib/entreprise-auth";
import { fixText } from "../../../../lib/text";
import { limiteurIA, messageLimiteIA } from "../../../../lib/limite-ia";
import { CONSIGNE_REECRITURE, demandeReecriture, nettoyerReecriture } from "../../../../lib/radar-suivi";

// « Réécrire avec Koji » (maquette PRO-04, audit du 1er déc. ligne 37) : le
// message au client du Radar, reformulé ; l'artisan relit et envoie
// lui-même. Même modèle et même limite d'appels que les autres outils Koji.
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const entreprise = await resolveEntreprise(request, body);
  if (!entreprise) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const texte = fixText(String(body.texte || ""));
  const demande = demandeReecriture({ texte, metier: fixText(String(body.metier || "")).slice(0, 80), ville: fixText(String(body.ville || "")).slice(0, 80) });
  if (!demande) return badRequest("Écrivez d'abord votre message.");
  const limite = limiteurIA.autoriser(`reecrire:${entreprise.userId}`);
  if (!limite.ok) return badRequest(messageLimiteIA(limite.reessayerDansS), 429);
  if (!process.env.ANTHROPIC_API_KEY) return badRequest("Koji n'est pas disponible pour le moment.", 503);
  try {
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const r = await anthropic.messages.create({
      model: "claude-sonnet-5",
      max_tokens: 600,
      thinking: { type: "disabled" },
      system: CONSIGNE_REECRITURE,
      messages: [{ role: "user", content: demande }]
    });
    return ok({ texte: nettoyerReecriture(r.content.find((b) => b.type === "text")?.text, texte) });
  } catch {
    return badRequest("Koji n'a pas pu réécrire le message. Réessayez.", 502);
  }
}
