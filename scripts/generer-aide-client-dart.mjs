// Copie de la FAQ du particulier (lib/aide-client.js) pour l'app Koji :
// une seule source, le site et l'app disent la même chose (lot D, audit G2).
// À relancer après chaque changement de lib/aide-client.js :
//   node scripts/generer-aide-client-dart.mjs
// tests/unit/assistant-ia-lot-d.test.js échoue si la copie n'est plus à jour.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { THEMES_AIDE } from "../lib/aide-client.js";

export const CHEMIN_DART = "mobile/lib/apps/client/aide_client_faq.g.dart";

// Chaîne Dart entre guillemets doubles : échappements JSON, plus le « $ ».
const chaine = (t) => JSON.stringify(String(t ?? "")).replace(/\$/g, "\\$");

export function codeDart(themes = THEMES_AIDE) {
  const lignes = [
    "// GÉNÉRÉ par scripts/generer-aide-client-dart.mjs depuis lib/aide-client.js.",
    "// Ne pas modifier à la main : changer lib/aide-client.js puis relancer",
    "// « node scripts/generer-aide-client-dart.mjs ».",
    "",
    "/// Une question de l'aide : réponse courte et page où aller (route de l'app).",
    "typedef AideQuestion = ({String question, String reponse, String lienLibelle, String lienApp});",
    "",
    "/// Un thème de l'aide (maquette CLI-06).",
    "typedef AideTheme = ({String titre, List<AideQuestion> questions});",
    "",
    "const List<AideTheme> themesAide = [",
  ];
  for (const theme of themes) {
    lignes.push("  (");
    lignes.push(`    titre: ${chaine(theme.titre)},`);
    lignes.push("    questions: [");
    for (const x of theme.questions) {
      lignes.push("      (");
      lignes.push(`        question: ${chaine(x.question)},`);
      lignes.push(`        reponse: ${chaine(x.reponse)},`);
      lignes.push(`        lienLibelle: ${chaine(x.lien?.libelle || "")},`);
      lignes.push(`        lienApp: ${chaine(x.lien?.app || "")},`);
      lignes.push("      ),");
    }
    lignes.push("    ],");
    lignes.push("  ),");
  }
  lignes.push("];", "");
  return lignes.join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  fs.writeFileSync(path.join(racine, CHEMIN_DART), codeDart(), "utf8");
  console.log(`Écrit : ${CHEMIN_DART}`);
}
