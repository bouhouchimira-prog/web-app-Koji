// Progression de l'assistant Koji (maquette PRO-13.5 « Étape 5 sur 6 »,
// audit F3) et questions restantes d'un brouillon (CLI-01 « 2 questions
// restent à répondre », audit 2 n° 2 et E2). Calculée sur les champs du
// brouillon, dans l'ordre que suit le prompt (lib/radar-chat-prompt.js) :
// travaux, détails, budget, infos pratiques, ville, puis le récapitulatif.
// Sans dépendance : lu par le serveur (radar-chat, Mes projets) et par la
// page du site.

export const TOTAL_ETAPES = 6;

const connu = (v) => (Array.isArray(v) ? v.length > 0 : v != null && String(v).trim() !== "");

const INFOS_PRATIQUES = ["etage", "ascenseur", "acces", "stationnement", "logementOccupe"];

// Groupes de questions avant le récapitulatif, avec leur test « fait ».
export const GROUPES_ETAPES = [
  { cle: "travaux", libelle: "vos travaux", fait: (d) => connu(d.metier) || connu(d.intro) || connu(d.rooms) || connu(d.travauxDetail) },
  {
    cle: "details",
    libelle: "les détails",
    fait: (d) => ["cotes", "cadragePrecisions", "travauxPrecisions", "equipements", "etat", "etatGeneral", "fournitures", "complements"].some((k) => connu(d[k]))
      || (Array.isArray(d.rooms) && d.rooms.some((r) => r && typeof r === "object" && connu(r.summary)))
  },
  // Un budget refusé (« je préfère ne pas le dire ») compte comme répondu.
  { cle: "budget", libelle: "votre budget", fait: (d) => connu(d.budget) },
  { cle: "pratique", libelle: "l'accès au chantier", fait: (d) => connu(d.logementOccupe) || INFOS_PRATIQUES.filter((k) => connu(d[k])).length >= 3 },
  { cle: "ville", libelle: "la ville", fait: (d) => connu(d.adresse) }
];

/**
 * { numero, total, libelle, restantes } : « Étape numero sur total ·
 * libelle ». `restantes` = groupes de questions pas encore couverts.
 * Un brouillon terminé est au récapitulatif (étape 6).
 */
export function etapeAssistant(data = {}, status = "en_cours") {
  const d = data && typeof data === "object" ? data : {};
  const faits = GROUPES_ETAPES.map((g) => Boolean(g.fait(d)));
  const restantes = faits.filter((f) => !f).length;
  if (status === "termine" || status === "publie") return { numero: TOTAL_ETAPES, total: TOTAL_ETAPES, libelle: "récapitulatif", restantes: 0 };
  const prochain = GROUPES_ETAPES[faits.indexOf(false)];
  // Le numéro suit le nombre de groupes couverts, jamais au-delà de 5
  // pendant le chat (le récapitulatif est la 6e étape).
  const numero = Math.min(TOTAL_ETAPES - 1, faits.filter(Boolean).length + 1);
  return { numero, total: TOTAL_ETAPES, libelle: prochain ? prochain.libelle : "dernières précisions", restantes };
}

/** « 2 questions restent à répondre » ; au moins une tant que le chat n'est pas fini. */
export function texteQuestionsRestantes(data = {}) {
  const n = Math.max(1, etapeAssistant(data).restantes);
  return n === 1 ? "1 question reste à répondre" : `${n} questions restent à répondre`;
}
