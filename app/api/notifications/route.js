import { ok, badRequest } from "../../../lib/http";
import { findScopedIndex, getUserScope, readDb, resolveUserId, scopedItems, writeDb } from "../../../lib/db";
import { getVerifiedPortalUserId } from "../../../lib/portal-session";
import { fixObjectText } from "../../../lib/text";
import { sendClientAccessEmail } from "../../../lib/mailer";
import { isEmail } from "../../../lib/validators";
import { findUserById } from "../../../lib/users";
import { categorieDe, estArchivee } from "../../../lib/notifications-pro";
import { notificationsVisibles } from "../../../lib/blocages";

// Notifications are read by both company/pro accounts (Supabase session) and
// particulier client-portal accounts (signed portal token, see
// lib/portal-session.js) — try the company scope first, then fall back to a
// verified portal identity so client accounts keep working.
async function resolveRequesterId(request, body, db) {
  const companyScope = body ? await resolveUserId(request, body, db) : await getUserScope(request, db);
  if (companyScope) return companyScope;
  return await getVerifiedPortalUserId(request, body);
}

function normalizeNotification(notification) {
  return {
    ...fixObjectText(notification),
    read: Boolean(notification.read),
    // Archivée à la main, ou automatiquement après 30 jours (PRO-23).
    archived: estArchivee(notification),
    categorie: categorieDe(notification.type)
  };
}

// A company/entreprise account must only see notifications addressed to itself.
// Worker- and client-audience notifications share the company's userId for
// multi-tenant scoping, so without this filter they'd leak into the owner's
// own notification center even though they were sent BY that owner, not TO them.
async function isCompanyAccount(db, requesterId) {
  const user = await findUserById(db, requesterId);
  return !user || user.accountType !== "particulier";
}

async function forRequester(items, db, requesterId) {
  // Particulier : rien des entreprises qu'il a bloquées (lib/blocages.js).
  if (!(await isCompanyAccount(db, requesterId))) return notificationsVisibles(db, requesterId, items);
  return items.filter((n) => n.audience !== "worker" && n.accountType !== "particulier");
}

export async function GET(request) {
  const db = await readDb();
  const userId = await resolveRequesterId(request, null, db);
  const items = await forRequester(scopedItems(db.notifications, userId), db, userId);
  return ok({ notifications: items.map(normalizeNotification) });
}

export async function PATCH(request) {
  const body = await request.json();
  const db = await readDb();
  const userId = await resolveRequesterId(request, body, db);
  const now = new Date().toISOString();

  if (body.action === "read-all") {
    const items = await forRequester(scopedItems(db.notifications, userId), db, userId);
    items.forEach((n) => { n.read = true; n.updatedAt = now; });
    await writeDb(db);
    return ok({ updated: true });
  }

  const index = findScopedIndex(db.notifications, body.id, userId);
  if (index === -1) return ok({ error: "Notification introuvable." }, 404);

  const notification = db.notifications[index];

  if (body.action === "resend-email") {
    const meta = notification.meta || {};
    const email = body.email || meta.email;
    if (!email) return badRequest("Aucune adresse email disponible pour ce destinataire.");
    const emailError = isEmail(email);
    if (emailError) return badRequest(emailError);
    // Le mot de passe provisoire n'est plus gardé dans la notification
    // (lot A1) : sans lui, l'e-mail renvoie vers « Mot de passe oublié ».
    const { ok: sent, error: mailError } = await sendClientAccessEmail({
      email,
      identifier: meta.portalIdentifier,
      password: meta.password || "",
      loginUrl: meta.loginUrl,
      quoteNumber: meta.quoteNumber,
      existingAccount: !meta.password
    });
    if (!sent) return badRequest(`Envoi impossible: ${mailError || "erreur inconnue"}`, 502);
    return ok({ sent: true });
  }

  if (body.action === "read")    { notification.read = true;  notification.updatedAt = now; }
  if (body.action === "unread")  { notification.read = false; notification.updatedAt = now; }
  if (body.action === "archive") { notification.archived = true; notification.read = true; notification.updatedAt = now; }
  if (body.action === "unarchive") { notification.archived = false; notification.updatedAt = now; }
  if (body.action === "delete")  {
    db.notifications.splice(index, 1);
    await writeDb(db);
    return ok({ deleted: true });
  }

  db.notifications[index] = notification;
  await writeDb(db);
  return ok({ notification: normalizeNotification(notification) });
}
