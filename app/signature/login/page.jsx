"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale } from "../../../lib/i18n";
import KojiWordmark from "../../../components/KojiWordmark";
import { CHARTE_CLIENT } from "../../../components/ClientTopbar";
import "../../client/cli02.css";
import "../../client/cli03.css";
import "../[token]/signature.css";
import { NouveauLienSignature } from "../../../components/NouveauLienSignature";

// Koji Client · accès au devis à signer par lien (maquette CLI-07, même
// bandeau « Signature en ligne · sans compte » que la page du devis). Le
// client saisit l'identifiant et le mot de passe reçus avec le lien ;
// /api/auth/signature-login ouvre la session de signature puis renvoie vers
// /signature/[token]. Charte Koji Client (30 nov.) : classes kc-, kc3- et
// ksg- des écrans déjà convertis ; textes et comportement inchangés.

function SignatureLoginScreen() {
  const { L } = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const [identifier, setIdentifier] = useState(params.get("identifier") || "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Lien expiré ou perdu : « Recevoir un nouveau lien » (maquette CLI-07).
  const [nouveauLien, setNouveauLien] = useState(false);

  const signatureToken = params.get("signatureToken") || "";
  // Lien direct à usage unique de l'e-mail (audit 1, n° 11 et 40) : un clic
  // ouvre le devis. Jamais d'ouverture automatique au chargement : les
  // antivirus de messagerie qui visitent les liens consommeraient la clé.
  const cle = params.get("cle") || "";
  const [lienDirect, setLienDirect] = useState(Boolean(cle && signatureToken));

  useEffect(() => {
    if (signatureToken && !params.get("identifier")) {
      setIdentifier("");
    }
  }, [signatureToken]);

  async function ouvrirParLien() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/signature-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signatureToken, cle })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        // Lien déjà utilisé ou remplacé : la saisie de l'identifiant et du
        // mot de passe prend le relais.
        setLienDirect(false);
        setError(data.error || L.signaturePub.errWrong);
        if (response.status === 410) setNouveauLien(true);
        return;
      }
      router.push(`/signature/${data.signatureToken}`);
    } catch {
      setError(L.signaturePub.errGeneric);
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!identifier.trim() || !password.trim()) {
      setError(L.signaturePub.errRequired);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/signature-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: identifier.trim(), password: password.trim() })
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || L.signaturePub.errWrong);
        if (response.status === 410) setNouveauLien(true);
        return;
      }
      router.push(`/signature/${data.signatureToken}`);
    } catch {
      setError(L.signaturePub.errGeneric);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={`${CHARTE_CLIENT} kc kc2 sans-barre`}>
      <header className="ksg-top">
        <span className="kc-w"><KojiWordmark height={13} /></span>
        <span className="ksg-sub">Signature en ligne · sans compte</span>
      </header>
      <header className="ksg-bar">
        <div><strong>{L.signaturePub.loginTitle}</strong><small>{L.signaturePub.clientSig}</small></div>
      </header>
      <main className="kc-m">
        <div className="kc2-in">
          <div className="kc3-sp">
            <div className="kc3-spc">
            {lienDirect ? (
            <div className="kc3-spc ksg-form">
              <div className="kc-d">
                <span className="kc-ey">{L.signaturePub.clientSig}</span>
                <h1 className="kc-h">Votre devis vous attend</h1>
              </div>
              <p className="kc-p">Ce lien ouvre le devis une fois, sans rien saisir. Ensuite, l'identifiant et le mot de passe du même e-mail restent valables.</p>
              {error ? <p className="kc3-err" role="alert">{error}</p> : null}
              <button type="button" className="kc-btn" disabled={loading} onClick={ouvrirParLien}>
                {loading ? L.signaturePub.verifying : "Ouvrir le devis"}
              </button>
              <p className="kc-s"><button type="button" className="kc3-lien" onClick={() => setLienDirect(false)}>Saisir l'identifiant et le mot de passe</button></p>
            </div>
            ) : (
            <form className="kc3-spc ksg-form" onSubmit={handleSubmit}>
              <div className="kc-d">
                <span className="kc-ey">{L.signaturePub.clientSig}</span>
                <h1 className="kc-h">{L.signaturePub.loginTitle}</h1>
              </div>
              <p className="kc-p">{L.signaturePub.loginDesc}</p>

              <div className="kc-fld">
                <label htmlFor="ksg-identifiant">{L.signaturePub.identifier}</label>
                <input
                  id="ksg-identifiant"
                  type="text"
                  value={identifier}
                  onChange={(e) => { setIdentifier(e.target.value); setError(""); }}
                  placeholder="Koji-XXXXXX"
                  autoComplete="username"
                  autoFocus={!identifier}
                />
              </div>

              <div className="kc-fld">
                <label htmlFor="ksg-mot-de-passe">{L.signaturePub.password}</label>
                <input
                  id="ksg-mot-de-passe"
                  type="password"
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setError(""); }}
                  placeholder="Koji-XXXX-XXXX"
                  autoComplete="current-password"
                />
              </div>

              {error ? <p className="kc3-err" role="alert">{error}</p> : null}

              <button
                type="submit"
                className="kc-btn"
                disabled={loading || !identifier.trim() || !password.trim()}
              >
                {loading ? L.signaturePub.verifying : L.signaturePub.accessQuote}
              </button>

              <p className="kc-s">{L.signaturePub.receivedHint}</p>
              {!nouveauLien ? (
                <p className="kc-s"><button type="button" className="kc3-lien" onClick={() => setNouveauLien(true)}>Lien expiré ou perdu ? Recevoir un nouveau lien</button></p>
              ) : null}
            </form>
            )}
            {nouveauLien ? <div className="ksg-form"><NouveauLienSignature /></div> : null}
            </div>

            <aside className="kc3-a">
              <h3>Sans compte à créer</h3>
              <p>Vérifiez le devis, signez-le, et vous recevez votre exemplaire par e-mail.</p>
              <h3>Un compte Koji ?</h3>
              <p>Si vous avez un compte Koji avec l'e-mail donné à l'entreprise, le devis à signer y est aussi. <a className="kc3-lien" href="/login?type=particulier">Se connecter</a></p>
            </aside>
          </div>
        </div>
      </main>
    </div>
  );
}

export default function SignatureLoginPage() {
  return (
    <Suspense fallback={null}>
      <SignatureLoginScreen />
    </Suspense>
  );
}
