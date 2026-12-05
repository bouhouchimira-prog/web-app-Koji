"use client";

import { useEffect, useState } from "react";

// Koji Client · bandeau « Hors ligne » (maquette PRO-19, audit du 1er déc.,
// n° 66), en haut de toutes les pages de l'espace client : le navigateur
// a perdu le réseau. Ce qui est saisi reste dans la page (rien n'est
// effacé) ; on l'envoie au retour du réseau. Même texte que l'app Koji.

export const TEXTE_HORS_LIGNE = "Hors ligne · ce que vous avez saisi reste à l'écran ; envoyez-le au retour du réseau";

export function BandeauHorsLigne() {
  const [horsLigne, setHorsLigne] = useState(false);
  useEffect(() => {
    const maj = () => setHorsLigne(typeof navigator !== "undefined" && navigator.onLine === false);
    maj();
    window.addEventListener("online", maj);
    window.addEventListener("offline", maj);
    return () => {
      window.removeEventListener("online", maj);
      window.removeEventListener("offline", maj);
    };
  }, []);
  if (!horsLigne) return null;
  return (
    <div role="status" aria-live="polite" style={{ position: "sticky", top: 0, zIndex: 60, background: "#5B5F66", color: "#fff", fontSize: 13, fontWeight: 600, textAlign: "center", padding: "8px 16px" }}>
      {TEXTE_HORS_LIGNE}
    </div>
  );
}
