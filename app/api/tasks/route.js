import { badRequest, ok } from "../../../lib/http";
import { addHistory, findScopedIndex, getUserScope, readDb, resolveUserId, scopedItems, writeDb } from "../../../lib/db";
import { getVerifiedUserId } from "../../../lib/server-auth";
import { fixObjectText, fixText } from "../../../lib/text";
import { addWorkerNotification } from "../../../lib/worker-portal";
import { getSupabaseAdmin } from "../../../lib/supabase";
import { mapQuote } from "../../../lib/quote-mapping";
import { controleDemarrage } from "../../../lib/signature-lieu";

// « Lancer le chantier » (lot B, audit n° 19) : une tâche d'un devis ne se
// planifie pas pendant le délai de rétractation sans la demande expresse du
// client, ni sur un devis rétracté. Message d'erreur, ou "".
async function demarrageRefuse(userId, quoteId, debut) {
  if (!quoteId || !debut) return "";
  try {
    const { data: row } = await getSupabaseAdmin().from("quotes").select("*").eq("id", quoteId).eq("user_id", userId).maybeSingle();
    if (!row) return "";
    const controle = controleDemarrage(mapQuote(row), debut);
    return controle.ok ? "" : controle.message;
  } catch {
    return "";
  }
}

function normalizeTask(task) {
  return {
    ...fixObjectText(task),
    quantity: Number(task.quantity || 0),
    durationHours: Number(task.durationHours || 0)
  };
}

function notifyAssignedWorkers(db, task, workers) {
  workers.forEach((worker) => {
    addWorkerNotification(db, {
      userId: task.userId,
      workerId: worker.id,
      projectId: task.projectId || "",
      taskId: task.id,
      type: "worker.assignment",
      title: "Nouvelle affectation",
      message: `${task.project || "Chantier"} - ${task.label}`,
    });
  });
}

export async function GET(request) {
  const db = await readDb();
  const userId = await getUserScope(request, db);
  return ok({ tasks: scopedItems(db.tasks, userId).map(normalizeTask) });
}

export async function POST(request) {
  const body = await request.json();
  const db = await readDb();
  const userId = await getVerifiedUserId(request, body);
  if (!userId) return badRequest("Session expirée. Reconnectez-vous.", 401);
  const refus = await demarrageRefuse(userId, body.quoteId, body.startDate || body.dueDate);
  if (refus) return badRequest(refus, 409);
  const task = {
    id: `t-${Date.now()}`,
    userId,
    label: fixText(body.label || "Nouvelle tache"),
    project: fixText(body.project || "Chantier"),
    projectId: body.projectId || "",
    room: fixText(body.room || "Piece"),
    dueDate: body.dueDate || new Date().toISOString().slice(0, 10),
    startDate: body.startDate || body.dueDate || "",
    endDate: body.endDate || "",
    startTime: body.startTime || "",
    endTime: body.endTime || "",
    location: fixText(body.location || ""),
    durationHours: Number(body.durationHours || 1),
    estimatedHours: Number(body.estimatedHours || body.durationHours || 1),
    assignedTo: fixText(body.assignedTo || "Equipe"),
    workerIds: Array.isArray(body.workerIds) ? body.workerIds : [],
    participantType: body.participantType || "Ouvriers",
    quoteId: body.quoteId || "",
    quoteItemId: body.quoteItemId || "",
    code: fixText(body.code || ""),
    unit: fixText(body.unit || ""),
    quantity: Number(body.quantity || 0),
    supplyNeeds: Array.isArray(body.supplyNeeds) ? fixObjectText(body.supplyNeeds) : [],
    subWorks: Array.isArray(body.subWorks) ? fixObjectText(body.subWorks) : [],
    status: body.status || "À faire",
    done: false,
    createdAt: new Date().toISOString()
  };
  db.tasks.unshift(task);
  // Scope par userId avant de matcher les ids fournis par le client — sans
  // ca, une entreprise pouvait passer l'id d'un travailleur d'une AUTRE
  // entreprise et le faire apparaitre affecte/notifie sur sa propre tache.
  const assignedWorkers = db.workers.filter((worker) => worker.userId === userId && task.workerIds.includes(worker.id));
  if (assignedWorkers.length) {
    task.assignedTo = fixText(assignedWorkers.map((worker) => worker.name).join(", "));
    task.notifiedAt = new Date().toISOString();
    notifyAssignedWorkers(db, task, assignedWorkers);
  }
  addHistory(db, {
    userId,
    type: "task.created",
    label: `Tache ajoutee: ${task.label}`,
    entityId: task.id,
    entityType: "task"
  });
  await writeDb(db);
  return ok({ task: normalizeTask(task) }, 201);
}

