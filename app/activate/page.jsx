"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AuthBrandPanel } from "../../components/AuthBrandPanel";
import { useLocale } from "../../lib/i18n";
import { EntrepriseAuthLayout } from "../../components/EntrepriseAuthLayout";
import { CompteActive } from "../../components/EntrepriseAccountScreens";
import { lienConnexion, lienInscription } from "../../lib/liens-connexion";
import { ClientAuthCadre } from "../../components/ClientAuthCadre";

function CheckIcon() {
  return (
    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#22c55e" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function ErrorIcon() {
  return (
    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <line x1="15" y1="9" x2="9" y2="15" />
      <line x1="9" y1="9" x2="15" y2="15" />
    </svg>
  );
}

function SpinnerIcon() {
  return (
    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" strokeWidth="2.5" strokeLinecap="round">
      <path d="M12 2a10 10 0 0 1 10 10" style={{ animation: "koji-spin 0.9s linear infinite", transformOrigin: "center" }} />
    </svg>
  );
}

// Lien expiré ou déjà remplacé (audit du 1er déc., n° 16 et 17) : la
// personne redemande un lien. Réponse toujours la même, que l'adresse ait un
// compte ou non (/api/auth/resend-activation).
function NouveauLienActivation() {
  const [email, setEmail] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState("");

  async function demander(event) {
    event.preventDefault();
    setEnvoi(true);
    setMessage("");
    try {
      const reponse = await fetch("/api/auth/resend-activation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), accountType: "particulier" })
      });
      const data = await reponse.json().catch(() => ({}));
      setMessage(data.message || data.error || "Une erreur est survenue. Réessayez.");
    } catch {
      setMessage("Connexion impossible. Vérifiez votre connexion Internet.");
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <form onSubmit={demander} style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%" }}>
      <label htmlFor="nouveau-lien-email" style={{ fontSize: "0.85rem", fontWeight: 600, color: "#0a1538" }}>Recevoir un nouveau lien</label>
      <input
        id="nouveau-lien-email"
        className="auth-input"
        type="email"
        autoComplete="email"
        placeholder="votre@adresse.fr"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <button type="submit" className="auth-btn-primary" disabled={envoi || !email.trim()}>
        {envoi ? "Envoi…" : "Envoyer un nouveau lien"}
      </button>
      {message ? <p role="status" className="auth-confirm-sub" style={{ margin: 0 }}>{message}</p> : null}
    </form>
  );
}

// Même demande dans la charte Koji Client.
function NouveauLienActivationClient() {
  const [email, setEmail] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState("");

  async function demander(event) {
    event.preventDefault();
    setEnvoi(true);
    setMessage("");
    try {
      const reponse = await fetch("/api/auth/resend-activation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), accountType: "particulier" })
      });
      const data = await reponse.json().catch(() => ({}));
      setMessage(data.message || data.error || "Une erreur est survenue. Réessayez.");
    } catch {
      setMessage("Connexion impossible. Vérifiez votre connexion Internet.");
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <form className="kc3-spc" onSubmit={demander}>
      <div className="kc-fld">
        <label>Recevoir un nouveau lien</label>
        <input type="email" autoComplete="email" placeholder="vous@exemple.fr" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      {message ? <p className="kc3-ok" role="status">{message}</p> : null}
      <button type="submit" className="kc-btn" disabled={envoi || !email.trim()}>{envoi ? "Envoi…" : "Recevoir un nouveau lien"}</button>
    </form>
  );
}

// Espace particulier : écran d'origine (refait avec CLI-05).
function ActivateParticulier() {
  const { L } = useLocale();
  const params = useSearchParams();
  const token = params.get("token");
  const [status, setStatus] = useState("loading");
  const [message, setMessage] = useState("");
  const [accountType, setAccountType] = useState(params.get("type") === "particulier" ? "particulier" : "entreprise");

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("Lien d'activation invalide ou manquant.");
      return;
    }
    const typeParam = params.get("type") === "particulier" ? "particulier" : params.get("type") === "entreprise" ? "entreprise" : "";
    fetch(`/api/auth/activate?token=${encodeURIComponent(token)}${typeParam ? `&type=${typeParam}` : ""}`)
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Activation impossible.");
        setStatus("ok");
        setMessage(payload.message || "Votre compte est maintenant actif.");
        if (payload.accountType) setAccountType(payload.accountType);
      })
      .catch((error) => {
        setStatus("error");
        setMessage(error.message || "Une erreur est survenue lors de l'activation.");
      });
  }, [token]);

  const iconBg = status === "ok" ? "#f0fdf4" : status === "error" ? "#fef2f2" : "#eff6ff";

  // Particulier : charte Koji Client (audit du 1er déc., n° 17), connexion
  // par mot de passe après l'activation (le compte vient d'en choisir un).
  if (accountType === "particulier") {
    const titre = status === "loading" ? L.auth.activating : status === "ok" ? L.auth.accountActivated : L.auth.activationFailed;
    return (
      <ClientAuthCadre titre={titre} retour="/login?type=particulier">
        {(tel) => (
          <div className="kc3-spc">
            {tel ? null : <div><span className="kc-ey">Koji</span><h1 className="kc-h">{titre}</h1></div>}
            <p className="kc-p" role="status">{status === "loading" ? L.auth.pleaseWait : message}</p>
            {status === "ok" ? <Link className="kc-btn" href="/login?type=particulier&mode=motdepasse">{L.auth.loginBtn}</Link> : null}
            {status === "error" ? (
              <>
                <NouveauLienActivationClient />
                <p className="kc-s"><Link className="kc3-lien" href={lienConnexion("particulier")}>{L.auth.backToLogin}</Link> · <Link className="kc3-lien" href={lienInscription("particulier")}>{L.auth.createNewAccount}</Link></p>
              </>
            ) : null}
          </div>
        )}
      </ClientAuthCadre>
    );
  }

  return (
    <main className={`auth-screen-v2${accountType === "entreprise" ? " auth-pro" : ""}`}>
      <AuthBrandPanel profile={accountType} />
      <section className="auth-panel-v2">
        <div className="auth-card">
          <div className="auth-confirm-card">

            <div className="auth-confirm-icon" style={{ background: iconBg }}>
              {status === "loading" && <SpinnerIcon />}
              {status === "ok" && <CheckIcon />}
              {status === "error" && <ErrorIcon />}
            </div>

            <h2 className="auth-confirm-card-title" style={{
              fontSize: "1.35rem",
              fontWeight: 800,
              color: "#0a1538",
              margin: 0
            }}>
              {status === "loading" && L.auth.activating}
              {status === "ok" && L.auth.accountActivated}
              {status === "error" && L.auth.activationFailed}
            </h2>

            <p className="auth-confirm-sub">
              {status === "loading" && L.auth.pleaseWait}
              {status === "ok" && message}
              {status === "error" && message}
            </p>

            {status === "ok" && (
              <Link href={`/login?type=${accountType}`} className="auth-btn-primary" style={{ textDecoration: "none", display: "inline-block" }}>
                {L.auth.loginBtn}
              </Link>
            )}

            {status === "error" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10, width: "100%" }}>
                {accountType === "particulier" ? <NouveauLienActivation /> : null}
                {/* Liens selon le type de compte (audit du 1er déc., n° 17) :
                    avant, l'inscription Koji Pro et /login (renvoyé vers /). */}
                <Link href={lienInscription(accountType)} className={accountType === "particulier" ? "" : "auth-btn-primary"} style={accountType === "particulier" ? { textAlign: "center", fontSize: "0.85rem", color: "#64748b", textDecoration: "none" } : { textDecoration: "none", display: "block", textAlign: "center" }}>
                  {L.auth.createNewAccount}
                </Link>
                <Link href={lienConnexion(accountType)} style={{ textAlign: "center", fontSize: "0.85rem", color: "#64748b", textDecoration: "none" }}>
                  {L.auth.backToLogin}
                </Link>
              </div>
            )}

          </div>
        </div>
      </section>
    </main>
  );
}

// Koji Pro : maquette PRO-00.1 (compte activé, lien expiré). Les liens
// d'activation entreprise portent &type=entreprise (app/api/auth/signup).
function ActivateInner() {
  const params = useSearchParams();
  if (params.get("type") !== "entreprise") return <ActivateParticulier />;
  return (
    <EntrepriseAuthLayout>
      <CompteActive token={params.get("token")} />
    </EntrepriseAuthLayout>
  );
}

export default function ActivatePage() {
  return (
    <Suspense fallback={null}>
      <ActivateInner />
    </Suspense>
  );
}
