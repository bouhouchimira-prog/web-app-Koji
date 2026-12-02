"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getSupabaseBrowser } from "../../../../lib/supabase-browser";
import { oublierSessionSupabase } from "../../../../lib/deconnexion-navigateur";
import { lienConnexion } from "../../../../lib/liens-connexion";
import { CLE_CONSENTEMENT_SSO, CODE_CONSENTEMENT_REQUIS, accordSsoValide } from "../../../../lib/consentement-inscription";
import { CLE_RETOUR_SSO, cheminDeRetour } from "../../../../lib/retour-connexion";
import { ConsentementInscription } from "../../../../components/ConsentementInscription";

// Page de retour apres le redirect Google (voir SsoOptions dans
// app/login/page.jsx). Supabase a deja echange le code PKCE et pose la
// session dans le stockage local du navigateur des l'arrivee sur cette page
// (detectSessionInUrl: true) — il ne reste qu'a recuperer cette session et
// la transformer en cookies HttpOnly, exactement comme /api/auth/login le
// fait deja pour la connexion email/mot de passe.
//
// Deux profils possibles (30 sept, ?profile=entreprise|particulier dans
// redirectTo) : cote entreprise (Koji Pro), la session Supabase EST la
// session finale (/api/auth/google/finish). Cote particulier (Koji), les
// comptes ne vivent pas dans Supabase Auth — la session Supabase ne sert
// qu'a prouver l'email, /api/auth/google/finish-particulier retrouve ou
// cree le compte dans db.users et pose un jeton de portail a la place.
//
// Lot E (audit du 1er déc. 2026, n° 11 et 13) : un nouveau compte
// particulier exige l'accord aux conditions. Donné avant de partir (case de
// l'inscription), il est relu ici ; sinon la page affiche la case et
// l'information RGPD, puis termine. Après la connexion, la page demandée
// avant (lien reçu) s'ouvre.
function lireStockage(cle) {
  try { return window.sessionStorage.getItem(cle) || ""; } catch { return ""; }
}
function oublierStockage() {
  try {
    window.sessionStorage.removeItem(CLE_CONSENTEMENT_SSO);
    window.sessionStorage.removeItem(CLE_RETOUR_SSO);
  } catch { /* stockage indisponible */ }
}

function GoogleCallbackContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [error, setError] = useState("");
  const [accordDemande, setAccordDemande] = useState(false);
  const [coche, setCoche] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const annule = useRef(false);
  const profile = searchParams.get("profile") === "particulier" ? "particulier" : "entreprise";

  // Côté particulier, la session Supabase ne sert qu'à prouver l'adresse
  // (voir plus haut) : elle est fermée dès que le site a répondu, qu'il
  // ait accepté ou non. Sinon elle restait dans le navigateur et rouvrir
  // cette page reconnectait la personne précédente (audit du 1er déc.,
  // n° 27). Locale seulement : elle ne touche aucune autre session.
  const oublierSessionGoogle = useCallback(async () => {
    try { await getSupabaseBrowser().auth.signOut({ scope: "local" }); } catch { /* déjà fermée */ }
    try { oublierSessionSupabase(window.localStorage); } catch { /* stockage indisponible */ }
  }, []);

  const finish = useCallback(async (consentement) => {
    const supabase = getSupabaseBrowser();
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (annule.current) return;
    if (sessionError || !data.session) {
      setError("Connexion Google impossible. Réessayez depuis la page de connexion.");
      return;
    }
    try {
      const endpoint = profile === "particulier" ? "/api/auth/google/finish-particulier" : "/api/auth/google/finish";
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: data.session.access_token,
          refreshToken: data.session.refresh_token,
          ...(profile === "particulier" && consentement ? { consentement: true } : {})
        })
      });
      const body = await response.json().catch(() => ({}));
      // Nouveau compte sans accord : la session reste le temps de cocher.
      if (profile === "particulier" && body.code === CODE_CONSENTEMENT_REQUIS) {
        setAccordDemande(true);
        setEnvoi(false);
        return;
      }
      if (profile === "particulier") await oublierSessionGoogle();
      if (!response.ok) throw new Error(body.error || "Connexion impossible.");
      const retour = cheminDeRetour(lireStockage(CLE_RETOUR_SSO), profile === "particulier" ? "/client" : "/");
      oublierStockage();
      if (profile === "particulier") {
        window.localStorage.setItem("koji-user", JSON.stringify(body.account));
        router.push(retour);
      } else {
        window.localStorage.setItem("koji-user", JSON.stringify(body.user));
        router.push(retour);
      }
    } catch (err) {
      oublierStockage();
      if (!annule.current) setError(err.message || "Connexion impossible.");
    }
  }, [profile, router, oublierSessionGoogle]);

  useEffect(() => {
    annule.current = false;
    finish(accordSsoValide(lireStockage(CLE_CONSENTEMENT_SSO)));
    return () => { annule.current = true; };
  }, [finish]);

  async function abandonner() {
    oublierStockage();
    await oublierSessionGoogle();
    router.push(lienConnexion(profile));
  }

  return (
    <main className="auth-screen-v2">
      <section className="auth-panel-v2" style={{ width: "100%" }}>
        <div className="auth-card" style={{ textAlign: accordDemande ? "left" : "center" }}>
          {error ? (
            <>
              <p className="auth-error">{error}</p>
              {/* /login sans type renvoyait vers / (audit n° 24). */}
              <a className="auth-link" href={lienConnexion(profile)}>Retour à la connexion</a>
            </>
          ) : accordDemande ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <h1 className="auth-title" style={{ fontSize: 20, margin: 0 }}>Créer votre espace Koji</h1>
              <p className="auth-subtitle" style={{ margin: 0 }}>Aucun compte Koji n'existe encore pour cette adresse.</p>
              <ConsentementInscription coche={coche} onChange={setCoche} />
              <button type="button" className="btn btn-main" disabled={!coche || envoi} onClick={() => { setEnvoi(true); finish(true); }}>
                {envoi ? "Création…" : "Créer mon espace"}
              </button>
              <button type="button" className="auth-link" style={{ background: "none", border: "none", cursor: "pointer" }} onClick={abandonner}>
                Annuler
              </button>
            </div>
          ) : (
            <p className="auth-subtitle">Connexion en cours…</p>
          )}
        </div>
      </section>
    </main>
  );
}

export default function GoogleCallbackPage() {
  return (
    <Suspense fallback={null}>
      <GoogleCallbackContent />
    </Suspense>
  );
}
