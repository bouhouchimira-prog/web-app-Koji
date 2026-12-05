"use client";

import { useRef, useState } from "react";
import { fichierPourEnvoi } from "../lib/fichier-client";

// Pièces jointes des fils du Radar (audit du 1er déc., messagerie ligne 20)
// : « Joindre une photo ou un PDF » (bouton atteignable au clavier, qui
// ouvre le sélecteur) et la liste des pièces d'un message. Photo réduite à
// 2 000 px, PDF de 3 Mo au plus (lib/fichier-client.js).

export function BoutonPiece({ onPiece, disabled = false, className = "link", libelle = "Joindre une photo ou un PDF" }) {
  const input = useRef(null);
  const [lecture, setLecture] = useState(false);
  const [erreur, setErreur] = useState("");
  async function choisi(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setErreur("");
    setLecture(true);
    try {
      const dataUrl = await fichierPourEnvoi(file);
      const nom = /\.pdf$/i.test(file.name) || file.type === "application/pdf" ? file.name : file.name.replace(/\.[^.]+$/, "") + ".jpg";
      await onPiece({ nom, dataUrl });
    } catch (e) {
      setErreur(e.message || "La pièce jointe n'est pas partie.");
    } finally {
      setLecture(false);
    }
  }
  return (
    <>
      <button type="button" className={className} onClick={() => input.current?.click()} disabled={disabled || lecture}>
        {lecture ? "Envoi de la pièce…" : libelle}
      </button>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" hidden onChange={choisi} tabIndex={-1} aria-hidden="true" />
      {erreur ? <span role="alert" className="err">{erreur}</span> : null}
    </>
  );
}

export function PiecesMessage({ pieces = [], className = "" }) {
  if (!pieces?.length) return null;
  return (
    <span className={className} style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
      {pieces.map((p, i) => (p.url ? (
        p.type?.startsWith("image/")
          ? <a key={i} href={p.url} target="_blank" rel="noopener noreferrer"><img src={p.url} alt={p.nom} style={{ maxWidth: 180, maxHeight: 140, display: "block", borderRadius: 4 }} /></a>
          : <a key={i} href={p.url} target="_blank" rel="noopener noreferrer">{p.nom}</a>
      ) : <span key={i}>{p.nom}</span>))}
    </span>
  );
}
