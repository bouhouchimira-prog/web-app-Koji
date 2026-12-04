"use client";

import { useState } from "react";

// « Prévenir le support » sous un « Réessayer » (maquette PRO-19 « Quelque
// chose n'a pas marché », audit outils n° 67) : un signalement technique à
// l'équipe Koji (/api/support/report), avec la page concernée. Même texte
// que l'app (mobile/lib/apps/client/client_prevenir_support.dart).
export function messageSupportErreur(page) {
  return `Koji Client : un écran ne se charge pas (« Réessayer » sans succès). Page : ${page}.`;
}

export function PrevenirSupport({ page = "" }) {
  const [etat, setEtat] = useState("");
  const lieu = page || (typeof window !== "undefined" ? window.location.pathname : "");

  async function prevenir() {
    if (etat === "envoi") return;
    setEtat("envoi");
    try {
      const r = await fetch("/api/support/report", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: messageSupportErreur(lieu), page: lieu, accountType: "particulier" })
      });
      setEtat(r.ok ? "ok" : "erreur");
    } catch {
      setEtat("erreur");
    }
  }

  if (etat === "ok") return <small className="kc-s" role="status">Merci : l'équipe Koji est prévenue.</small>;
  return (
    <button type="button" className="kc3-lien" style={{ background: "none", border: 0, padding: 0, cursor: "pointer", font: "inherit", fontSize: 13, textDecoration: "underline", textUnderlineOffset: 3, color: "inherit" }} onClick={prevenir} disabled={etat === "envoi"}>
      {etat === "envoi" ? "Envoi…" : etat === "erreur" ? "Prévenir le support (pas parti, réessayer)" : "Prévenir le support"}
    </button>
  );
}
