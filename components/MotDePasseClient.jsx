"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ClientAuthCadre, ChampMotDePasse } from "./ClientAuthCadre";
import { REGLES_MOT_DE_PASSE, verifierMotDePasse } from "../lib/password-rules";

// Koji Client · mot de passe du particulier, dans la charte Client (maquette
// PRO-00.1 reprise pour le particulier ; audit du 1er déc., n° 35, 36, 37) :
// - MotDePasseOublieClient : « Mot de passe oublié » (réponse identique que
//   le compte existe ou non, lien valable 30 minutes) ;
// - NouveauMotDePasseClient : compte concerné, trois règles cochées en
//   direct, avertissement sur les autres appareils, heure limite du lien,
//   « Enregistrer et me connecter » (ou « Enregistrer » et retour à l'app) ;
// - LienExpireClient : « Ce lien ne fonctionne plus », nouveau lien.
//
// Comptes de l'app Koji (5 déc., audit n° 36 et 37) : leur lien « Mot de
// passe oublié » porte type=entreprise&app=koji (jeton de la table Supabase
// `users`, voir app/api/auth/forgot-password). Même écran Client, avec
// accountType="entreprise" pour lire et utiliser ce jeton-là.

const LIEN_MOT_DE_PASSE = "/login?type=particulier&mode=motdepasse";

async function envoyer(url, corps) {
  const reponse = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) });
  const data = await reponse.json().catch(() => ({}));
  if (!reponse.ok || data.error) {
    const erreur = new Error(data.error || "Une erreur est survenue. Réessayez.");
    erreur.status = reponse.status;
    throw erreur;
  }
  return data;
}

export function heureLimite(iso) {
  const date = new Date(iso || "");
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(date).replace(":", " h ");
}

