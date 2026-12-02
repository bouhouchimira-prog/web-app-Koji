"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ClientTopbar, CHARTE_CLIENT } from "../../../components/ClientTopbar";
import { ClientDonnees, ClientSuppression } from "../../../components/ClientDonnees";
import { FAMILLES_NOTIFICATIONS, PREFERENCES_DEFAUT } from "../../../lib/notifications-particulier-envoi";
import { deconnecterNavigateur } from "../../../lib/deconnexion-navigateur";
import "../cli03.css";
import { LienConnexionRetour } from "../../../components/LienConnexionRetour";

// Koji Client · Paramètres (maquette CLI-06) : notifications, langue, mes
// données (télécharger, supprimer mon compte), pages légales. Notifications :
// les quatre familles envoyées sur le téléphone, « Par e-mail aussi » et
// « Masquer le contenu sur l'écran verrouillé », lus et enregistrés par
// /api/client/notifications/preferences (règles :
// lib/notifications-particulier-envoi.js). Sur ordinateur, les autres
// réglages sont aussi dans Profil.

function compteLocal() {
  if (typeof window === "undefined") return null;
  try { return JSON.parse(localStorage.getItem("koji-user") || "null"); } catch { return null; }
}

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
// la page (la liste est affichée en deux mises en page).
function useReglagesNotifications(actifCompte) {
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

function Notifications({ email, reglages: { prefs, erreur, changer } }) {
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

function Parametres() {
  const router = useRouter();
  const params = useSearchParams();
  const suppression = params.get("rubrique") === "suppression";
  const [nom, setNom] = useState("");
  const [email, setEmail] = useState("");
  const [connecte, setConnecte] = useState(true);
  const reglages = useReglagesNotifications(connecte);

  useEffect(() => {
    const c = compteLocal();
    if (!c?.id) { setConnecte(false); return; }
    setNom([c.personal?.firstName, c.personal?.lastName].filter(Boolean).join(" ") || c.name || "");
    setEmail(String(c.email || ""));
  }, []);

  async function deconnexion(partout = false) {
    // Ferme aussi la session Google ou Apple du navigateur (audit n° 27) ;
    // « partout » : aussi les autres appareils (lot E, audit n° 29).
    await deconnecterNavigateur({ partout });
    router.push("/login?type=particulier");
  }

  if (!connecte) {
    return (
      <div className={`${CHARTE_CLIENT} kc sans-barre`}>
        <header className={`${CHARTE_CLIENT} kc-bar`} style={{ display: "flex" }}>
          <div><strong>Paramètres</strong><small>connexion nécessaire</small></div>
        </header>
        <main className="kc-m">
          <div className="kc-body" style={{ maxWidth: 520 }}>
            <p className="kc-p">Connectez-vous pour régler votre compte.</p>
            <LienConnexionRetour />
          </div>
        </main>
      </div>
    );
  }

  const contenu = suppression ? (
    <ClientSuppression onGarder={() => router.push("/client/parametres")} />
  ) : (
    <>
      <p className="kc3-sec">Notifications</p>
      <Notifications email={email} reglages={reglages} />
      <p className="kc3-sec">Langue</p>
      <div className="kc3-row fixe"><div><strong>Français</strong><small>les messages des compagnons vous arrivent en français</small></div></div>
      <p className="kc3-sec">Mes données</p>
      <ClientDonnees lienSupprimer="/client/parametres?rubrique=suppression" />
      <p className="kc-s" style={{ marginTop: 6 }}>
        <Link className="kc3-lien" href="/legal/conditions-particuliers">Conditions particuliers</Link>, <Link className="kc3-lien" href="/legal/confidentialite">confidentialité</Link> et <Link className="kc3-lien" href="/legal/cookies">cookies</Link> : pages légales.
      </p>
      <p className="kc-s"><button type="button" className="kc3-lien" onClick={() => deconnexion()}>Se déconnecter</button> · <button type="button" className="kc3-lien" onClick={() => deconnexion(true)}>Se déconnecter de tous les appareils</button></p>
    </>
  );

  return (
    <div className={`${CHARTE_CLIENT} kc`}>
      <ClientTopbar titre={suppression ? "Supprimer mon compte" : "Paramètres"} sousTitre={nom} backHref={suppression ? "/client/parametres" : "/client/profil"} />
      <main className="kc-m">
        <div className="kc-d">
          <h1 className="kc-h">{suppression ? "Supprimer mon compte" : "Paramètres"}</h1>
          <div className="kc3-cols large">
            <div className="kc3-list" style={{ maxWidth: 640 }}>{contenu}</div>
            <aside className="kc3-a">
              <h3>Sur ordinateur</h3>
              <p>Vos coordonnées, votre logement et vos données se règlent aussi depuis <Link className="kc3-lien" href="/client/profil">Profil</Link>.</p>
              <h3>Une question ?</h3>
              <p><Link className="kc3-lien" href="/client/aide">Aide</Link> · contact@getkoji.io</p>
            </aside>
          </div>
        </div>
        <div className="kc-t kc-body">{contenu}</div>
      </main>
    </div>
  );
}

export default function ClientParametresPage() {
  return <Suspense fallback={null}><Parametres /></Suspense>;
}
