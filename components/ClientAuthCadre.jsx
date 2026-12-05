"use client";

import Link from "next/link";
import KojiWordmark from "./KojiWordmark";
import { CHARTE_CLIENT } from "./ClientTopbar";
import "../app/client/cli03.css";
import "./client-auth.css";

// Cadre des écrans de compte du particulier dans la charte Koji Client
// (même gabarit que « Retrouver mon projet », components/RetrouverMonProjet.jsx) :
// bandeau marine, formulaire à gauche et encadré à droite sur ordinateur,
// formulaire seul sur téléphone. `children(tel)` rend le formulaire ; il est
// appelé deux fois (ordinateur, téléphone), d'où le paramètre `tel` pour
// des identifiants de champ distincts. `unique` : formulaire rendu une seule
// fois pour les deux tailles (état partagé : onglets, Google et Apple) ; son
// titre (classe kc-auth-titre) est masqué sur téléphone, où le bandeau le dit.
export function ClientAuthCadre({ titre, sousTitre = "", aside = null, retour = "/particulier", unique = false, children }) {
  return (
    <div className={`${CHARTE_CLIENT} kc sans-barre kc-auth`}>
      <header className={`${CHARTE_CLIENT} kc-top`}>
        <Link href="/particulier" className="kc-w" aria-label="Koji, accueil"><KojiWordmark height={13} /></Link>
        <nav aria-hidden="true" />
        <span className="kc-u">Particulier</span>
      </header>
      <header className={`${CHARTE_CLIENT} kc-bar`}>
        <Link className="kc-b" aria-label="Retour" href={retour}>‹</Link>
        <div><strong>{titre}</strong>{sousTitre ? <small>{sousTitre}</small> : null}</div>
      </header>
      <main className="kc-m">
        {unique ? (
          <div className="kc-auth-unique">
            <div className="kc3-sp">
              <div className="kc3-spc">{children(false)}</div>
              {aside ? <aside className="kc3-a">{aside}</aside> : null}
            </div>
          </div>
        ) : null}
        {unique ? null : <div className="kc-d">
          <div className="kc3-sp">
            <div className="kc3-spc">{children(false)}</div>
            {aside ? <aside className="kc3-a">{aside}</aside> : null}
          </div>
        </div>}
        {unique ? null : (
          <div className="kc-t kc-body">
            {children(true)}
          </div>
        )}
      </main>
    </div>
  );
}

export function OeilIcone({ ouvert }) {
  return ouvert ? (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
    </svg>
  ) : (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  );
}

/** Champ mot de passe avec bouton « afficher ». */
export function ChampMotDePasse({ id, label, value, onChange, visible, onBascule, autoComplete = "current-password", placeholder = "", autoFocus = false, aDroite = null }) {
  return (
    <div className="kc-fld">
      {aDroite ? <div className="kc-auth-ligne"><label htmlFor={id}>{label}</label>{aDroite}</div> : <label htmlFor={id}>{label}</label>}
      <div className="kc-auth-mdp">
        <input id={id} type={visible ? "text" : "password"} value={value} onChange={onChange} autoComplete={autoComplete} placeholder={placeholder} autoFocus={autoFocus} />
        <button type="button" className="kc-auth-oeil" onClick={onBascule} aria-label="Afficher ou masquer le mot de passe"><OeilIcone ouvert={visible} /></button>
      </div>
    </div>
  );
}
