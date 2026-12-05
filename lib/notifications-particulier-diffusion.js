import { contenuPush, donneesPush, emailNotification, envoisAPreparer } from "./notifications-particulier-envoi.js";
import { idPushParticulier } from "./lien-compte-app.js";

// Koji Client · notifications hors de l'app (CLI-04, CLI-06), côté serveur.
// Point de passage unique de toutes les notifications du particulier :
// lib/db.js l'appelle à chaque écriture de la base, comme les e-mails des
// notifications Koji Pro (lib/compte-serveur.js). Avant l'écriture, les
// notifications toutes neuves sont marquées (`horsKoji`, pour ne partir
// qu'une fois) ; après l'écriture réussie, le push et l'e-mail partent en
// arrière-plan (after() de Next) : ils ne retardent ni ne font échouer la
// requête. Les urgences gardent leur propre envoi (lib/urgences-serveur.js).

const SITE = () => process.env.NEXT_PUBLIC_SITE_URL || "https://getkoji.io";

/** Avant l'écriture : envois à faire, notifications marquées. */
export function preparerEnvoisParticulier(db, maintenant = new Date().toISOString()) {
  try {
    return envoisAPreparer(db, maintenant);
  } catch (err) {
    console.warn("[notifications-particulier] préparation impossible :", err?.message || err);
    return [];
  }
}

async function envoyer({ notification: n, user, prefs, push, email }, users) {
  if (push) {
    const { envoyerPush } = await import("./push-serveur.js");
    const { titre, texte } = contenuPush(n, prefs);
    // Le téléphone est enregistré sous le compte de l'app (T-55).
    await envoyerPush(idPushParticulier(users, n.userId), titre, texte, donneesPush(n));
  }
  if (email && user?.email) {
    const { sendParticulierNotificationEmail } = await import("./mailer.js");
    const r = await sendParticulierNotificationEmail({ to: String(user.email).trim(), ...emailNotification(n, user, { site: SITE() }) });
    if (r && r.ok === false) console.warn("[notifications-particulier] e-mail non envoyé :", r.error);
  }
}

/** Après l'écriture réussie : envoie en arrière-plan (la requête n'attend
 *  pas les envois), sans jamais lever. */
export async function lancerEnvoisParticulier(envois = [], users = []) {
  if (!envois.length) return;
  const liste = Array.isArray(users) ? users : [];
  const tache = async () => {
    const resultats = await Promise.allSettled(envois.map((e) => envoyer(e, liste)));
    for (const r of resultats) if (r.status === "rejected") console.warn("[notifications-particulier] envoi impossible :", r.reason?.message || r.reason);
  };
  try {
    // Import à la demande : hors de Next (tests), « next/server » n'est pas
    // chargeable tel quel ; l'envoi part alors directement.
    const { after } = await import("next/server");
    after(tache);
  } catch {
    // Hors d'une requête (script, tâche) : envoi direct, sans attendre.
    tache().catch(() => {});
  }
}
