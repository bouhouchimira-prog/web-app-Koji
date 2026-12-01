import { badRequest, ok } from "../../../../lib/http";
import { readDb } from "../../../../lib/db";
import { getVerifiedPortalUserId } from "../../../../lib/portal-session";
import { fixObjectText } from "../../../../lib/text";
import { titreOffre } from "../../../../lib/projets-client";
import { traductionPublique } from "../../../../lib/traduction-messages";
import { entreprisesBloqueesPar } from "../../../../lib/blocages";

// Boite de reception unifiee cote particulier (16 oct, maquette Artifact) —
// les conversations existent deja en vrai par offre (db.chantierOffreMessages,
// voir app/api/marketplace/offres/[id]/messages/route.js) mais n'etaient
// visibles qu'en ouvrant chaque offre une par une (app/client/radar/[id]).
// Cette route se contente de regrouper ce qui existe deja par (offre,
// entreprise), sans nouveau stockage.
function publicMessage(message) {
  return {
    id: message.id,
    offerId: message.offerId,
    senderType: message.senderType,
    message: message.message,
    kind: message.kind || "text",
    rdvDate: message.rdvDate || null,
    respondsToId: message.respondsToId || null,
    rdvStatus: message.rdvStatus || null,
    // CLI-03 : « traduit du portugais · voir l'original » ; { langue,
    // original, sens } ou null.
    traduction: traductionPublique(message),
    // Nom de la personne qui écrit, seulement s'il est enregistré avec le
    // message (aucun n'est inventé).
    auteur: String(message.auteur || "").trim(),
    createdAt: message.createdAt
  };
}

export async function GET(request) {
  const userId = getVerifiedPortalUserId(request);
  if (!userId) return ok({ conversations: [] });

  const db = await readDb();
  const myOfferIds = new Set((db.chantierOffres || []).filter((o) => o.userId === userId).map((o) => o.id));
  const offresById = new Map((db.chantierOffres || []).map((o) => [o.id, o]));

  // Entreprises bloquées (lib/blocages.js) : le fil reste, marqué « bloque »
  // (pour pouvoir débloquer), sans les messages de l'entreprise.
  const bloquees = entreprisesBloqueesPar(db, userId);
  const byKey = new Map();
  for (const m of db.chantierOffreMessages || []) {
    if (!myOfferIds.has(m.offerId)) continue;
    const key = `${m.offerId}:${m.entrepriseUserId}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        offerId: m.offerId,
        entrepriseUserId: m.entrepriseUserId,
        entrepriseSnapshot: m.entrepriseSnapshot || null,
        offre: fixObjectText({
          description: offresById.get(m.offerId)?.description || "",
          address: offresById.get(m.offerId)?.address || "",
          status: offresById.get(m.offerId)?.status || "",
          // Koji Client (CLI-03) : titre court du projet et présence de
          // photos (pour « Débloquer mes photos » dans le fil).
          titre: titreOffre(offresById.get(m.offerId) || {})
        }),
        aDesPhotos: (offresById.get(m.offerId)?.photos || []).length > 0,
        bloque: bloquees.has(m.entrepriseUserId),
        messages: []
      });
    }
    const conv = byKey.get(key);
    if (conv.bloque && m.senderType === "entreprise") continue;
    conv.messages.push(publicMessage(m));
    if (m.entrepriseSnapshot) conv.entrepriseSnapshot = m.entrepriseSnapshot;
  }

  const unreadOfferEntreprisePairs = new Set(
    (db.notifications || [])
      .filter((n) => n.userId === userId && n.type === "radar.message" && !n.read)
      .map((n) => `${n.offerId}:${n.entrepriseUserId}`)
  );

  const conversations = Array.from(byKey.values())
    .map((conv) => ({
      ...conv,
      messages: conv.messages.sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || ""))),
      unread: !conv.bloque && unreadOfferEntreprisePairs.has(`${conv.offerId}:${conv.entrepriseUserId}`)
    }))
    .sort((a, b) => {
      const aLast = a.messages[a.messages.length - 1]?.createdAt || "";
      const bLast = b.messages[b.messages.length - 1]?.createdAt || "";
      return bLast.localeCompare(aLast);
    });

  return ok({ conversations });
}
