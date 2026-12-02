"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CHARTE_CLIENT } from "./ClientTopbar";

// Page introuvable (maquette PRO-19, états techniques). Dans l'espace
// Koji Client (/client/…), la charte client et le retour à « Mes projets »
// (audit du 1er déc., n° 65) ; ailleurs, le gabarit Koji Pro.
export function PageIntrouvable() {
  const chemin = usePathname() || "";
  if (chemin === "/client" || chemin.startsWith("/client/")) {
    return (
      <div className={`${CHARTE_CLIENT} kc sans-barre`}>
        <header className={`${CHARTE_CLIENT} kc-bar`} style={{ display: "flex" }}>
          <Link href="/client" className="kc-b" aria-label="Retour à mes projets">‹</Link>
          <div><strong>Page introuvable</strong></div>
        </header>
        <main className="kc-m">
          <div className="kc-body" style={{ maxWidth: 520 }}>
            <h1 className="kc-h">Cette page n'existe plus</h1>
            <p className="kc-p">Le lien est peut-être ancien. Vos projets, vos messages et vos documents sont toujours là.</p>
            <Link className="kc-btn" href="/client">Retour à mes projets</Link>
          </div>
        </main>
      </div>
    );
  }
  return (
    <div className="pro public-pro wide">
      <div className="head">
        <div className="stack">
          <span className="eyebrow">Erreur 404</span>
          <h1>Cette page n'existe plus</h1>
          <span className="muted">Le lien est peut-être ancien. Revenez à l'accueil ou cherchez dans Koji.</span>
        </div>
        <div className="hact">
          <Link href="/" className="btn btn-main">Retour à l'accueil</Link>
          <Link href="/?koji=1" className="btn btn-sec">Rechercher</Link>
        </div>
      </div>
    </div>
  );
}
