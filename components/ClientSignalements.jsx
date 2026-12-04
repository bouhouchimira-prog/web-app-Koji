"use client";

import { useEffect, useState } from "react";
import { apiGet } from "../lib/client-api";

// « Vos signalements » (maquette PRO-02.3 vue par le client, audit outils
// n° 25) : ce que le client a signalé sur le chantier, avec son numéro (R2…)
// et où en est la réserve. [cle] change quand un nouveau signalement part :
// la liste est relue.
export function ClientSignalements({ quoteId, cle = 0 }) {
  const [liste, setListe] = useState([]);
  useEffect(() => {
    if (!quoteId) return;
    apiGet(`/api/client/reserves?quoteId=${encodeURIComponent(quoteId)}`)
      .then((x) => setListe(Array.isArray(x.signalements) ? x.signalements : []))
      .catch(() => null);
  }, [quoteId, cle]);
  if (!liste.length) return null;
  return (
    <section className="ccd-section cfc" id="signalements">
      <h2>Vos signalements</h2>
      {liste.map((s) => (
        <div key={s.id} className="cfc-row">
          <span>
            <b>{s.numero ? `${s.numero} · ` : ""}{s.titre}</b>
            <small>{s.detail ? `${s.detail} · ` : ""}{s.libelle}</small>
          </span>
        </div>
      ))}
    </section>
  );
}
