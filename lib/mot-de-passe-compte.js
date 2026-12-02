// Un seul compte, un seul mot de passe (audit du 1er déc. 2026, n° 23, lot E).
//
// Un particulier peut avoir deux fiches : son compte de l'app (Supabase
// Auth) et son espace sur le site (lib/particulier-users.js), reliées par
// `supabaseUserId` (lib/lien-compte-app.js). Avant, chacune avait son mot de
// passe : celui de l'app ne marchait pas sur le site, et Profil › Mot de
// passe de l'app changeait celui du site.
//
// Règle retenue :
// - compte relié : le mot de passe de référence est celui de Supabase. Le
//   site l'accepte à la connexion, et tout changement (Profil de l'app ou du
//   site, « mot de passe oublié » de l'un ou de l'autre) est écrit des deux
//   côtés ;
// - compte du site seul (code, signature d'un devis) : son mot de passe
//   reste celui du site, l'app l'accepte aussi (repli de la connexion).
// À chaque changement, les autres sessions sont fermées (maquette PRO-00.1) :
// version du portail (lib/portal-session.js) et sessions Supabase.
//
// Logique pure, accès à Supabase passé en paramètre (testé sans réseau).

import { hashPassword, verifyHashedPassword } from "./password-hash.js";
import { revoquerSessionsPortail } from "./portal-session.js";

/** Le mot de passe local du site est-il celui-ci ? (sans rogner) */
export function motDePasseLocalValide(user, motDePasse) {
  if (!user || !motDePasse) return false;
  if (user.passwordHash && user.passwordSalt) return verifyHashedPassword(motDePasse, user.passwordSalt, user.passwordHash);
  return Boolean(user.password) && user.password === motDePasse;
}

/** Le compte a-t-il un mot de passe à redemander avant d'en changer ? */
export async function aUnMotDePasse(user, { supabaseAUnMotDePasse = async () => false } = {}) {
  if (!user) return false;
  if ((user.passwordHash && user.passwordSalt) || user.password) return true;
  return Boolean(user.supabaseUserId) && Boolean(await supabaseAUnMotDePasse(user.supabaseUserId));
}

/**
 * Mot de passe du compte : celui du site, ou, pour un compte relié, celui de
 * l'app (Supabase). Le mot de passe saisi est essayé tel quel, puis rogné
 * (les anciens écrans rognaient avant d'enregistrer).
 */
export async function motDePasseCompteValide(user, motDePasse, { verifierSupabase = async () => false } = {}) {
  const brut = String(motDePasse || "");
  const essais = [...new Set([brut, brut.trim()])].filter(Boolean);
  for (const essai of essais) if (motDePasseLocalValide(user, essai)) return true;
  if (user?.supabaseUserId) {
    for (const essai of essais) if (await verifierSupabase(user.supabaseUserId, essai)) return true;
  }
  return false;
}

/**
 * Écrit le nouveau mot de passe sur le compte du site et, s'il est relié,
 * sur le compte de l'app ; ferme toutes les sessions du portail. Le compte
 * est modifié sur place : l'appelant l'enregistre, puis rouvre une session
 * pour l'appareil courant. `majSupabase` lève en cas d'échec : rien n'est
 * alors changé sur le site.
 */
export async function appliquerNouveauMotDePasse(user, nouveau, { majSupabase = async () => {} } = {}) {
  if (user.supabaseUserId) await majSupabase(user.supabaseUserId, nouveau);
  const { salt, hash } = hashPassword(nouveau);
  user.passwordHash = hash;
  user.passwordSalt = salt;
  delete user.password;
  revoquerSessionsPortail(user);
  return user;
}

/** Comptes du site reliés à ce compte de l'app. */
export function comptesSiteRelies(users = [], supabaseUserId = "") {
  if (!supabaseUserId) return [];
  return users.filter((u) => u && u.accountType === "particulier" && u.supabaseUserId === supabaseUserId);
}

/** Le mot de passe de l'app vient de changer : même mot de passe sur le site. */
export function recopierSurLeSite(users, supabaseUserId, nouveau) {
  const relies = comptesSiteRelies(users, supabaseUserId);
  for (const u of relies) {
    const { salt, hash } = hashPassword(nouveau);
    u.passwordHash = hash;
    u.passwordSalt = salt;
    delete u.password;
    revoquerSessionsPortail(u);
  }
  return relies.length;
}

// ── Accès réel à Supabase (serveur seulement) ──────────────────────────────

/** Accès Supabase réel ; `admin` = client service, `anon` = client public. */
export function accesSupabaseMotDePasse(admin, anon) {
  async function email(id) {
    const { data } = await admin.auth.admin.getUserById(id);
    return data?.user || null;
  }
  return {
    async supabaseAUnMotDePasse(id) {
      try {
        const u = await email(id);
        return Boolean(u?.identities?.some((i) => i.provider === "email") || u?.app_metadata?.providers?.includes?.("email"));
      } catch {
        return false;
      }
    },
    async verifierSupabase(id, motDePasse) {
      try {
        const u = await email(id);
        if (!u?.email) return false;
        const { data, error } = await anon.auth.signInWithPassword({ email: u.email, password: motDePasse });
        if (error || !data?.session) return false;
        // Session ouverte seulement pour vérifier : refermée tout de suite.
        try { await admin.auth.admin.signOut(data.session.access_token, "local"); } catch { /* sans gravité */ }
        return true;
      } catch {
        return false;
      }
    },
    async majSupabase(id, motDePasse) {
      const { error } = await admin.auth.admin.updateUserById(id, { password: motDePasse });
      if (error) throw new Error(error.message || "Mot de passe de l'app non modifié.");
      // Les sessions de l'app sont fermées (autres appareils, maquette
      // PRO-00.1) : une session ouverte avec le nouveau mot de passe sert à
      // toutes les révoquer.
      try {
        const u = await email(id);
        const { data } = await anon.auth.signInWithPassword({ email: u.email, password: motDePasse });
        if (data?.session) await admin.auth.admin.signOut(data.session.access_token, "global");
      } catch { /* le mot de passe est changé ; les sessions expirent d'elles-mêmes */ }
    },
  };
}