export async function PATCH(request) {
  const body = await request.json();
  const db = await readDb();
  const userId = await resolveUserId(request, body, db);
  const index = findScopedIndex(db.tasks, body.id, userId);
  if (index === -1) return ok({ error: "Tache introuvable." }, 404);

  const task = db.tasks[index];
  if (body.action !== "delete" && body.startDate && body.startDate !== task.startDate) {
    const refus = await demarrageRefuse(task.userId || userId, body.quoteId || task.quoteId, body.startDate);
    if (refus) return badRequest(refus, 409);
  }
  if (body.action === "delete") {
    db.tasks.splice(index, 1);
    addHistory(db, {
      userId: task.userId || userId,
      type: "task.deleted",
      label: `Tache supprimee: ${task.label}`,
      entityId: task.id,
      entityType: "task"
    });
    await writeDb(db);
    return ok({ task: { ...task, deleted: true } });
  }
  if (body.action === "toggle") {
    task.done = !task.done;
    task.status = task.done ? "Terminee" : "À faire";
    task.pendingValidation = false;
    if (task.done) {
      task.validatedAt = new Date().toISOString();
      task.validatedBy = "patron";
    }
  } else if (body.action === "bloquer") {
    // Tâche bloquée (livraison, réserve…), maquette PRO-02.7 : remonte sur
    // l'accueil et dans la liste des chantiers.
    const raison = fixText(String(body.raison || "").trim().slice(0, 200));
    if (!raison) return badRequest("Dites ce qui bloque la tâche.");
    task.bloquant = { raison, depuis: new Date().toISOString() };
  } else if (body.action === "debloquer") {
    task.bloquant = null;
  } else if (body.action === "validate") {
    task.done = true;
    task.pendingValidation = false;
    task.status = "Terminee";
    task.validatedAt = new Date().toISOString();
    task.validatedBy = "patron";
  } else if (body.action === "assign") {
    const workerIds = Array.isArray(body.workerIds) ? body.workerIds : [];
    const workers = db.workers.filter((worker) => worker.userId === userId && workerIds.includes(worker.id));
    const previousWorkerIds = new Set(Array.isArray(task.workerIds) ? task.workerIds : []);
    task.workerIds = workerIds;
    task.assignedTo = fixText(workers.map((worker) => worker.name).join(", ") || task.assignedTo || "Equipe");
    task.participantType = fixText(body.participantType || task.participantType || "Ouvriers");
    if (Object.prototype.hasOwnProperty.call(body, "startDate")) task.startDate = body.startDate;
    if (Object.prototype.hasOwnProperty.call(body, "endDate")) task.endDate = body.endDate;
    if (Object.prototype.hasOwnProperty.call(body, "dueDate")) task.dueDate = body.dueDate;
    if (Object.prototype.hasOwnProperty.call(body, "startTime")) task.startTime = body.startTime;
    if (Object.prototype.hasOwnProperty.call(body, "endTime")) task.endTime = body.endTime;
    if (Object.prototype.hasOwnProperty.call(body, "location")) task.location = fixText(body.location);
    if (Object.prototype.hasOwnProperty.call(body, "supplyNeeds")) task.supplyNeeds = Array.isArray(body.supplyNeeds) ? fixObjectText(body.supplyNeeds) : [];
    if (Object.prototype.hasOwnProperty.call(body, "subWorks")) task.subWorks = Array.isArray(body.subWorks) ? fixObjectText(body.subWorks) : [];
    task.status = "Planifiee";
    task.notifiedAt = new Date().toISOString();
    notifyAssignedWorkers(db, task, workers.filter((worker) => !previousWorkerIds.has(worker.id)));
  } else {
    const allowed = ["label", "project", "projectId", "room", "dueDate", "startDate", "endDate", "startTime", "endTime", "location", "durationHours", "estimatedHours", "assignedTo", "workerIds", "participantType", "status", "done", "pendingValidation", "quoteId", "quoteItemId", "code", "unit", "quantity", "supplyNeeds", "subWorks"];
    for (const key of allowed) {
      if (Object.prototype.hasOwnProperty.call(body, key)) {
        task[key] = key === "durationHours" || key === "estimatedHours" || key === "quantity" ? Number(body[key] || 0) : key === "done" || key === "pendingValidation" ? Boolean(body[key]) : fixObjectText(body[key]);
      }
    }
  }
  task.updatedAt = new Date().toISOString();
  db.tasks[index] = task;
  addHistory(db, {
    userId: task.userId || userId,
    type: body.action === "assign" ? "task.assigned" : task.done ? "task.done" : "task.updated",
    label: body.action === "assign" ? `Tache affectee: ${task.label}` : task.done ? `Tache terminee: ${task.label}` : `Tache mise a jour: ${task.label}`,
    entityId: task.id,
    entityType: "task"
  });
  await writeDb(db);
  return ok({ task: normalizeTask(task) });
}
