"use client";

import { INFORMATION_RGPD, LIEN_CONDITIONS, LIEN_CONFIDENTIALITE } from "../lib/consentement-inscription";

// Case « J'accepte les conditions… » (jamais pré-cochée) et information RGPD
// courte, pour l'inscription d'un particulier (formulaire, Google, Apple).
// Audit du 1er déc. 2026, n° 13.
export function ConsentementInscription({ coche, onChange, compact = false }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 13, color: "var(--ink)", lineHeight: 1.45, cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={Boolean(coche)}
          onChange={(e) => onChange(e.target.checked)}
          style={{ marginTop: 2, width: 16, height: 16, flexShrink: 0 }}
          required
        />
        <span>
          J'accepte les{" "}
          <a className="link" href={LIEN_CONDITIONS} target="_blank" rel="noreferrer">conditions d'utilisation</a>
          {" "}et la{" "}
          <a className="link" href={LIEN_CONFIDENTIALITE} target="_blank" rel="noreferrer">politique de confidentialité</a>
          {" "}de Koji.
        </span>
      </label>
      {compact ? null : (
        <p style={{ fontSize: 12, color: "var(--grey)", lineHeight: 1.5, margin: 0 }}>{INFORMATION_RGPD}</p>
      )}
    </div>
  );
}
