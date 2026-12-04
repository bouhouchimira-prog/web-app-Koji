import { timingSafeEqual } from "node:crypto";
import { tachesDuMatin } from "../../../../lib/compte-serveur";
import { ok } from "../../../../lib/http";
import { readDb, writeDb } from "../../../../lib/db";
import { passerRelancesServeur } from "../../../../lib/relances-serveur";
import { passerAcomptesProgrammesServeur, passerRelancesDevisServeur } from "../../../../lib/devis-auto-serveur";
import { passerExpirationsDevisServeur } from "../../../../lib/expiration-devis-serveur";
import { passerAlertesPlace, passerJetonsRendus } from "../../../../lib/radar-suivi";
import { passerDemandesSansReponse } from "../../../../lib/kojipage-radar-serveur";
import { cloturerEncheres } from "../../../../lib/radar-enchere-serveur";

// Tâche quotidienne (Vercel Cron, vercel.json) : relances automatiques des
// factures échues (maquette PRO-06.2), acomptes programmés et relances de
// devis (lot B). Refusée sans CRON_SECRET.
export const dynamic = "force-dynamic";

function autorise(request) {
  const secret = process.env.CRON_SECRET || "";
  if (!secret) return false;
  const recu = Buffer.from(request.headers.get("authorization") || "");
  const attendu = Buffer.from(`Bearer ${secret}`);
  return recu.length === attendu.length && timingSafeEqual(recu, attendu);
}

export async function GET(request) {
  if (!autorise(request)) return new Response("Non autorisé", { status: 401 });
  const db = await readDb();
  const fait = await passerRelancesServeur(db);
  // Tâches du matin (PRO-15.4) : e-mails mis en attente pendant le silence,
  // documents qui expirent, résumé du lundi.
  const matin = await tachesDuMatin(db).catch(() => ({ differes: 0, documents: 0, resumes: 0, erreur: true }));
  // Lot B : factures d'acompte programmées (PRO-03.4/03.7) et relance des
  // devis sans réponse à J+7 (PRO-03.3), pour les comptes qui l'ont activée.
  const acomptes = await passerAcomptesProgrammesServeur(db).catch(() => ({ envoyees: [], annulees: [], erreurs: ["passe"] }));
  const devis = await passerRelancesDevisServeur(db).catch(() => ({ envoyees: [], erreurs: ["passe"] }));
  // Koji Client (audit du 1er déc., n° 45) : « Votre devis expire bientôt ».
  const expirations = await passerExpirationsDevisServeur(db).catch(() => ({ prevenus: [], erreurs: ["passe"] }));
  // Radar (audit du 1er déc., lignes 40 et 59) : jetons rendus faute de
  // réponse ou à l'expiration du chantier, places libérées.
  const radar = { jetonsRendus: 0, placesLibres: 0, marquees: false };
  try {
    const avant = JSON.stringify((db.chantierPositionnements || []).map((p) => p.renduNotifieLe || "")) + JSON.stringify(db.radarAlertesPlace || []);
    radar.jetonsRendus = passerJetonsRendus(db).length;
    radar.placesLibres = passerAlertesPlace(db).length;
    radar.marquees = avant !== JSON.stringify((db.chantierPositionnements || []).map((p) => p.renduNotifieLe || "")) + JSON.stringify(db.radarAlertesPlace || []);
  } catch { /* la passe suivante reprendra */ }
  // KojiPage (note v3) : demande sans réponse depuis 48 h, Koji propose au
  // client le Radar ; c'est lui qui publie.
  let sansReponse = [];
  try { sansReponse = passerDemandesSansReponse(db); } catch { /* reprise demain */ }
  if (sansReponse.length) radar.marquees = true;
  // Enchères terminées (plus de 60 000 €) : clôturées aussi à la lecture du
  // Radar ; ce passage rattrape celles que personne n'a ouvertes.
  let encheres = [];
  try { encheres = cloturerEncheres(db); } catch { /* reprise demain */ }
  if (encheres.length) radar.marquees = true;
  if (fait.envoyees.length || fait.preparees.length || matin.differes || matin.documents || matin.resumes || acomptes.envoyees.length || acomptes.annulees.length || devis.envoyees.length || expirations.prevenus.length || radar.marquees) await writeDb(db);
  return ok({ envoyees: fait.envoyees.length, preparees: fait.preparees.length, erreurs: fait.erreurs.length, matin, acomptes: { envoyees: acomptes.envoyees.length, annulees: acomptes.annulees.length, erreurs: acomptes.erreurs.length }, devis: { relances: devis.envoyees.length, erreurs: devis.erreurs.length, expirations: expirations.prevenus.length }, radar: { jetonsRendus: radar.jetonsRendus, placesLibres: radar.placesLibres, demandesProposees: sansReponse.length, encheresCloses: encheres.length } });
}
