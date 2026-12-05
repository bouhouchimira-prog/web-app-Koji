"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ClientTopbar, CHARTE_CLIENT } from "../../../components/ClientTopbar";
import { cleFil, heureBulle, heureFil } from "../../../lib/notifications-client";
import { dernierVu } from "../../../lib/messages-pro";
import { BoutonPiece } from "../../../components/PieceJointe";
import { MESSAGE_ADRESSE_VISITE } from "../../../lib/adresse-demande";
import { AdresseVisiteChamp } from "../../../components/AdresseVisiteChamp";
import "../cli03.css";
import "../cli-complements.css";
import { LienConnexionRetour } from "../../../components/LienConnexionRetour";
import { nomFichierIcs, telechargerIcs, visiteIcs, visitesConfirmees } from "../../../lib/agenda-ics";
import { PrevenirSupport } from "../../../components/PrevenirSupport";

// Koji Client · Messages (maquette CLI-03). Un fil par entreprise et par
// demande : liste à gauche et fil à droite sur ordinateur, fil plein écran
// sur téléphone (/client/messages?fil=offre:entreprise). Les fils viennent
// de /api/client/messages (session du particulier), l'envoi de
// /api/marketplace/offres/[id]/messages, comme sur la fiche du projet :
// message, réponse à un rendez-vous proposé, rendez-vous proposé par le
// client, photos débloquées pour une entreprise.
//
// Traduction : côté Pro, un message écrit dans la langue de l'artisan part
// en français ; l'original et sa langue sont gardés (champ `traduction`) :
// « traduit du portugais · voir l'original ». Le nom de la personne qui
// écrit n'apparaît que s'il est enregistré avec le message.
//
// Lot C (2 déc.) : aussi les fils des devis (« devis:<id> », ce que
// l'entreprise écrit depuis Messages pendant le chantier) et des demandes
// KojiPage (« kojipage:<id> », visite à confirmer avec l'adresse exacte),
// envoyés par /api/client/messages. Proposer un rendez-vous, débloquer ses
// photos, Signaler et Bloquer restent propres aux fils Radar.
//
// Bloquer (App Store, règle 1.2, comme l'app Koji) : « Bloquer cette
// entreprise » passe par /api/client/blocages (lib/blocages.js) et vaut
// pour toutes vos demandes ; ses messages sont masqués, elle ne peut plus
// vous écrire ; l'équipe Koji est prévenue. « Débloquer » dans le fil.

const Envoyer = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l16-8-6 16-2-7z" /></svg>;

const nomDe = (c) => c?.entrepriseSnapshot?.raisonSociale || "Entreprise";
const dernier = (c) => c?.messages?.[c.messages.length - 1] || null;

function useOrdinateur() {
  const [ordinateur, setOrdinateur] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(min-width: 900px)");
    const maj = () => setOrdinateur(m.matches);
    maj();
    m.addEventListener("change", maj);
    return () => m.removeEventListener("change", maj);
  }, []);
  return ordinateur;
}

