"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { EntrepriseLogin } from "../../components/EntrepriseLogin";
import { SsoButtons } from "../../components/SsoButtons";
import { EntrepriseAuthLayout } from "../../components/EntrepriseAuthLayout";
import { LangSwitcher } from "../../components/LangSwitcher";
import { RetrouverMonProjet } from "../../components/RetrouverMonProjet";
import { apiSend } from "../../lib/client-api";
import { ConsentementInscription } from "../../components/ConsentementInscription";
import { MESSAGE_CONSENTEMENT_REQUIS } from "../../lib/consentement-inscription";
import { REGLES_MOT_DE_PASSE, erreurMotDePasse, verifierMotDePasse } from "../../lib/password-rules";
import { ClientAuthCadre, ChampMotDePasse } from "../../components/ClientAuthCadre";
import { cheminDeRetour, lienConnexionAvecRetour } from "../../lib/retour-connexion";
import { useLocale } from "../../lib/i18n";
import "../home-pro.css";

const WORKER_SESSION_KEY = "koji-worker-session";

// Koji Client · connexion par mot de passe et création de compte (maquette
// CLI-00, charte Client : audit du 1er déc., n° 26). Mêmes appels et mêmes
// règles qu'avant ; seuls l'habillage et les libellés changent.
function ParticulierLogin({ L, sso, next = "/client" }) {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Compte jamais activé (audit du 1er déc., n° 16) : on propose de
  // renvoyer le lien d'activation à l'adresse saisie.
  const [nonActive, setNonActive] = useState(false);
  const [renvoi, setRenvoi] = useState("");

  async function renvoyerActivation() {
    setRenvoi("envoi");
    try {
      const data = await apiSend("/api/auth/resend-activation", { email: identifier.trim(), accountType: "particulier" });
      setRenvoi(data.message || "E-mail d'activation renvoyé.");
    } catch (err) {
      setRenvoi(err.message || "Une erreur est survenue. Réessayez.");
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!identifier.trim() || !password.trim()) {
      setError(L.auth.errIdentifier);
      return;
    }
    setLoading(true);
    setError("");
    setNonActive(false);
    setRenvoi("");
    try {
      // Mot de passe envoyé tel quel (audit n° 20) : rogné, celui qui finit
      // par une espace ne marchait jamais.
      const data = await apiSend("/api/auth/particulier-login", {
        identifier: identifier.trim(),
        password
      });
      if (data.kind === "worker") {
        window.localStorage.setItem(WORKER_SESSION_KEY, JSON.stringify(data.account));
        router.push("/worker");
      } else {
        window.localStorage.setItem("koji-user", JSON.stringify(data.account));
        // Page demandée avant la connexion (lien reçu), sinon l'accueil.
        router.push(next);
      }
    } catch (err) {
      setError(err.message);
      setNonActive(err.code === "compte_non_active");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {sso}
      <form className="kc3-spc" onSubmit={handleSubmit}>
        {/* L'identifiant Koji-… reçu à la signature marche aussi (audit n° 20). */}
        <div className="kc-fld">
          <label htmlFor="kc-cx-id">E-mail ou identifiant</label>
          <input
            id="kc-cx-id"
            type="text"
            value={identifier}
            onChange={(e) => { setIdentifier(e.target.value); setError(""); }}
            placeholder={L.auth.emailPlaceholder}
            autoFocus
            autoComplete="username"
          />
        </div>
        <ChampMotDePasse
          id="kc-cx-mdp"
          label={L.auth.password}
          value={password}
          onChange={(e) => { setPassword(e.target.value); setError(""); }}
          visible={showPassword}
          onBascule={() => setShowPassword((v) => !v)}
          placeholder="Votre mot de passe"
          aDroite={<Link className="kc3-lien" href="/forgot-password?type=particulier">{L.auth.forgotPassword}</Link>}
        />
        {error ? <p className="kc3-err" role="alert">{error}</p> : null}
        {nonActive && identifier.includes("@") ? (
          renvoi && renvoi !== "envoi" ? (
            <p className="kc3-ok" role="status">{renvoi}</p>
          ) : (
            <p className="kc-s"><button type="button" className="kc3-lien" disabled={renvoi === "envoi"} onClick={renvoyerActivation}>
              {renvoi === "envoi" ? "Envoi…" : "Renvoyer l'e-mail d'activation"}
            </button></p>
          )
        ) : null}
        <button type="submit" className="kc-btn" disabled={loading || !identifier.trim() || !password.trim()}>
          {loading ? L.auth.verifying : L.auth.accessBtn}
        </button>
      </form>
    </>
  );
}

// Inscription "Koji" (particulier), directement sur place dans le panneau —
// plus de page /signup separee pour ce profil (reservee a Koji Pro
// desormais). Meme validation par e-mail que /api/auth/particulier-signup
// prevoit deja (compte inactif jusqu'au clic sur le lien recu).
function ParticulierSignup({ L, onBack, ssoProps }) {
  // Case des conditions, jamais pré-cochée ; Google et Apple l'attendent
  // aussi (audit n° 13).
  const [consenti, setConsenti] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [devUrl, setDevUrl] = useState("");
  // Trois règles visibles et cochées au fur et à mesure (PRO-00.1).
  const regles = verifierMotDePasse(password, email);

  async function handleSubmit(event) {
    event.preventDefault();
    if (!name.trim()) { setError(L.auth.errName); return; }
    const regle = erreurMotDePasse(password, email);
    if (regle) { setError(regle); return; }
    if (password !== confirmPassword) { setError(L.auth.errPasswordMatch); return; }
    if (!consenti) { setError(MESSAGE_CONSENTEMENT_REQUIS); return; }
    setLoading(true);
    setError("");
    try {
      const data = await apiSend("/api/auth/particulier-signup", {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
        consentement: true
      });
      if (data.directActivationUrl) setDevUrl(data.directActivationUrl);
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <div className="kc3-spc">
        <p className="kc-p">{L.auth.confirmSub(email)}</p>
        {devUrl ? <a href={devUrl} className="kc-btn">{L.auth.activateBtn}</a> : null}
        <p className="kc-s"><button type="button" className="kc3-lien" onClick={onBack}>{L.auth.backToLogin}</button></p>
      </div>
    );
  }

  return (
    <>
      <ConsentementInscription coche={consenti} onChange={(v) => { setConsenti(v); setError(""); }} />
      <SsoButtons {...ssoProps} consentementRequis consenti={consenti} />
      <form className="kc3-spc" onSubmit={handleSubmit}>
        <div className="kc-fld">
          <label htmlFor="kc-ins-nom">{L.auth.fullName}</label>
          <input id="kc-ins-nom" value={name} onChange={(e) => { setName(e.target.value); setError(""); }} placeholder={L.auth.namePlaceholder} autoFocus autoComplete="name" />
        </div>
        <div className="kc-fld">
          <label htmlFor="kc-ins-email">{L.auth.email}</label>
          <input id="kc-ins-email" type="email" value={email} onChange={(e) => { setEmail(e.target.value); setError(""); }} placeholder={L.auth.emailPlaceholder} autoComplete="email" />
        </div>
        <ChampMotDePasse
          id="kc-ins-mdp"
          label={L.auth.password}
          value={password}
          onChange={(e) => { setPassword(e.target.value); setError(""); }}
          visible={showPassword}
          onBascule={() => setShowPassword((v) => !v)}
          autoComplete="new-password"
        />
        <ul className="kc-auth-regles" aria-label="Règles du mot de passe">
          {REGLES_MOT_DE_PASSE.map((regle) => (
            <li key={regle.id} className={regles[regle.id] ? "ok" : undefined}>{regle.label}</li>
          ))}
        </ul>
        <div className="kc-fld">
          <label htmlFor="kc-ins-conf">{L.auth.confirmPassword}</label>
          <input id="kc-ins-conf" type={showPassword ? "text" : "password"} value={confirmPassword} onChange={(e) => { setConfirmPassword(e.target.value); setError(""); }} placeholder={L.auth.repeatPassword} autoComplete="new-password" />
        </div>
        {error ? <p className="kc3-err" role="alert">{error}</p> : null}
        <button type="submit" className="kc-btn" disabled={loading || !consenti}>
          {loading ? L.auth.creating : L.auth.createBtn}
        </button>
      </form>
    </>
  );
}

// Panneau "Koji" (particulier) complet : bascule entre connexion et
// inscription sur place, sans jamais quitter /login.
function KojiPanel({ L, onSwitchProfile, ssoProps, next, initialMode = "login" }) {
  const sso = <SsoButtons {...ssoProps} />;
  const [mode, setMode] = useState(initialMode);
  return (
    <>
      <div className="kc-auth-titre">
        <span className="kc-ey">{L.auth.espaceParticulier}</span>
        <h1 className="kc-h">{mode === "login" ? L.auth.connexionTitle : L.auth.createAccount}</h1>
      </div>
      <div className="kc-auth-onglets" role="tablist">
        <button type="button" role="tab" aria-selected={mode === "login"} className={mode === "login" ? "on" : undefined} onClick={() => setMode("login")}>
          {L.auth.connexionTitle}
        </button>
        <button type="button" role="tab" aria-selected={mode === "signup"} className={mode === "signup" ? "on" : undefined} onClick={() => setMode("signup")}>
          {L.auth.createAccountTab}
        </button>
      </div>
      <p className="kc-p">{mode === "login" ? L.auth.heroSubtitleParticulier : L.auth.subtitleSignup2}</p>
      {mode === "login" ? <ParticulierLogin L={L} sso={sso} next={next} /> : <ParticulierSignup L={L} onBack={() => setMode("login")} ssoProps={ssoProps} />}
      <p className="kc-s">
        Sans mot de passe : <Link className="kc3-lien" href={lienConnexionAvecRetour(next)}>retrouver mon projet avec un code reçu par e-mail</Link>
      </p>
      {onSwitchProfile ? (
        <button type="button" className="kc-auth-carte" onClick={onSwitchProfile}>
          {L.auth.switchToEntrepriseLabel}<span>{L.auth.switchToEntrepriseCta} →</span>
        </button>
      ) : null}
    </>
  );
}

function LoginScreen() {
  const { L } = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const typeParam = params.get("type");
  const [profile, setProfile] = useState(
    typeParam === "entreprise" ? "entreprise" : typeParam === "particulier" ? "particulier" : null
  );

  useEffect(() => {
    if (typeParam === "ouvrier") { router.replace("/worker"); return; }
    if (!profile) router.replace("/");
  }, [profile, typeParam, router]);

  if (!profile) return null;

  // Koji Pro : maquette PRO-00 (gabarit commun avec /signup).
  if (profile === "entreprise") {
    return (
      <EntrepriseAuthLayout aside={<LangSwitcher />}>
        <EntrepriseLogin L={L} />
      </EntrepriseAuthLayout>
    );
  }

  // Koji Client (maquette CLI-05) : « Retrouver mon projet » par code reçu
  // par e-mail. La connexion par mot de passe (et Google) et la création de
  // compte restent là : ?mode=motdepasse, ?mode=inscription.
  const modeParticulier = params.get("mode");
  // Page à rouvrir après la connexion (lien reçu par e-mail ou push).
  const next = cheminDeRetour(params.get("next"));
  if (modeParticulier !== "motdepasse" && modeParticulier !== "inscription") return <RetrouverMonProjet next={next} />;

  const ssoProps = { profile, L, next };

  return (
    <ClientAuthCadre
      unique
      titre={modeParticulier === "inscription" ? L.auth.createAccount : L.auth.connexionTitle}
      sousTitre="Koji · particulier"
      retour={lienConnexionAvecRetour(next)}
      aside={(
        <>
          <h3>Sans mot de passe</h3>
          <p>Un code reçu par e-mail suffit pour retrouver votre projet.</p>
          <h3>Besoin d'aide ?</h3>
          <p><a className="kc3-lien" href="mailto:contact@getkoji.io">contact@getkoji.io</a></p>
        </>
      )}
    >
      {() => (
        <KojiPanel key={modeParticulier} L={L} ssoProps={ssoProps} next={next} initialMode={modeParticulier === "inscription" ? "signup" : "login"} onSwitchProfile={() => setProfile("entreprise")} />
      )}
    </ClientAuthCadre>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginScreen />
    </Suspense>
  );
}
