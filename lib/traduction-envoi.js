// Message écrit par l'artisan dans sa langue (maquette PRO-15.1) : traduit
// en français avant l'envoi, le texte d'origine et sa langue partent avec
// lui. Le client lit « traduit du portugais · voir l'original » (CLI-03,
// lib/traduction-messages.js). Même envoi que Messages (app/messages) et
// l'app Koji Pro. Sans langue réglée, ou si la traduction échoue, le texte
// part tel quel.
//
// `traduire(corps)` : appel de /api/traduire, injecté (testé sans réseau).
export async function corpsTraduit(texte, langue, traduire) {
  const t = String(texte || "").trim();
  if (!t || !langue?.langue || langue.langue === "fr" || langue.sortant === false || typeof traduire !== "function") return { message: t };
  try {
    const x = await traduire({ textes: [t], vers: "fr", depuis: langue.langue, genre: "message" });
    const fr = String(x?.traductions?.[0] || "").trim();
    if (!fr || fr === t) return { message: t };
    return { message: fr, original: t, langueOriginale: langue.langue };
  } catch {
    return { message: t };
  }
}
