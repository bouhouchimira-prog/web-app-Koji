"use client";

import { useEffect, useState } from "react";

// Koji Client · « Mes données » (maquettes CLI-03 et CLI-06) : télécharger
// ses données (/api/account/export, RGPD art. 20), ses documents PDF
// (devis signés et factures, /api/client/documents, audit n° 56) et demander la
// suppression du compte (/api/account/deletion-request, RGPD art. 17 :
// demande enregistrée, traitée par l'équipe sous 30 jours ; devis et
// factures restent chez chaque entreprise pendant la durée légale).

const Doc = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6zM14 3v5h5" /></svg>;

function useExport() {
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState("");
  async function telecharger() {
    setEnCours(true);
    setErreur("");
    try {
      const r = await fetch("/api/account/export", { credentials: "same-origin" });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "Téléchargement impossible.");
      const blob = new Blob([JSON.stringify(data.export, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `koji-mes-donnees-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErreur(e.message || "Téléchargement impossible.");
    } finally {
      setEnCours(false);
    }
  }
  return { enCours, erreur, telecharger };
}

// Audit n° 57 : le même libellé exact que l'app.
export const DETAIL_EXPORT = "projets, devis, messages, en un fichier";

// « Télécharger mes documents » : devis signés et factures en PDF, réunis
// dans une archive ZIP (audit n° 56, maquette CLI-06 « 8 fichiers »).
function LigneDocuments() {
  const [resume, setResume] = useState("");
  const [nombre, setNombre] = useState(null);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState("");
  useEffect(() => {
    let actif = true;
    fetch("/api/client/documents?resume=1", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (actif && d) { setResume(d.resume || ""); setNombre(d.nombre ?? null); } })
      .catch(() => {});
    return () => { actif = false; };
  }, []);
  async function telecharger() {
    setEnCours(true);
    setErreur("");
    try {
      const r = await fetch("/api/client/documents", { credentials: "same-origin" });
      if (!r.ok) {
        const data = await r.json().catch(() => ({}));
        throw new Error(data.error || "Téléchargement impossible.");
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `koji-mes-documents-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErreur(e.message || "Téléchargement impossible.");
    } finally {
      setEnCours(false);
    }
  }
  return (
    <>
      <button type="button" className="kc3-row" onClick={telecharger} disabled={enCours || nombre === 0}>
        <span className="ic"><Doc /></span>
        <div><strong>Télécharger mes documents</strong><small>{enCours ? "préparation de l'archive…" : `devis signés et factures en PDF${resume ? ` · ${resume}` : ""}`}</small></div>
        <span aria-hidden="true">›</span>
      </button>
      {erreur ? <p className="kc3-err" role="alert">{erreur}</p> : null}
    </>
  );
}

function LigneTelecharger({ libelle = "Télécharger mes données", detail = DETAIL_EXPORT }) {
  const { enCours, erreur, telecharger } = useExport();
  return (
    <>
      <button type="button" className="kc3-row" onClick={telecharger} disabled={enCours}>
        <span className="ic"><Doc /></span>
        <div><strong>{libelle}</strong><small>{enCours ? "préparation du fichier…" : detail}</small></div>
        <span aria-hidden="true">›</span>
      </button>
      {erreur ? <p className="kc3-err" role="alert">{erreur}</p> : null}
    </>
  );
}

// Liste « Mes données » : télécharger, puis l'entrée vers la suppression.
export function ClientDonnees({ onSupprimer, lienSupprimer }) {
  const contenu = <div><strong>Supprimer mon compte</strong><small>sous 30 jours ; les factures restent chez l'entreprise</small></div>;
  return (
    <div className="kc3-list">
      <LigneTelecharger />
      <LigneDocuments />
      {lienSupprimer
        ? <a className="kc3-row" href={lienSupprimer}>{contenu}<span aria-hidden="true">›</span></a>
        : <button type="button" className="kc3-row" onClick={onSupprimer}>{contenu}<span aria-hidden="true">›</span></button>}
    </div>
  );
}

// Écran « Supprimer mon compte » : délai, documents à télécharger avant,
// case explicite non cochée, bouton de suppression en contour.
export function ClientSuppression({ onGarder }) {
  const [compris, setCompris] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [fait, setFait] = useState(false);
  const [erreur, setErreur] = useState("");

  async function supprimer() {
    if (!compris) return;
    setEnvoi(true);
    setErreur("");
    try {
      const r = await fetch("/api/account/deletion-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ reason: "", accountType: "particulier" })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "La demande n'est pas partie. Réessayez.");
      setFait(true);
    } catch (e) {
      setErreur(e.message || "La demande n'est pas partie. Réessayez.");
    } finally {
      setEnvoi(false);
    }
  }

  if (fait) {
    return (
      <div className="kc3-list" role="status">
        <p className="kc-p"><b>Demande enregistrée.</b> Vos projets, messages et photos seront effacés sous 30 jours.</p>
        <p className="kc-s">Pour l'annuler d'ici là, écrivez à <a className="kc3-lien" href="mailto:contact@getkoji.io">contact@getkoji.io</a>.</p>
      </div>
    );
  }

  return (
    <div className="kc3-list">
      <p className="kc-p">Vos projets, messages et photos seront effacés sous 30 jours. Pour changer d'avis avant, écrivez à contact@getkoji.io.</p>
      <div className="kc-info">Les devis signés et les factures sont conservés par chaque entreprise pendant la durée légale ; vous pouvez les télécharger avant.</div>
      <LigneDocuments />
      <LigneTelecharger libelle="Télécharger mes données" detail={DETAIL_EXPORT} />
      <label className="kc-ck">
        <input type="checkbox" checked={compris} onChange={(e) => setCompris(e.target.checked)} />
        <span>{compris ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l5 5L20 6" /></svg> : null}</span>
        Je comprends que mon compte et mes projets seront supprimés
      </label>
      {erreur ? <p className="kc3-err" role="alert">{erreur}</p> : null}
      <button type="button" className="kc3-del" onClick={supprimer} disabled={!compris || envoi}>{envoi ? "Envoi…" : "Supprimer mon compte"}</button>
      <button type="button" className="kc-sec" onClick={onGarder}>Garder mon compte</button>
    </div>
  );
}
