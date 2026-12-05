"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { INFORMATION_RGPD, LIEN_CONDITIONS, LIEN_CONFIDENTIALITE } from "../lib/consentement-inscription";

// « Recevoir les propositions » (maquette CLI-01, lot C) : un visiteur sans
// compte qui lance l'analyse ou publie son projet crée son espace Koji ici,
// sans quitter la page ni perdre ce qu'il a dit à l'assistant. Prénom,
// e-mail, accord (jamais pré-coché), puis un code reçu par e-mail : pas de
// mot de passe. Le téléphone et le code par SMS de la maquette attendent un
// fournisseur SMS (décision : pas maintenant).
//
// POST /api/auth/particulier-inscription (crée l'espace s'il n'existe
// pas), /api/auth/particulier-code (envoie le code), puis /verifier (ouvre
// la session). onConnecte(compte) reprend l'action interrompue.

export function InscriptionPublication({ onConnecte, onAnnuler, action = "recevoir les propositions" }) {
  const [etape, setEtape] = useState("compte"); // compte | code
  const [prenom, setPrenom] = useState("");
  const [email, setEmail] = useState("");
  const [accord, setAccord] = useState(false);
  const [code, setCode] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const champCode = useRef(null);
  useEffect(() => { if (etape === "code") champCode.current?.focus(); }, [etape]);

  async function poster(url, corps) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(corps) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || "L'envoi n'a pas abouti. Réessayez.");
    return data;
  }

  async function demanderCode(event) {
    event?.preventDefault();
    const adresse = email.trim();
    if (!prenom.trim()) { setErreur("Indiquez votre prénom."); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adresse)) { setErreur("Saisissez une adresse e-mail valide."); return; }
    if (!accord) { setErreur("Cochez la case d'accord pour continuer."); return; }
    setEnvoi(true);
    setErreur("");
    try {
      await poster("/api/auth/particulier-inscription", { email: adresse, prenom: prenom.trim(), consentement: true });
      await poster("/api/auth/particulier-code", { email: adresse });
      setCode("");
      setEtape("code");
    } catch (e) {
      setErreur(e.message);
    } finally {
      setEnvoi(false);
    }
  }

  async function verifier(event) {
    event?.preventDefault();
    if (code.length !== 6) return;
    setEnvoi(true);
    setErreur("");
    try {
      const data = await poster("/api/auth/particulier-code/verifier", { email: email.trim(), code });
      if (!data.account) throw new Error("Code incorrect ou expiré.");
      try { window.localStorage.setItem("koji-user", JSON.stringify(data.account)); } catch { /* session par cookie */ }
      onConnecte?.(data.account);
    } catch (e) {
      setErreur(e.message || "Code incorrect ou expiré.");
      setCode("");
      setEnvoi(false);
    }
  }

  return (
    <>
      <div className="kcx-insc-voile" onClick={envoi ? undefined : onAnnuler} />
      <section className="kcx-insc" role="dialog" aria-modal="true" aria-label="Recevoir les propositions">
        <div className="kcx-insc-h">
          <h2>{etape === "code" ? "Code reçu par e-mail" : "Recevoir les propositions"}</h2>
          <button type="button" className="kc3-lien" onClick={onAnnuler} disabled={envoi}>Fermer</button>
        </div>
        {etape === "compte" ? (
          <form onSubmit={demanderCode} noValidate>
            <p className="kc-p">Pour {action}, créez votre espace Koji : les entreprises vous répondent là, et vous retrouvez votre projet. Pas de mot de passe, un code arrive par e-mail. Votre projet est gardé.</p>
            <div className="kc-fld">
              <label htmlFor="ip-prenom">Prénom</label>
              <input id="ip-prenom" value={prenom} onChange={(e) => { setPrenom(e.target.value); setErreur(""); }} autoComplete="given-name" maxLength={60} />
            </div>
            <div className="kc-fld">
              <label htmlFor="ip-email">Adresse e-mail</label>
              <input id="ip-email" type="email" value={email} onChange={(e) => { setEmail(e.target.value); setErreur(""); }} autoComplete="email" inputMode="email" placeholder="vous@exemple.fr" />
            </div>
            <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13 }}>
              <input type="checkbox" checked={accord} onChange={(e) => { setAccord(e.target.checked); setErreur(""); }} />
              <span>J'accepte les <Link href={LIEN_CONDITIONS} target="_blank">conditions</Link> et j'ai lu la <Link href={LIEN_CONFIDENTIALITE} target="_blank">politique de confidentialité</Link>. Mon adresse n'est jamais montrée aux entreprises avant une visite confirmée.</span>
            </label>
            <p className="kc-s" style={{ fontSize: 12, lineHeight: 1.5, margin: 0 }}>{INFORMATION_RGPD}</p>
            {erreur ? <p className="kc3-err" role="alert">{erreur}</p> : null}
            <button type="submit" className="kc-btn" disabled={envoi || !accord}>{envoi ? "Envoi…" : "Recevoir mon code"}</button>
            <p className="kc-s">Déjà un compte ? Le code vous connecte aussi.</p>
          </form>
        ) : (
          <form onSubmit={verifier}>
            <p className="kc-p">Un code à 6 chiffres vient d'être envoyé à {email.trim()}. Il est valable 10 minutes.</p>
            <div className="kc-fld">
              <label htmlFor="ip-code">Code</label>
              <input id="ip-code" ref={champCode} value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, "").slice(0, 6)); setErreur(""); }} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={6} />
            </div>
            {erreur ? <p className="kc3-err" role="alert">{erreur}</p> : null}
            <button type="submit" className="kc-btn" disabled={envoi || code.length !== 6}>{envoi ? "Vérification…" : "Continuer"}</button>
            <p className="kc-s">
              Rien reçu ? Regardez dans les indésirables, ou{" "}
              <button type="button" className="kc3-lien" onClick={() => demanderCode()} disabled={envoi}>renvoyer un code</button>
              {" · "}
              <button type="button" className="kc3-lien" onClick={() => { setEtape("compte"); setErreur(""); }} disabled={envoi}>changer d'adresse</button>
            </p>
          </form>
        )}
      </section>
    </>
  );
}