function Bulle({ m, reponduA, onRdv, envoi, adresse, vu }) {
  const sortant = m.senderType === "particulier";
  const proposition = m.kind === "rdv_proposal" && !sortant;
  const [original, setOriginal] = useState(false);
  const tr = m.traduction;
  return (
    <div className={`kc3-bub ${sortant ? "out" : "in"}${proposition ? " rdv" : ""}`}>
      {m.auteur ? <b>{m.auteur}</b> : null}
      {m.message}
      {tr && original ? <span className="kcx-orig" dir={tr.sens === "rtl" ? "rtl" : "auto"}>Original : {tr.original}</span> : null}
      {(m.pieces || []).length ? (
        <span className="kcx-orig">
          {m.pieces.map((p, i) => (p.url
            ? <a key={i} className="kc3-lien" href={p.url} target="_blank" rel="noopener noreferrer">{p.nom}</a>
            : <span key={i}>{p.nom}</span>)).reduce((acc, el, i) => (i ? [...acc, " · ", el] : [el]), [])}
        </span>
      ) : null}
      {m.kind === "rdv_proposal" && sortant && !reponduA.has(m.id) ? <small>En attente de la réponse de l'entreprise</small> : null}
      {proposition && !reponduA.has(m.id) ? (
        <>
          {adresse.demander ? (
            <AdresseVisiteChamp id={`kc-adr-${m.id}`} value={adresse.valeur} onChange={adresse.onChange} erreur={adresse.erreur} disabled={envoi} />
          ) : null}
          <span className="kc3-bact">
            <button type="button" className="kc-btn sm" onClick={() => onRdv(m.id, "accepted")} disabled={envoi}>{adresse.demander ? "Confirmer la visite" : "Accepter"}</button>
            <button type="button" className="kc-sec" onClick={() => onRdv(m.id, "declined")} disabled={envoi}>Refuser</button>
          </span>
        </>
      ) : null}
      <small>
        {heureBulle(m.createdAt)}
        {vu ? " · vu" : ""}
        {tr ? <> · traduit du {tr.langue} · <button type="button" className="kc3-lien" onClick={() => setOriginal((v) => !v)} aria-expanded={original}>{original ? "masquer l'original" : "voir l'original"}</button></> : null}
      </small>
    </div>
  );
}

function Messages() {
  const params = useSearchParams();
  const fil = params.get("fil") || "";
  const ordinateur = useOrdinateur();
  const [etat, setEtat] = useState("chargement"); // chargement | pret | erreur | deconnecte
  const [conversations, setConversations] = useState([]);
  const [texte, setTexte] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const [rdvOuvert, setRdvOuvert] = useState(false);
  const [rdvDate, setRdvDate] = useState("");
  // Adresse exacte demandée en acceptant une visite (maquette PRO-13.5).
  const [adresseExacte, setAdresseExacte] = useState("");
  const [adresseErreur, setAdresseErreur] = useState("");
  const [adresseForcee, setAdresseForcee] = useState(false);
  const chatOrdi = useRef(null);
  const filInitial = useRef(fil);

  const charger = useCallback((silencieux = false) => {
    // Audit n° 6 : le 401 du site décide, jamais la copie du navigateur.
    if (silencieux !== true) setEtat("chargement");
    // Le fil demandé à l'ouverture (un devis encore sans message) est
    // renvoyé même vide : le client peut écrire le premier.
    fetch(`/api/client/messages${filInitial.current ? `?fil=${encodeURIComponent(filInitial.current)}` : ""}`, { credentials: "same-origin" })
      .then(async (r) => {
        if (r.status === 401) { setEtat("deconnecte"); return; }
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || "Lecture impossible.");
        setConversations(data.conversations || []);
        setEtat("pret");
      })
      .catch(() => setEtat("erreur"));
  }, []);
  useEffect(() => { charger(); }, [charger]);

  // Lot C : fils Radar (« demande:entreprise »), de devis (« devis:id ») et
  // de demandes KojiPage (« kojipage:id »).
  const cle = (c) => c.cle || cleFil(c.offerId, c.entrepriseUserId);
  const radar = (c) => !c?.type || c.type === "radar";
  const choisie = conversations.find((c) => cle(c) === fil) || null;
  // Ordinateur : sans fil choisi, le plus récent s'ouvre à droite.
  const active = choisie || (ordinateur ? conversations[0] || null : null);
  const cleActive = active ? cle(active) : "";

  useEffect(() => {
    setErreur(""); setRdvOuvert(false); setTexte("");
    setAdresseExacte(""); setAdresseErreur(""); setAdresseForcee(false);
  }, [cleActive]);
  // Demande publiée avec la ville seule : pas encore d'adresse exacte.
  const demanderAdresse = Boolean(active) && (adresseForcee || (active.type === "devis" ? false : active.type === "kojipage" ? Boolean(active.demanderAdresse) : !String(active.offre?.address || "").trim()));

  // Fil Radar ouvert : l'entreprise verra « vu » sous son dernier message.
  useEffect(() => {
    if (!active || !radar(active) || active.bloque) return;
    fetch("/api/client/messages", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ action: "lu", fil: cleFil(active.offerId, active.entrepriseUserId) }) }).catch(() => {});
  }, [cleActive]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fil ouvert : ses notifications « message » passent en lues.
  useEffect(() => {
    if (!active?.unread) return;
    const duFil = (n) => (active.type === "devis"
      ? n.type === "company.reply" && n.quoteId === active.quoteId
      : active.type === "kojipage"
        ? n.type === "company.reply" && n.leadId === active.leadId
        : n.type === "radar.message" && n.offerId === active.offerId && n.entrepriseUserId === active.entrepriseUserId);
    fetch("/api/notifications", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((data) => {
        const aLire = (data.notifications || []).filter((n) => !n.read && duFil(n));
        return Promise.all(aLire.map((n) => fetch("/api/notifications", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: n.id, action: "read" }) })));
      })
      .then(() => setConversations((prev) => prev.map((c) => (cle(c) === cleActive ? { ...c, unread: false } : c))))
      .catch(() => {});
  }, [cleActive]); // eslint-disable-line react-hooks/exhaustive-deps

  // Dernier message visible.
  useEffect(() => {
    if (!active) return;
    if (ordinateur && chatOrdi.current) chatOrdi.current.scrollTop = chatOrdi.current.scrollHeight;
    if (!ordinateur) window.scrollTo(0, document.documentElement.scrollHeight);
  }, [cleActive, active?.messages?.length, ordinateur]); // eslint-disable-line react-hooks/exhaustive-deps

  const reponduA = useMemo(() => new Set((active?.messages || []).map((m) => m.respondsToId).filter(Boolean)), [active]);
  const photosDemandees = Boolean(active?.aDesPhotos) && (active?.messages || []).some((m) => m.kind === "photo_request") && !(active?.messages || []).some((m) => m.kind === "photo_grant");

  async function poster(corps) {
    if (!active) return false;
    setEnvoi(true);
    setErreur("");
    try {
      // Radar : la route de la demande ; devis et KojiPage : /api/client/messages.
      const r = radar(active)
        ? await fetch(`/api/marketplace/offres/${encodeURIComponent(active.offerId)}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ entrepriseUserId: active.entrepriseUserId, ...corps })
        })
        : await fetch("/api/client/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ fil: cle(active), ...corps })
        });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(data.error || "Le message n'est pas parti."), { code: data.code });
      setConversations((prev) => prev.map((c) => {
        if (cle(c) === cleActive) c = { ...c, messages: [...c.messages, data.message] };
        // Adresse exacte donnée en confirmant la visite : elle vaut pour
        // tous les fils de la même demande.
        if (corps.adresseExacte && (radar(active) ? radar(c) && c.offerId === active.offerId : cle(c) === cleActive)) c = { ...c, demanderAdresse: false, offre: { ...c.offre, address: corps.adresseExacte } };
        return c;
      }));
      return true;
    } catch (e) {
      if (e.code === "adresse_requise") {
        setAdresseForcee(true);
        setAdresseErreur(e.message || MESSAGE_ADRESSE_VISITE);
      } else {
        setErreur(e.message || "Le message n'est pas parti.");
      }
      return false;
    } finally {
      setEnvoi(false);
    }
  }

  async function envoyer(event) {
    event.preventDefault();
    if (!texte.trim()) return;
    if (await poster({ message: texte.trim() })) setTexte("");
  }
  // Visite acceptée sur une demande publiée avec la ville seule (maquette
  // PRO-13.5) : l'adresse exacte part avec la confirmation.
  async function repondreRdv(respondsToId, rdvStatus) {
    const avecAdresse = rdvStatus === "accepted" && demanderAdresse;
    const exacte = adresseExacte.replace(/\s+/g, " ").trim();
    if (avecAdresse && exacte.length < 6) { setAdresseErreur(MESSAGE_ADRESSE_VISITE); return; }
    setAdresseErreur("");
    const fait = await poster({ kind: "rdv_response", respondsToId, rdvStatus, ...(avecAdresse ? { adresseExacte: exacte } : {}) });
    if (fait && avecAdresse) { setAdresseForcee(false); setAdresseExacte(""); }
  }
  async function bloquer() {
    if (!active) return;
    const nom = nomDe(active);
    if (!window.confirm(`Bloquer ${nom} ?\n\nSes messages seront masqués et elle ne pourra plus vous écrire, pour toutes vos demandes. L'équipe Koji est prévenue. Vous pourrez la débloquer depuis ce fil.`)) return;
    setEnvoi(true);
    setErreur("");
    try {
      const r = await fetch("/api/client/blocages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ entrepriseUserId: active.entrepriseUserId, offerId: active.offerId })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "Le blocage n'a pas pu être enregistré.");
      // L'équipe Koji est prévenue, comme depuis l'app (sans attendre).
      const id = `radar:${active.offerId}:${active.entrepriseUserId}`;
      fetch("/api/support/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          message: `[Blocage] Conversation avec ${nom}\nType : conversation · id : ${id}`,
          accountType: "particulier",
          page: `site/conversation/${id}`,
          nature: "blocage",
          cible: { type: "conversation", id }
        })
      }).catch(() => {});
      charger(true);
    } catch (e) {
      setErreur(e.message);
    } finally {
      setEnvoi(false);
    }
  }
  // « Signaler » seul (CLI-03) : l'équipe Koji regarde la conversation, sans bloquer.
  async function signaler() {
    if (!active) return;
    const nom = nomDe(active);
    const id = `radar:${active.offerId}:${active.entrepriseUserId}`;
    const extrait = (active.messages || []).filter((m) => m.senderType === "entreprise").slice(-5).map((m) => m.message).join(" / ");
    try {
      const r = await fetch("/api/support/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          message: `[Signalement contenu] Conversation avec ${nom}\nType : conversation · id : ${id}${extrait ? `\nDerniers messages : ${extrait}` : ""}`,
          accountType: "particulier",
          page: `site/conversation/${id}`,
          nature: "contenu",
          cible: { type: "conversation", id }
        })
      });
      if (!r.ok) throw new Error();
      setErreur("Merci, l'équipe Koji va regarder cette conversation.");
    } catch {
      setErreur("Le signalement n'est pas parti. Réessayez.");
    }
  }
  async function debloquer() {
    if (!active) return;
    setEnvoi(true);
    setErreur("");
    try {
      const r = await fetch("/api/client/blocages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ action: "debloquer", entrepriseUserId: active.entrepriseUserId })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "Le déblocage n'a pas pu être enregistré.");
      charger(true);
    } catch (e) {
      setErreur(e.message);
    } finally {
      setEnvoi(false);
    }
  }

  // Le client propose un créneau : l'entreprise peut le confirmer
  // directement, donc l'adresse exacte part avec la proposition quand la
  // demande n'a que la ville (maquette PRO-13.5).
  async function proposerRdv(event) {
    event.preventDefault();
    if (!rdvDate) return;
    const exacte = adresseExacte.replace(/\s+/g, " ").trim();
    if (demanderAdresse && exacte.length < 6) { setAdresseErreur(MESSAGE_ADRESSE_VISITE); return; }
    setAdresseErreur("");
    if (await poster({ kind: "rdv_proposal", rdvDate: new Date(rdvDate).toISOString(), ...(demanderAdresse ? { adresseExacte: exacte } : {}) })) {
      setRdvOuvert(false); setRdvDate(""); setAdresseForcee(false); setAdresseExacte("");
    }
  }

  if (etat === "deconnecte") {
    return (
      <div className={`${CHARTE_CLIENT} kc sans-barre`}>
        <header className={`${CHARTE_CLIENT} kc-bar`} style={{ display: "flex" }}>
          <div><strong>Messages</strong><small>connexion nécessaire</small></div>
        </header>
        <main className="kc-m">
          <div className="kc-body" style={{ maxWidth: 520 }}>
            <p className="kc-p">Connectez-vous pour retrouver vos échanges avec les entreprises.</p>
            <LienConnexionRetour />
          </div>
        </main>
      </div>
    );
  }

  const liste = conversations.map((c) => {
    const m = dernier(c);
    const apercu = c.bloque ? "Entreprise bloquée" : m ? `${m.senderType === "particulier" ? "Vous : " : ""}${String(m.message || "").replace(/\s+/g, " ")}` : "";
    return (
      <Link key={cle(c)} href={`/client/messages?fil=${encodeURIComponent(cle(c))}`} scroll={false} className={`kc3-mt${cle(c) === cleActive ? " on" : ""}`} aria-current={cle(c) === cleActive ? "true" : undefined}>
        <b>{nomDe(c)}</b>
        <small>{apercu || c.offre?.titre || ""}</small>
        <em>{m ? heureFil(m.createdAt) : ""}</em>
        {c.unread ? <i aria-label="non lu" /> : null}
      </Link>
    );
  });

  const bloque = Boolean(active?.bloque);
  // Bloquer, proposer un rendez-vous, débloquer ses photos : fils Radar.
  const blocage = active && radar(active) ? (
    bloque ? (
      <p className="kc3-n">
        Vous avez bloqué {nomDe(active)} : ses messages sont masqués et elle ne peut plus vous écrire.{" "}
        <button type="button" className="kc3-lien" onClick={debloquer} disabled={envoi}>Débloquer cette entreprise</button>
      </p>
    ) : (
      <div className="kc3-outils">
        <button type="button" className="kc3-lien" onClick={signaler} disabled={envoi}>Signaler la conversation</button>
        <button type="button" className="kc3-lien" onClick={bloquer} disabled={envoi}>Bloquer cette entreprise</button>
      </div>
    )
  ) : null;

  // Visite confirmée à venir : « Ajouter à mon agenda » (.ics, ligne 28).
  const agenda = active && radar(active) && !bloque ? visitesConfirmees(active.messages || []).map((v) => (
    <p className="kc3-n" key={`ics-${v.id}`}>
      Visite confirmée · {new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(v.rdvDate))}{" · "}
      <button type="button" className="kc3-lien" onClick={() => telechargerIcs(visiteIcs({ uid: `${active.offerId}-${active.entrepriseUserId}-${v.id}`, debut: v.rdvDate, titre: `Visite · ${nomDe(active)}`, lieu: active.offre?.address || "", description: active.offre?.titre || "" }), nomFichierIcs(v.rdvDate))}>Ajouter à mon agenda</button>
    </p>
  )) : null;

  // Photo ou PDF joint (ligne 20) : fils Radar, devis et KojiPage.
  const joindre = <BoutonPiece className="kc3-lien" onPiece={async (piece) => { if (await poster({ message: texte.trim(), piece })) setTexte(""); }} disabled={envoi} />;
  const outils = active && bloque ? (
    erreur ? <p className="kc3-err" role="alert">{erreur}</p> : null
  ) : active && !radar(active) ? (
    <>
      <div className="kc3-outils">{joindre}</div>
      {erreur ? <p className="kc3-err" role="alert">{erreur}</p> : null}
    </>
  ) : active ? (
    <>
      {rdvOuvert ? (
        <form className="kc3-rdvf" onSubmit={proposerRdv}>
          {demanderAdresse ? (
            <AdresseVisiteChamp id={`kc-adr-prop-${cleActive}`} value={adresseExacte} onChange={(v) => { setAdresseExacte(v); setAdresseErreur(""); }} erreur={adresseErreur} disabled={envoi} />
          ) : null}
          <input type="datetime-local" value={rdvDate} onChange={(e) => setRdvDate(e.target.value)} required aria-label="Date et heure du rendez-vous" />
          <button type="submit" className="kc-sec" disabled={envoi || !rdvDate}>Proposer</button>
          <button type="button" className="kc3-lien" onClick={() => setRdvOuvert(false)}>Annuler</button>
        </form>
      ) : (
        <div className="kc3-outils">
          <button type="button" className="kc3-lien" onClick={() => setRdvOuvert(true)}>Proposer un rendez-vous</button>
          {joindre}
          {photosDemandees ? <button type="button" className="kc3-lien" onClick={() => poster({ kind: "photo_grant" })} disabled={envoi}>Débloquer mes photos pour {nomDe(active)}</button> : null}
        </div>
      )}
      {erreur ? <p className="kc3-err" role="alert">{erreur}</p> : null}
    </>
  ) : null;

  const saisie = (tel) => (
    <form className={`kc3-in${tel ? " tel" : ""}`} onSubmit={envoyer}>
      <input value={texte} onChange={(e) => setTexte(e.target.value)} placeholder={tel ? "Écrire un message…" : "Écrire à l'entreprise…"} aria-label="Votre message" maxLength={3000} />
      <button type="submit" disabled={envoi || !texte.trim()} aria-label="Envoyer"><Envoyer /></button>
    </form>
  );

  const adresse = {
    demander: demanderAdresse,
    valeur: adresseExacte,
    onChange: (v) => { setAdresseExacte(v); setAdresseErreur(""); },
    erreur: adresseErreur
  };
  // « Vu » : l'entreprise a ouvert le fil après votre dernier message.
  const vuId = active && radar(active) ? dernierVu(active.messages || [], active.vuParEntrepriseLe || "", (m) => m.senderType === "particulier") : "";
  const fils = (active?.messages || []).map((m) => <Bulle key={m.id} m={m} reponduA={reponduA} onRdv={repondreRdv} envoi={envoi} adresse={adresse} vu={m.id === vuId} />);
  const vide = "Aucun message pour l'instant. Les entreprises qui répondent à vos demandes vous écrivent ici.";

  return (
    <div className={`${CHARTE_CLIENT} kc`}>
      <ClientTopbar
        titre={!ordinateur && choisie ? nomDe(choisie) : ""}
        sousTitre={!ordinateur && choisie ? choisie.offre?.titre || "" : ""}
        backHref="/client/messages"
      />
      <main className="kc-m">
        {/* Ordinateur */}
        <div className="kc-d">
          <h1 className="kc-h">Messages</h1>
          {etat === "erreur" ? (
            <div className="kc-err"><span>Vos messages n'ont pas pu être chargés.</span><button type="button" className="kc-sec" onClick={charger}>Réessayer</button><PrevenirSupport /></div>
          ) : etat === "chargement" ? (
            <p className="kc-vide">Chargement de vos messages…</p>
          ) : conversations.length === 0 ? (
            <p className="kc-vide">{vide}</p>
          ) : (
            <div className="kc3-msg">
              <nav className="kc3-ml" aria-label="Conversations">{liste}</nav>
              {active ? (
                <section className="kc3-mc" aria-label={`Conversation avec ${nomDe(active)}`}>
                  <div className="kc3-mh"><b>{nomDe(active)}</b><small>{active.offre?.titre || ""}</small></div>
                  <div className="kc3-chat" ref={chatOrdi}>{fils}</div>
                  {bloque ? null : saisie(false)}
                  {agenda}
                  {outils}
                  {blocage}
                  <p className="kc3-n">Vos messages sont traduits pour les compagnons qui le souhaitent ; en cas de doute, le texte original fait foi.</p>
                </section>
              ) : null}
            </div>
          )}
        </div>

        {/* Téléphone */}
        {choisie ? (
          <div className="kc-t kc-body">
            <div className="kc3-chat tel">{fils}</div>
            {agenda}
            {outils}
            {blocage}
            {bloque ? null : saisie(true)}
          </div>
        ) : (
          <div className="kc-t kc-body">
            <h3 className="kc-ph">Messages</h3>
            {etat === "erreur" ? (
              <>
                <p className="kc-s">Vos messages n'ont pas pu être chargés.</p>
                <button type="button" className="kc-sec" onClick={charger}>Réessayer</button><PrevenirSupport />
              </>
            ) : etat === "chargement" ? (
              <p className="kc-s">Chargement de vos messages…</p>
            ) : conversations.length === 0 ? (
              <p className="kc-s">{vide}</p>
            ) : fil ? (
              <>
                <p className="kc-s">Cette conversation n'existe plus.</p>
                <div className="kc3-tlist">{liste}</div>
              </>
            ) : (
              <div className="kc3-tlist">{liste}</div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

export default function ClientMessagesPage() {
  return <Suspense fallback={null}><Messages /></Suspense>;
}