function DemandeLienClient({ bouton, emailInitial = "", app = null, accountType = "particulier" }) {
  const [email, setEmail] = useState(emailInitial);
  const [message, setMessage] = useState("");
  const [envoi, setEnvoi] = useState(false);
  // Sans SMTP (poste de développement), le serveur renvoie le lien.
  const [lienDev, setLienDev] = useState("");

  async function demander(event) {
    event.preventDefault();
    if (!email.trim()) return;
    setEnvoi(true);
    setMessage("");
    setLienDev("");
    try {
      const data = await envoyer("/api/auth/forgot-password", { email: email.trim(), accountType, ...(app ? { app } : {}) });
      setMessage(data.message || "Si ce compte existe, un e-mail vient d'être envoyé.");
      if (data.devResetUrl) setLienDev(data.devResetUrl);
    } catch (erreur) {
      setMessage(erreur.message);
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <form className="kc3-spc" onSubmit={demander}>
      <div className="kc-fld">
        <label>Adresse e-mail</label>
        <input type="email" value={email} onChange={(e) => { setEmail(e.target.value); setMessage(""); }} placeholder="vous@exemple.fr" autoComplete="email" />
      </div>
      {message ? <p className="kc3-ok" role="status">{message}</p> : null}
      {lienDev ? <p className="kc-s">E-mail non envoyé (poste de développement) : <a className="kc3-lien" href={lienDev}>ouvrir le lien</a></p> : null}
      <button type="submit" className="kc-btn" disabled={envoi || !email.trim()}>{envoi ? "Envoi…" : bouton}</button>
    </form>
  );
}

export function MotDePasseOublieClient() {
  return (
    <ClientAuthCadre
      titre="Mot de passe oublié"
      sousTitre="lien par e-mail, valable 30 minutes"
      retour={LIEN_MOT_DE_PASSE}
      aside={(
        <>
          <h3>Sans mot de passe</h3>
          <p>Vous pouvez aussi retrouver votre projet avec un code reçu par e-mail. <Link className="kc3-lien" href="/login?type=particulier">Recevoir un code</Link></p>
        </>
      )}
    >
      {(tel) => (
        <div className="kc3-spc">
          {tel ? null : <div><span className="kc-ey">Koji</span><h1 className="kc-h">Mot de passe oublié</h1></div>}
          <p className="kc-p">Indiquez l'adresse de votre compte : un lien pour choisir un nouveau mot de passe vous est envoyé. Il est valable 30 minutes.</p>
          <DemandeLienClient bouton="Recevoir le lien" />
          <p className="kc-s">Mot de passe retrouvé ? <Link className="kc3-lien" href={LIEN_MOT_DE_PASSE}>Se connecter</Link></p>
        </div>
      )}
    </ClientAuthCadre>
  );
}

export function LienExpireClient({ emailInitial = "", app = null, accountType = "particulier" }) {
  return (
    <ClientAuthCadre titre="Lien expiré" sousTitre="demandez-en un nouveau" retour={LIEN_MOT_DE_PASSE}>
      {(tel) => (
        <div className="kc3-spc">
          {tel ? null : <div><span className="kc-ey">Koji</span><h1 className="kc-h">Ce lien ne fonctionne plus</h1></div>}
          <p className="kc-p">Il a expiré ou a déjà servi. Aucune donnée n'est perdue : demandez-en un nouveau.</p>
          <DemandeLienClient bouton="Recevoir un nouveau lien" emailInitial={emailInitial} app={app} accountType={accountType} />
          <p className="kc-s"><Link className="kc3-lien" href={LIEN_MOT_DE_PASSE}>Revenir à la connexion</Link></p>
        </div>
      )}
    </ClientAuthCadre>
  );
}

// `app` : "koji" quand la demande vient de l'app Koji (lib/reset-app.js) :
// la personne retourne dans l'app au lieu d'être connectée au site.
export function NouveauMotDePasseClient({ token, app = null, accountType = "particulier" }) {
  const depuisApp = app === "koji";
  const type = accountType === "entreprise" ? "entreprise" : "particulier";
  const [lien, setLien] = useState({ status: "loading", email: "", expiresAt: null });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [visible, setVisible] = useState(false);
  const [etat, setEtat] = useState({ status: "idle", error: "" });

  useEffect(() => {
    if (!token) { setLien({ status: "expired", email: "", expiresAt: null }); return; }
    fetch(`/api/auth/set-password?token=${encodeURIComponent(token)}&type=${type}`)
      .then(async (reponse) => {
        const data = await reponse.json().catch(() => ({}));
        if (!reponse.ok) throw new Error(data.error || "Lien invalide");
        setLien({ status: "ok", email: data.email || "", expiresAt: data.expiresAt || null });
      })
      .catch(() => setLien({ status: "expired", email: "", expiresAt: null }));
  }, [token, type]);

  const regles = verifierMotDePasse(password, lien.email);
  const pret = regles.ok && confirm === password;

  async function enregistrer(event) {
    event.preventDefault();
    if (!regles.ok) { setEtat({ status: "idle", error: "Le mot de passe ne respecte pas encore les trois règles." }); return; }
    if (confirm !== password) { setEtat({ status: "idle", error: "Les deux mots de passe ne sont pas identiques." }); return; }
    setEtat({ status: "saving", error: "" });
    try {
      const data = await envoyer("/api/auth/set-password", { token, mode: "reset", password, accountType: type });
      const email = data.email || lien.email;
      if (depuisApp) { setEtat({ status: "done", error: "", email }); return; }
      // Connexion immédiate avec le nouveau mot de passe (PRO-00.1).
      try {
        const session = await envoyer("/api/auth/particulier-login", { identifier: email, password });
        if (session.account) window.localStorage.setItem("koji-user", JSON.stringify(session.account));
        window.location.assign("/client");
      } catch {
        window.location.assign(LIEN_MOT_DE_PASSE);
      }
    } catch (erreur) {
      if (erreur.status === 404 || erreur.status === 410) setLien({ status: "expired", email: lien.email, expiresAt: null });
      else setEtat({ status: "idle", error: erreur.message || "Le mot de passe n'a pas pu être enregistré." });
    }
  }

  if (lien.status === "loading") {
    return <ClientAuthCadre titre="Nouveau mot de passe">{() => <p className="kc-p">Vérification du lien…</p>}</ClientAuthCadre>;
  }
  if (lien.status === "expired") return <LienExpireClient emailInitial={lien.email} app={app} accountType={type} />;
  if (etat.status === "done") {
    return (
      <ClientAuthCadre titre="Mot de passe enregistré">
        {(tel) => (
          <div className="kc3-spc">
            {tel ? null : <h1 className="kc-h">Mot de passe enregistré</h1>}
            <p className="kc-p">Retournez dans l'app <b>Koji</b> et connectez-vous avec {etat.email ? <b>{etat.email}</b> : "votre adresse e-mail"} et ce nouveau mot de passe.</p>
            <p className="kc-s">Vous pouvez fermer cette page.</p>
          </div>
        )}
      </ClientAuthCadre>
    );
  }

  const limite = heureLimite(lien.expiresAt);
  return (
    <ClientAuthCadre
      titre="Nouveau mot de passe"
      sousTitre={lien.email}
      retour={LIEN_MOT_DE_PASSE}
      aside={(
        <>
          <h3>Vos autres appareils</h3>
          <p>Le changement ferme les sessions ouvertes ailleurs (site et app Koji) : il faudra vous y reconnecter avec ce nouveau mot de passe.</p>
        </>
      )}
    >
      {(tel) => (
        <form className="kc3-spc" onSubmit={enregistrer} noValidate>
          {tel ? null : <div><span className="kc-ey">Koji</span><h1 className="kc-h">Nouveau mot de passe</h1></div>}
          <p className="kc-p">Pour le compte <b>{lien.email}</b>. Les autres appareils connectés seront déconnectés.</p>
          <ChampMotDePasse
            id={`kc-nmdp-${tel ? "t" : "d"}`}
            label="Nouveau mot de passe"
            value={password}
            onChange={(e) => { setPassword(e.target.value); setEtat({ status: "idle", error: "" }); }}
            visible={visible}
            onBascule={() => setVisible((v) => !v)}
            autoComplete="new-password"
          />
          <ul className="kc-auth-regles" aria-label="Règles du mot de passe">
            {REGLES_MOT_DE_PASSE.map((regle) => (
              <li key={regle.id} className={regles[regle.id] ? "ok" : undefined}>{regle.label}</li>
            ))}
          </ul>
          <div className="kc-fld">
            <label htmlFor={`kc-nmdp-c-${tel ? "t" : "d"}`}>Confirmer</label>
            <input id={`kc-nmdp-c-${tel ? "t" : "d"}`} type={visible ? "text" : "password"} value={confirm} onChange={(e) => { setConfirm(e.target.value); setEtat({ status: "idle", error: "" }); }} autoComplete="new-password" />
          </div>
          {etat.error ? <p className="kc3-err" role="alert">{etat.error}</p> : null}
          <button type="submit" className="kc-btn" disabled={etat.status === "saving" || !pret}>
            {etat.status === "saving" ? "Enregistrement…" : depuisApp ? "Enregistrer" : "Enregistrer et me connecter"}
          </button>
          {limite ? <p className="kc-s">Lien valable jusqu'à {limite}. Après : refaire « Mot de passe oublié ».</p> : null}
        </form>
      )}
    </ClientAuthCadre>
  );
}

// Lien e-mail Supabase expiré ou déjà utilisé, arrivé sur l'accueil
// (lib/auth-link-redirect.js). Rien dans le lien ne dit s'il vient de l'app
// Koji ou de Koji Pro : la personne choisit. Ces liens ne viennent que des
// apps, d'où accountType="entreprise" et app="koji" pour Koji (compte de
// l'app, table Supabase `users`).
export function LienSupabaseExpireClient() {
  const [choix, setChoix] = useState("");
  if (choix === "koji") return <LienExpireClient app="koji" accountType="entreprise" />;
  return (
    <ClientAuthCadre titre="Lien expiré" sousTitre="demandez-en un nouveau">
      {(tel) => (
        <div className="kc3-spc">
          {tel ? null : <div><span className="kc-ey">Koji</span><h1 className="kc-h">Ce lien ne fonctionne plus</h1></div>}
          <p className="kc-p">Il a expiré ou a déjà servi. Aucune donnée n'est perdue : demandez-en un nouveau.</p>
          <p className="kc-p">Quelle app utilisez-vous ?</p>
          <button type="button" className="kc-btn" onClick={() => setChoix("koji")}>Koji, pour mes projets</button>
          <Link className="kc-sec" href="/forgot-password?type=entreprise">Koji Pro, pour mon entreprise</Link>
        </div>
      )}
    </ClientAuthCadre>
  );
}
