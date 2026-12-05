import { randomUUID } from "node:crypto";
import { badRequest, ok } from "../../../../lib/http";
import { addHistory, readDb, writeDb } from "../../../../lib/db";
import { getSupabaseAdmin } from "../../../../lib/supabase";
import { chantierDuClient } from "../../../../lib/portal-acces";
import { auteurPublic } from "../../../../lib/avis";
import { alerteChantier, reserveDuClient, signalementPossible, signalementsDuClient } from "../../../../lib/signalement-chantier";
import { fixText } from "../../../../lib/text";
import { jourDeParis, plusAns } from "../../../../lib/cloture-chantier";
import { BUCKET_CHANTIER } from "../../../../lib/cloture-db";

// « Signaler quelque chose » dans Koji Client (maquettes CLI-02, PRO-02.3 et
// PRO-02.6, audit du 1er déc., n° 17) : pendant les travaux et, après la
// réception, pendant la garantie de parfait achèvement (un an), le
// signalement arrive à l'entreprise comme une réserve « proposée par le
// client », avec sa photo horodatée (facultative). Pendant les travaux, il
// part aussi comme une alerte du chantier (cloche de l'entreprise), et on
// peut choisir un type et les ouvrages concernés (champs `type`, `taskIds`
// séparés par des virgules).

const TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

// « Vos signalements » (audit outils n° 25) : ce que le client a signalé
// sur ce chantier et où en est chaque réserve. ?quoteId=…
export async function GET(request) {
  const db = await readDb();
  const quoteId = new URL(request.url).searchParams.get("quoteId");
  const r = await chantierDuClient(request, db, quoteId);
  if (r.erreur) return badRequest(r.erreur, r.code);
  const duChantier = (db.reserves || []).filter((x) => x.userId === r.chantier.user_id);
  return ok({ signalements: signalementsDuClient(duChantier, r.chantier.id) });
}

export async function POST(request) {
  let form;
  try { form = await request.formData(); } catch { return badRequest("Requête invalide."); }
  const db = await readDb();
  const r = await chantierDuClient(request, db, form.get("quoteId"));
  if (r.erreur) return badRequest(r.erreur, r.code);
  const { chantier, quote, user } = r;
  const cloture = (db.clotures || []).find((c) => c.projectId === chantier.id && c.userId === chantier.user_id);
  const receptionLe = cloture?.pv?.signeLe || "";
  const possible = signalementPossible({ receptionLe, finGarantie: receptionLe ? plusAns(jourDeParis(receptionLe), 1) : "" });
  if (possible.erreur) return badRequest(possible.erreur);

  const titre = fixText(String(form.get("texte") || "")).trim().slice(0, 200);
  if (!titre) return badRequest("Décrivez ce que vous avez remarqué.");
  const file = form.get("file");
  if (file && typeof file !== "string") {
    if (!TYPES[file.type]) return badRequest("Photo en JPEG, PNG ou WebP.");
    if (file.size > 8 * 1024 * 1024) return badRequest("Photo trop lourde (8 Mo au plus).");
  }

  const auteur = auteurPublic(user.name || quote.client || "");
  const maintenant = new Date().toISOString();
  const duChantier = (db.reserves || []).filter((x) => x.projectId === chantier.id);
  // Ouvrages du chantier seulement (jamais un identifiant venu d'ailleurs).
  const taskIds = String(form.get("taskIds") || "").split(",").map((x) => x.trim()).filter(Boolean);
  const taches = (db.tasks || []).filter((t) => taskIds.includes(t.id) && t.projectId === chantier.id);
  const ouvrages = taches.map((t) => fixText(t.label || t.title || t.name || "Ouvrage"));
  const type = String(form.get("type") || "autre");
  const reserve = reserveDuClient({
    chantier,
    reservesDuChantier: duChantier,
    titre,
    lieu: fixText(String(form.get("lieu") || "")),
    type,
    ouvrages,
    auteur,
    pendantTravaux: possible.pendantTravaux,
    maintenant
  });

  if (file && typeof file !== "string" && file.size > 0) {
    const id = randomUUID();
    const path = `chantier-photos/${chantier.user_id}/${chantier.id}/${id}.${TYPES[file.type]}`;
    const { error } = await getSupabaseAdmin().storage.from(BUCKET_CHANTIER).upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false });
    if (error) return badRequest(`Photo non enregistrée : ${error.message}`, 500);
    db.chantierPhotos = [...(db.chantierPhotos || []), { id, userId: chantier.user_id, projectId: chantier.id, lot: "", taskId: "", reserveId: reserve.id, phase: "reserve", path, takenAt: maintenant, author: auteur, source: "client" }];
    reserve.photoId = id;
  }

  db.reserves = [...(db.reserves || []), reserve];
  addHistory(db, { userId: chantier.user_id, type: "chantier.reserve_client", label: `Problème signalé par le client : ${titre}`, entityId: chantier.id, entityType: "project", meta: { projectId: chantier.id, reserveId: reserve.id } });
  if (possible.pendantTravaux) {
    // L'entreprise est prévenue tout de suite, comme l'ancienne alerte.
    const { alert, notification, historique } = alerteChantier({
      companyUserId: chantier.user_id,
      senderName: fixText(user.name || String(user.email || "").split("@")[0] || "Client"),
      type,
      message: titre,
      projectId: chantier.id,
      projectTitle: fixText(chantier.reference || quote.project || quote.projectName || "Chantier"),
      quoteId: quote.id,
      taskIds: taches.map((t) => t.id),
      taskLabels: ouvrages,
      reserveId: reserve.id,
      maintenant
    });
    db.urgentAlerts = [alert, ...(db.urgentAlerts || [])];
    db.notifications = [notification, ...(db.notifications || [])];
    addHistory(db, historique);
  }
  await writeDb(db);
  return ok({ reserve: { numero: reserve.numero, titre, creeLe: maintenant, pendantTravaux: Boolean(possible.pendantTravaux) } }, 201);
}
