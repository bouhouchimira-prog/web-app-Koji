// Koji Client, dans le navigateur : le compte connecté (audit du 1er déc.
// 2026, n° 6). « koji-user » (localStorage) n'est qu'une copie d'affichage :
// vide (autre onglet, stockage effacé, connexion par l'app ou par un lien),
// il ne veut pas dire « déconnecté » tant que le cookie de session est
// valable. On demande alors le profil au site et on remet la copie ; seul
// un refus du site (401) vaut déconnexion.

export function compteGarde() {
  if (typeof window === "undefined") return null;
  try { return JSON.parse(window.localStorage.getItem("koji-user") || "null"); } catch { return null; }
}

function garder(user) {
  try { window.localStorage.setItem("koji-user", JSON.stringify(user)); } catch { /* stockage indisponible : l'affichage s'en passe */ }
}

// [lire] : fetch, remplacé dans les tests. Renvoie le compte, ou null si
// la session est absente ou refusée.
export async function compteClient({ lire = (url, opt) => fetch(url, opt) } = {}) {
  const garde = compteGarde();
  if (garde?.id) return garde;
  try {
    const r = await lire("/api/client/profile", { credentials: "same-origin", cache: "no-store" });
    if (!r.ok) return null;
    const data = await r.json().catch(() => ({}));
    const user = data?.user;
    if (!user?.id) return null;
    if (typeof window !== "undefined") garder(user);
    return user;
  } catch {
    return null;
  }
}
