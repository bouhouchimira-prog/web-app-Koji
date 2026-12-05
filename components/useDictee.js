"use client";

import { useEffect, useRef, useState } from "react";

// Dictée (maquette PRO-13.5 « texte libre ou voix ») : la reconnaissance
// vocale du navigateur quand il en a une (Chrome, Edge, Safari), sinon rien
// n'apparaît. Même règles que l'assistant du Radar
// (app/client/radar/new/page.jsx) : français, résultat final seulement, le
// texte reconnu s'ajoute au champ et la personne relit avant d'envoyer.
// Aucun son ni texte ne part chez Koji : c'est le navigateur qui reconnaît.

export function reconnaissanceVocale() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

/** Ajoute le texte dicté à la suite de ce qui est déjà écrit. */
export function ajouterDictee(avant = "", dicte = "") {
  const a = String(avant || "").trim();
  const d = String(dicte || "").trim();
  if (!d) return String(avant || "");
  return a ? `${a} ${d}` : d;
}

/**
 * { dispo, actif, basculer, erreur } ; `onTexte(texte)` reçoit chaque
 * phrase reconnue.
 */
export function useDictee(onTexte) {
  const [dispo, setDispo] = useState(false);
  const [actif, setActif] = useState(false);
  const [erreur, setErreur] = useState("");
  const ref = useRef(null);
  const rappel = useRef(onTexte);
  rappel.current = onTexte;

  useEffect(() => {
    setDispo(Boolean(reconnaissanceVocale()));
    return () => { try { ref.current?.abort(); } catch { /* rien */ } };
  }, []);

  function basculer() {
    const Reconnaissance = reconnaissanceVocale();
    if (!Reconnaissance) return;
    if (actif) { try { ref.current?.stop(); } catch { /* rien */ } return; }
    setErreur("");
    try {
      const r = new Reconnaissance();
      r.lang = "fr-FR";
      r.interimResults = false;
      r.maxAlternatives = 1;
      r.onresult = (e) => {
        const texte = Array.from(e.results || []).map((res) => res[0]?.transcript || "").join(" ").trim();
        if (texte) rappel.current?.(texte);
      };
      r.onerror = (e) => {
        if (e?.error === "not-allowed" || e?.error === "service-not-allowed") setErreur("Autorisez le micro dans votre navigateur pour dicter, ou écrivez votre réponse.");
      };
      r.onend = () => setActif(false);
      ref.current = r;
      setActif(true);
      r.start();
    } catch {
      setActif(false);
    }
  }

  return { dispo, actif, basculer, erreur };
}
