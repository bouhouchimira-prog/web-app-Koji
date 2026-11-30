"use client";

import { useState } from "react";

// « Recevoir un nouveau lien » (maquette CLI-07) : l'e-mail donné à
// l'entreprise, un bouton ; la réponse ne dit jamais si l'adresse existe
// (app/api/signatures/nouveau-lien). Sur la page d'un lien non valide et
// sur la connexion quand le lien a expiré.
export function NouveauLienSignature({ titre = "Recevoir un nouveau lien" }) {
  const [email, setEmail] = useState("");
  const [etat, setEtat] = useState("saisie"); // saisie | envoi | envoye
  const [message, setMessage] = useState("");
  const [erreur, setErreur] = useState("");

  async function envoyer(e) {
    e.preventDefault();
    if (!email.trim()) return;
    setEtat("envoi");
    setErreur("");
    try {
      const r = await fetch("/api/signatures/nouveau-lien", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErreur(data.error || "La demande n'a pas pu être envoyée.");
        setEtat("saisie");
        return;
      }
      setMessage(data.message || "");
      setEtat("envoye");
    } catch {
      setErreur("La demande n'a pas pu être envoyée. Vérifiez votre connexion.");
      setEtat("saisie");
    }
  }

  if (etat === "envoye") {
    return (
      <div className="kc-info" role="status">{message}</div>
    );
  }

  return (
    <form className="ksg-nl" onSubmit={envoyer}>
      <div className="kc-fld">
        <label htmlFor="ksg-nl-email">{titre} · e-mail donné à l'entreprise</label>
        <input
          id="ksg-nl-email"
          type="email"
          value={email}
          onChange={(e) => { setEmail(e.target.value); setErreur(""); }}
          placeholder="vous@exemple.fr"
          autoComplete="email"
          required
        />
      </div>
      {erreur ? <p className="kc3-err" role="alert">{erreur}</p> : null}
      <button type="submit" className="kc-btn" disabled={etat === "envoi" || !email.trim()}>
        {etat === "envoi" ? "Envoi…" : "Recevoir le lien"}
      </button>
      <p className="kc-s">Si un devis vous attend, le lien revient par e-mail ; sinon rien n'est envoyé et nous ne disons pas si l'adresse existe.</p>
    </form>
  );
}
