// Déconnexion complète du navigateur (audit du 1er déc. 2026, n° 27).
//
// Les cookies de session sont effacés par /api/auth/logout, mais la connexion
// Google ou Apple laisse aussi une session Supabase dans le stockage du
// navigateur (lib/supabase-browser.js, persistSession). Elle restait après la
// déconnexion : rouvrir /auth/google/callback?profile=particulier reconnectait
// la personne précédente, un vrai problème sur un poste partagé.
//
// Pas de dépendance ici (testé dans tests/unit/deconnexion-navigateur.test.js).

// Clés posées par supabase-js : sb-<projet>-auth-token et, pendant l'aller-
// retour Google, sb-<projet>-auth-token-code-verifier.
const CLE_SUPABASE = /^sb-.+-auth-token(-code-verifier)?$/;

export function clesSessionSupabase(storage) {
  const cles = [];
  if (!storage) return cles;
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const cle = storage.key(i);
      if (cle && CLE_SUPABASE.test(cle)) cles.push(cle);
    }
  } catch {
    // Stockage indisponible (navigation privée, bloqué).
  }
  return cles;
}

/** Efface la session Supabase gardée par le navigateur, sans appel réseau. */
export function oublierSessionSupabase(storage) {
  for (const cle of clesSessionSupabase(storage)) {
    try { storage.removeItem(cle); } catch { /* stockage indisponible */ }
  }
}

/**
 * Déconnexion d'un particulier (Koji) : profil affiché, session Supabase du
 * navigateur et cookies du site. Attendue avant de changer de page, pour que
 * la page de connexion ne retrouve rien.
 */
// { partout: true } : toutes les sessions du compte sont fermées (autres
// navigateurs, autres téléphones), pas seulement celle-ci (lot E, n° 29).
export async function deconnecterNavigateur({ partout = false } = {}) {
  if (typeof window === "undefined") return;
  let storage = null;
  try { storage = window.localStorage; } catch { /* stockage indisponible */ }
  try { storage?.removeItem("koji-user"); } catch { /* idem */ }
  oublierSessionSupabase(storage);
  try {
    await fetch("/api/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ partout }) });
  } catch {
    // Hors ligne : les cookies expireront d'eux-mêmes ; rien d'autre à faire.
  }
}
