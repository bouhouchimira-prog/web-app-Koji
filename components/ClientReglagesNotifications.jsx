"use client";

import { useEffect, useState } from "react";
import { FAMILLES_NOTIFICATIONS, PREFERENCES_DEFAUT } from "../lib/notifications-particulier-envoi";

// Koji Client · réglages des notifications (maquettes CLI-03 et CLI-06) :
// les quatre familles envoyées sur le téléphone, « Par e-mail aussi » et
// « Masquer le contenu sur l'écran verrouillé », lus et enregistrés par
// /api/client/notifications/preferences. Les mêmes dans Paramètres et dans
// Profil › Notifications (audit du 1er déc., n° 48).

function Bascule({ titre, detail, actif, onChange, desactive }) {
  return (
    <button type="button" role="switch" aria-checked={actif} className="kc3-row" disabled={desactive} onClick={() => onChange(!actif)}>
      <div><strong>{titre}</strong>{detail ? <small>{detail}</small> : null}</div>
      <span className={`kc3-sw${actif ? " on" : ""}`} aria-hidden="true" />
    </button>
  );
}

// Les réglages s'enregistrent dès qu'un interrupteur change ; en cas
// d'échec, l'interrupteur revient où il était et le dit. Lus une fois pour
// la page (la liste peut être affichée en deux mises en page).
export function useReglagesNotifications(actifCompte) {
  const [prefs, setPrefs] = useState(null);
  const [erreur, setErreur] = useState("");

  useEffect(() => {
    if (!actifCompte) return undefined;
    let actif = true;
    fetch("/api/client/notifications/preferences", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r)))
      .then((d) => { if (actif) setPrefs({ ...PREFERENCES_DEFAUT, ...(d.preferences || {}) }); })
      .catch(() => { if (actif) setErreur("Impossible de lire vos réglages de notifications."); });
    return () => { actif = false; };
  }, [actifCompte]);

  async function changer(cle, valeur) {
    const avant = prefs;
    setPrefs({ ...prefs, [cle]: valeur });
    setErreur("");
    try {
      const r = await fetch("/api/client/notifications/preferences", { method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ [cle]: valeur }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "");
      setPrefs({ ...PREFERENCES_DEFAUT, ...(d.preferences || {}) });
    } catch (err) {
      setPrefs(avant);
      setErreur(err?.message || "Réglage non enregistré. Réessayez.");
    }
  }

  return { prefs, erreur, changer };
}

export function ClientReglagesNotifications({ email, reglages: { prefs, erreur, changer } }) {
  const p = prefs || PREFERENCES_DEFAUT;
  return (
    <>
      <div className="kc3-row fixe"><div><strong>Dans Koji</strong><small>toujours : ici et sur la cloche, en haut de l&apos;écran</small></div></div>
      <p className="kc3-sec">Sur le téléphone (app Koji)</p>
      {FAMILLES_NOTIFICATIONS.map((f) => (
        <Bascule key={f.cle} titre={f.titre} detail={f.detail} actif={p[f.cle]} desactive={!prefs} onChange={(v) => changer(f.cle, v)} />
      ))}
      <Bascule titre="Par e-mail aussi" detail={email ? `les familles activées, aussi à ${email}` : "les familles activées, aussi par e-mail"} actif={p.email} desactive={!prefs} onChange={(v) => changer("email", v)} />
      <Bascule titre="Masquer le contenu sur l'écran verrouillé" detail="le téléphone affiche seulement « Vous avez une nouvelle notification. »" actif={p.masquerContenu} desactive={!prefs} onChange={(v) => changer("masquerContenu", v)} />
      {erreur ? <p className="kc3-err" role="alert">{erreur}</p> : null}
      <p className="kc-s">Sur le téléphone, l&apos;app Koji doit aussi avoir l&apos;autorisation d&apos;envoyer des notifications. Une urgence arrive toujours sur le téléphone. Jamais de publicité.</p>
    </>
  );
}
