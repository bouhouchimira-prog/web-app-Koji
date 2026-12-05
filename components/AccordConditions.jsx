"use client";

import { useEffect, useState } from "react";
import { DM_Sans, Shippori } from "../app/fonts";
import { LIBELLE_ACCORD, VERSION_CONDITIONS } from "../lib/consentement-inscription";
import { deconnecterNavigateur } from "../lib/deconnexion-navigateur";

// Koji Client : accord aux conditions d'un compte déjà ouvert (décision du
// 5 déc. 2026 : tout compte, du site comme de l'app, porte un accord). Posé
// sur toutes les pages /client (app/client/layout.jsx). Si le compte
// connecté n'a aucun accord enregistré (compte d'avant le 2 déc., espace
// créé par une app qui ne le transmettait pas), cette fenêtre le demande
// avant de laisser continuer. Visiteur sans session : rien ne s'affiche.
// L'app Koji fait la même demande, avec les mêmes textes
// (mobile/lib/features/auth/conditions_site.dart).
export function AccordConditions() {
  const [conditions, setConditions] = useState(null);
  const [coche, setCoche] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");

  useEffect(() => {
    let vivant = true;
    fetch("/api/client/consentement", { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (vivant && data?.requis) setConditions(data.conditions || {}); })
      .catch(() => { /* hors ligne : la demande reviendra à la prochaine page */ });
    return () => { vivant = false; };
  }, []);

  if (!conditions) return null;

  async function accepter(event) {
    event.preventDefault();
    if (!coche || envoi) return;
    setEnvoi(true);
    setErreur("");
    try {
      const r = await fetch("/api/client/consentement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ consentement: true, version: conditions.version || VERSION_CONDITIONS, depuis: "site" })
      });
      if (!r.ok) throw new Error();
      setConditions(null);
    } catch {
      setErreur("L'accord n'a pas été enregistré. Vérifiez votre connexion et réessayez.");
      setEnvoi(false);
    }
  }

  async function quitter() {
    await deconnecterNavigateur().catch(() => {});
    window.location.assign("/particulier");
  }

  const lien = { color: "#101529", textDecoration: "underline", fontWeight: 600 };
  return (
    <div
      className={`${DM_Sans.variable} ${Shippori.variable}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="kc-accord-titre"
      style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(16,21,41,.55)", display: "grid", placeItems: "center", padding: 16, fontFamily: "var(--lp-font),'DM Sans',Arial,sans-serif" }}
    >
      <form onSubmit={accepter} style={{ background: "#F8F6F1", color: "#101529", border: "1px solid #101529", width: "100%", maxWidth: 480, maxHeight: "100%", overflowY: "auto", padding: 24, display: "flex", flexDirection: "column", gap: 14 }}>
        <h2 id="kc-accord-titre" style={{ fontFamily: "var(--lc-serif),'Shippori Mincho',Georgia,serif", fontSize: 24, fontWeight: 600, lineHeight: 1.2, margin: 0 }}>Conditions de Koji</h2>
        <p style={{ fontSize: 14, lineHeight: 1.5, margin: 0 }}>Pour continuer à utiliser votre espace, acceptez les conditions d'utilisation et la politique de confidentialité. Vos projets et vos documents ne changent pas.</p>
        <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14, lineHeight: 1.45, cursor: "pointer" }}>
          <input id="kc-accord-case" type="checkbox" checked={coche} onChange={(e) => { setCoche(e.target.checked); setErreur(""); }} style={{ marginTop: 3, width: 18, height: 18, flexShrink: 0, accentColor: "#101529" }} />
          <span>{conditions.libelle || LIBELLE_ACCORD}</span>
        </label>
        <p style={{ fontSize: 13, margin: 0, display: "flex", flexWrap: "wrap", gap: "6px 16px" }}>
          <a style={lien} href={conditions.lienConditions || "/legal/conditions-particuliers"} target="_blank" rel="noreferrer">Lire les conditions</a>
          <a style={lien} href={conditions.lienConfidentialite || "/legal/confidentialite"} target="_blank" rel="noreferrer">Lire la politique de confidentialité</a>
        </p>
        {conditions.information ? <p style={{ fontSize: 12, lineHeight: 1.5, color: "#6B6A66", margin: 0 }}>{conditions.information}</p> : null}
        {erreur ? <p role="alert" style={{ fontSize: 13, border: "1px solid #101529", background: "#FFFFFF", padding: "9px 12px", margin: 0 }}>{erreur}</p> : null}
        <button type="submit" disabled={!coche || envoi} style={{ height: 48, border: 0, background: "#101529", color: "#FFFFFF", fontWeight: 600, fontSize: 15, cursor: !coche || envoi ? "default" : "pointer", opacity: !coche || envoi ? 0.45 : 1 }}>
          {envoi ? "Enregistrement…" : "Accepter et continuer"}
        </button>
        <button type="button" onClick={quitter} style={{ background: "none", border: 0, padding: 0, color: "#101529", textDecoration: "underline", fontSize: 13, cursor: "pointer", alignSelf: "flex-start" }}>
          Je n'accepte pas : me déconnecter
        </button>
      </form>
    </div>
  );
}
