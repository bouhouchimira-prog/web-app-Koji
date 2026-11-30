// Limite d'appels à l'IA par utilisateur (revue du 30 nov. 2026 : aucune
// limite sur l'assistant du Radar ni sur le chiffrage interne). Fenêtre
// glissante en mémoire, par instance du serveur : elle n'est pas étanche
// entre plusieurs instances, mais arrête une boucle qui s'emballe ou un abus
// simple sans écrire en base à chaque message. Un quota journalier strict
// demanderait une table dédiée.

export const LIMITE_IA = { appels: 30, fenetreMs: 10 * 60 * 1000 };

/** Crée un limiteur ; `autoriser(cle)` renvoie { ok, reessayerDansS }. */
export function creerLimiteur({ appels = LIMITE_IA.appels, fenetreMs = LIMITE_IA.fenetreMs, maintenant = () => Date.now() } = {}) {
  const traces = new Map();
  return {
    autoriser(cle) {
      const t = maintenant();
      const recents = (traces.get(cle) || []).filter((x) => t - x < fenetreMs);
      if (recents.length >= appels) {
        traces.set(cle, recents);
        return { ok: false, reessayerDansS: Math.ceil((fenetreMs - (t - recents[0])) / 1000) };
      }
      recents.push(t);
      traces.set(cle, recents);
      // Ménage : la carte ne grossit pas sans fin.
      if (traces.size > 5000) for (const [k, v] of traces) if (!v.some((x) => t - x < fenetreMs)) traces.delete(k);
      return { ok: true, reessayerDansS: 0 };
    }
  };
}

export const limiteurIA = creerLimiteur();

export const messageLimiteIA = (s) =>
  `Beaucoup de messages en peu de temps : réessayez dans ${Math.max(1, Math.ceil(s / 60))} min.`;

/** Historique envoyé à l'IA : 60 derniers messages, 4 000 caractères chacun. */
export function historiqueBorne(turns = [], { max = 60, caracteres = 4000 } = {}) {
  return (Array.isArray(turns) ? turns : [])
    .slice(-max)
    .map((t) => (t && typeof t.text === "string" ? { ...t, text: t.text.slice(0, caracteres) } : t));
}
