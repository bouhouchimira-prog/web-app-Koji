// lancement-remise-a-zero.mjs
//
// Jour du lancement : efface les chantiers de test du Radar et repart de 0
// (détail de ce qui part et de ce qui reste : lib/lancement-remise-a-zero.js).
//
// Usage :
//   node --env-file=.env.local scripts/lancement-remise-a-zero.mjs
//       → À BLANC : montre ce qui serait effacé, n'écrit rien.
//   node --env-file=.env.local scripts/lancement-remise-a-zero.mjs --executer --confirmer=REMISE-A-ZERO
//       → sauvegarde complète d'abord (dossier koji-sauvegardes du compte
//         Windows, ou --sauvegarde=<dossier>), puis efface.
//
// L'écriture ne passe que si personne n'a écrit dans la base entre la
// lecture et l'écriture (même verrou de version que lib/db.js) ; sinon rien
// n'est effacé et il suffit de relancer.

import { createClient } from "@supabase/supabase-js";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { planRemiseAZero } from "../lib/lancement-remise-a-zero.js";

const args = process.argv.slice(2);
const executer = args.includes("--executer");
const confirme = args.includes("--confirmer=REMISE-A-ZERO");
const dossier = (args.find((a) => a.startsWith("--sauvegarde=")) || "").slice("--sauvegarde=".length) || path.join(os.homedir(), "koji-sauvegardes");

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("NEXT_PUBLIC_SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY requis (node --env-file=.env.local ...)");
  process.exit(1);
}
if (executer && !confirme) {
  console.error("Pour effacer pour de vrai, ajoutez --confirmer=REMISE-A-ZERO. Rien n'a été effacé.");
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });

const { data: etat, error: erreurEtat } = await supabase.from("koji_web_state").select("data, version").eq("id", 1).maybeSingle();
if (erreurEtat || !etat) {
  console.error("Lecture de la base impossible :", erreurEtat?.message || "aucune ligne");
  process.exit(1);
}
const { data: brouillons, error: erreurBrouillons } = await supabase.from("radar_offer_drafts").select("*");
if (erreurBrouillons) {
  console.error("Lecture des brouillons impossible :", erreurBrouillons.message);
  process.exit(1);
}
const { data: devis } = await supabase.from("quotes").select("id, web_extras");
const devisRadar = (devis || []).filter((q) => String(q.web_extras?.chantierOffreId || "").trim()).length;

const { nouveau, effaces, alerte } = planRemiseAZero(etat.data);

console.log(`\n${executer ? "REMISE À ZÉRO" : "À BLANC (rien n'est effacé)"} · base version ${etat.version}\n`);
console.log("Sera effacé :");
for (const e of effaces) console.log(`  - ${String(e.n).padStart(4)}  ${e.libelle}`);
console.log(`  - ${String(brouillons.length).padStart(4)}  brouillons de chantier (table radar_offer_drafts)`);
if (!effaces.length && !brouillons.length) console.log("  (rien)");
console.log("\nGardé :");
console.log("  comptes, profils, KojiPages, devis, factures, avenants, chantiers des entreprises,");
console.log("  journaux d'amélioration de Koji (incidents du chat, précision des estimations).");
console.log(`  dont ${devisRadar} devis faits pour des chantiers du Radar : gardés, ils ne comptent toujours pas dans la limite.`);
console.log("\nÀ regarder avant de lancer :");
console.log(`  - jetons payés en argent réel : ${alerte.jetonsPayes.length}`);
for (const j of alerte.jetonsPayes) console.log(`      ${j.quantite} jeton(s), ${j.montantTtc} € TTC, le ${String(j.le).slice(0, 10)}, compte ${String(j.userId).slice(0, 8)}…`);
console.log(`  - places pionniers actives : ${alerte.pionniersActifs}`);
console.log(`  - photos jointes aux chantiers : ${alerte.photosChantiers} (les fichiers eux-mêmes ne sont pas supprimés)`);
console.log("  - les abonnements Stripe ne sont pas touchés.");

if (!executer) {
  console.log("\nRien n'a été effacé. Pour le faire : --executer --confirmer=REMISE-A-ZERO\n");
  process.exit(0);
}

// 1. Sauvegarde complète avant toute écriture.
mkdirSync(dossier, { recursive: true });
const horodatage = new Date().toISOString().replace(/[:.]/g, "-");
const fichier = path.join(dossier, `avant-lancement-${horodatage}.json`);
writeFileSync(fichier, JSON.stringify({ version: etat.version, data: etat.data, radar_offer_drafts: brouillons }), "utf8");
console.log(`\nSauvegarde : ${fichier}`);

// 2. Base JSON, avec le verrou de version.
const versionSuivante = etat.version + 1;
nouveau._version = versionSuivante;
const { data: ecrit, error: erreurEcriture } = await supabase
  .from("koji_web_state")
  .update({ data: nouveau, version: versionSuivante, updated_at: new Date().toISOString() })
  .eq("id", 1)
  .eq("version", etat.version)
  .select("version");
if (erreurEcriture || !ecrit?.length) {
  console.error("La base a changé pendant l'opération (ou l'écriture a échoué) : rien n'a été effacé. Relancez.", erreurEcriture?.message || "");
  process.exit(1);
}
console.log(`Base JSON nettoyée (version ${versionSuivante}).`);

// 3. Brouillons de chantier.
if (brouillons.length) {
  const { error } = await supabase.from("radar_offer_drafts").delete().in("id", brouillons.map((b) => b.id));
  if (error) {
    console.error("Brouillons non supprimés :", error.message, "(la base JSON, elle, est déjà nettoyée ; relancer ne fait que finir les brouillons)");
    process.exit(1);
  }
}
console.log(`Brouillons supprimés : ${brouillons.length}.`);
console.log("\nRemise à zéro terminée.\n");
