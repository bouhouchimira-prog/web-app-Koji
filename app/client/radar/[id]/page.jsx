"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { ClientTopbar, CHARTE_CLIENT } from "../../../../components/ClientTopbar";
import { AdresseVisiteChamp } from "../../../../components/AdresseVisiteChamp";
import { euro, shortDate } from "../../../../lib/pricing";
import { MESSAGE_ADRESSE_VISITE, adresseExacteManquante } from "../../../../lib/adresse-demande";
import { BoutonPiece, PiecesMessage } from "../../../../components/PieceJointe";
import "../../cli02.css";
import "../../cli03.css";
import "../radar-client.css";

// Koji Client · fiche d'une demande publiée (ouverte depuis « Comparer les
// propositions » et « Mes projets »). Charte Koji Client (30 nov.) : classes
// kc-, kc2-, kc3- des écrans déjà convertis, kcr- pour le reste. Appels,
// états et actions inchangés : messages, rendez-vous, photos débloquées,
// paiement échelonné (montants de l'entreprise, jamais un prix calculé par
// Koji).

const STEP_LABEL = { acompte: "Acompte", avancement: "Avancement", solde: "Solde" };
const PAIEMENT_STATUS_LABEL = { pending: "À payer", paid_platform: "Payé — en attente des photos de l'entreprise", released: "Débloqué" };

const STATUS_LABEL = {
  Publiee: "Publiée",
  "En attente": "En attente",
  Terminee: "Terminée",
  SansSuite: "Sans suite",
  Attribuee: "Entreprise choisie",
  Retiree: "Retirée"
};

// « traduit du portugais · voir l'original » (CLI-03), comme dans Messages.
function Traduction({ tr }) {
  const [voir, setVoir] = useState(false);
  if (!tr) return null;
  return (
    <>
      {voir ? <span className="kcx-orig" dir={tr.sens === "rtl" ? "rtl" : "auto"}>Original : {tr.original}</span> : null}
      <small>traduit du {tr.langue} · <button type="button" className="kc3-lien" onClick={() => setVoir((v) => !v)} aria-expanded={voir}>{voir ? "masquer l'original" : "voir l'original"}</button></small>
    </>
  );
}

function SendIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M22 2L11 13" />
      <path d="M22 2L15 22l-4-9-9-4 20-7z" />
    </svg>
  );
}
function CardIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="5" width="20" height="14" />
      <path d="M2 10h20M6 15h4" />
    </svg>
  );
}

export default function RadarOffreDetailPage() {
  const params = useParams();
  const [offre, setOffre] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(true);
  const [activeEntrepriseId, setActiveEntrepriseId] = useState(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [positioned, setPositioned] = useState([]);
  const [kojiPages, setKojiPages] = useState({});
  const [retrait, setRetrait] = useState(false);
  const [showRdvForm, setShowRdvForm] = useState(false);
  const [rdvDate, setRdvDate] = useState("");
  const [paiements, setPaiements] = useState([]);
  const [paying, setPaying] = useState("");
  const [validating, setValidating] = useState("");
  // Adresse exacte demandée à la confirmation d'une visite (maquette
  // PRO-13.5) quand la demande a été publiée avec la ville seule.
  const [adresseExacte, setAdresseExacte] = useState("");
  const [adresseErreur, setAdresseErreur] = useState("");
  const [adresseForcee, setAdresseForcee] = useState(false);

  useEffect(() => {
    fetch(`/api/chantier-offres/${params.id}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.error) { setError(data.error); return; }
        setOffre(data.offre || null);
      })
      .catch(() => setError("Impossible de charger cette offre."))
      .finally(() => setLoading(false));

    fetch(`/api/marketplace/offres/${params.id}/messages`)
      .then((r) => r.json())
      .then((data) => setMessages(data.messages || []))
      .catch(() => {})
      .finally(() => setMessagesLoading(false));

    fetch(`/api/marketplace/offres/${params.id}/positionner`)
      .then((r) => r.json())
      .then((data) => {
        setPositioned((data.positionnements || []).map((p) => p.entrepriseUserId));
        setKojiPages(Object.fromEntries((data.positionnements || []).filter((p) => p.kojiPage).map((p) => [p.entrepriseUserId, p.kojiPage])));
      })
      .catch(() => {});

    // « Prendre rendez-vous », « Écrire à l'entreprise » (lot C) :
    // ?entreprise= ouvre directement le fil de cette entreprise.
    const entreprise = new URLSearchParams(window.location.search).get("entreprise");
    if (entreprise) setActiveEntrepriseId(entreprise);

    fetch(`/api/marketplace/offres/${params.id}/paiement`)
      .then((r) => r.json())
      .then((data) => setPaiements(data.paiements || []))
      .catch(() => {});
  }, [params.id]);

  const conversations = useMemo(() => {
    const byEntreprise = new Map();
    for (const m of messages) {
      if (!byEntreprise.has(m.entrepriseUserId)) {
        byEntreprise.set(m.entrepriseUserId, { entrepriseUserId: m.entrepriseUserId, snapshot: m.entrepriseSnapshot, messages: [] });
      }
      const conv = byEntreprise.get(m.entrepriseUserId);
      conv.messages.push(m);
      if (m.entrepriseSnapshot) conv.snapshot = m.entrepriseSnapshot;
    }
    return Array.from(byEntreprise.values()).sort((a, b) => {
      const aLast = a.messages[a.messages.length - 1]?.createdAt || "";
      const bLast = b.messages[b.messages.length - 1]?.createdAt || "";
      return bLast.localeCompare(aLast);
    });
  }, [messages]);

  const activeConversation = conversations.find((c) => c.entrepriseUserId === activeEntrepriseId) || null;

  async function sendReply(event) {
    event.preventDefault();
    if (!draft.trim() || !activeEntrepriseId) return;
    setSending(true);
    try {
      const response = await fetch(`/api/marketplace/offres/${params.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: draft.trim(), entrepriseUserId: activeEntrepriseId })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Erreur lors de l'envoi.");
      setMessages((prev) => [...prev, data.message]);
      setDraft("");
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  const demanderAdresse = Boolean(offre) && (adresseForcee || adresseExacteManquante(offre));

  // Le client propose un créneau ; l'entreprise peut le confirmer
  // directement, donc l'adresse exacte part avec la proposition quand la
  // demande n'a que la ville (maquette PRO-13.5).
  async function proposeRdv(event) {
    event.preventDefault();
    if (!rdvDate || !activeEntrepriseId) return;
    const exacte = adresseExacte.replace(/\s+/g, " ").trim();
    if (demanderAdresse && exacte.length < 6) { setAdresseErreur(MESSAGE_ADRESSE_VISITE); return; }
    setSending(true);
    setAdresseErreur("");
    try {
      const response = await fetch(`/api/marketplace/offres/${params.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "rdv_proposal", rdvDate: new Date(rdvDate).toISOString(), entrepriseUserId: activeEntrepriseId, ...(demanderAdresse ? { adresseExacte: exacte } : {}) })
      });
      const data = await response.json();
      if (!response.ok && data.code === "adresse_requise") {
        setAdresseForcee(true);
        setAdresseErreur(data.error || MESSAGE_ADRESSE_VISITE);
        return;
      }
      if (!response.ok) throw new Error(data.error || "Erreur lors de l'envoi.");
      setMessages((prev) => [...prev, data.message]);
      if (demanderAdresse) {
        setOffre((o) => (o ? { ...o, address: exacte } : o));
        setAdresseForcee(false);
        setAdresseExacte("");
      }
      setShowRdvForm(false);
      setRdvDate("");
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  // Retirer sa demande (CLI-01, lot C) : les entreprises positionnées sont
  // prévenues et leurs jetons réservés leur sont rendus.
  async function retirerDemande() {
    if (!window.confirm("Retirer votre demande ?\n\nElle quitte le Radar et les entreprises qui vous ont répondu sont prévenues. Vos messages restent consultables.")) return;
    setRetrait(true);
    setError("");
    try {
      const response = await fetch(`/api/client/projets/${encodeURIComponent(params.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retirer" })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "La demande n'a pas pu être retirée.");
      setOffre((o) => (o ? { ...o, status: "Retiree" } : o));
    } catch (err) {
      setError(err.message);
    } finally {
      setRetrait(false);
    }
  }

  async function respondRdv(proposalId, rdvStatus) {
    if (!activeEntrepriseId) return;
    const avecAdresse = rdvStatus === "accepted" && demanderAdresse;
    const exacte = adresseExacte.replace(/\s+/g, " ").trim();
    if (avecAdresse && exacte.length < 6) { setAdresseErreur(MESSAGE_ADRESSE_VISITE); return; }
    setSending(true);
    setAdresseErreur("");
    try {
      const response = await fetch(`/api/marketplace/offres/${params.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "rdv_response", respondsToId: proposalId, rdvStatus, entrepriseUserId: activeEntrepriseId, ...(avecAdresse ? { adresseExacte: exacte } : {}) })
      });
      const data = await response.json();
      if (!response.ok && data.code === "adresse_requise") {
        setAdresseForcee(true);
        setAdresseErreur(data.error || MESSAGE_ADRESSE_VISITE);
        return;
      }
      if (!response.ok) throw new Error(data.error || "Erreur lors de l'envoi.");
      setMessages((prev) => [...prev, data.message]);
      if (avecAdresse) {
        setOffre((o) => (o ? { ...o, address: exacte } : o));
        setAdresseForcee(false);
        setAdresseExacte("");
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  const hasResponse = (proposalId) => messages.some((m) => m.respondsToId === proposalId);

  // Signaler / Bloquer l'entreprise (CLI-03, ligne 21), comme dans Messages.
  const [info, setInfo] = useState("");
  async function signalerEntreprise(nature = "contenu") {
    const conv = conversations.find((c) => c.entrepriseUserId === activeEntrepriseId);
    const nom = conv?.snapshot?.raisonSociale || "Entreprise";
    const id = `radar:${params.id}:${activeEntrepriseId}`;
    const extrait = (conv?.messages || []).filter((m) => m.senderType === "entreprise").slice(-5).map((m) => m.message).join(" / ");
    const r = await fetch("/api/support/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        message: `[${nature === "blocage" ? "Blocage" : "Signalement contenu"}] Conversation avec ${nom}
Type : conversation · id : ${id}${extrait ? `
Derniers messages : ${extrait}` : ""}`,
        accountType: "particulier",
        page: `site/conversation/${id}`,
        nature,
        cible: { type: "conversation", id }
      })
    });
    if (!r.ok) throw new Error("Le signalement n'est pas parti. Réessayez.");
  }
  async function signaler() {
    setError(""); setInfo("");
    try { await signalerEntreprise("contenu"); setInfo("Merci, l'équipe Koji va regarder cette conversation."); } catch (e) { setError(e.message); }
  }
  async function bloquer() {
    if (!activeEntrepriseId) return;
    if (!window.confirm(`Bloquer ${nomActif} ?

Ses messages seront masqués et elle ne pourra plus vous écrire, pour toutes vos demandes. L'équipe Koji est prévenue. Vous pourrez la débloquer depuis Messages.`)) return;
    setSending(true); setError(""); setInfo("");
    try {
      const r = await fetch("/api/client/blocages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ entrepriseUserId: activeEntrepriseId, offerId: params.id })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "Le blocage n'a pas pu être enregistré.");
      signalerEntreprise("blocage").catch(() => {});
      setMessages((prev) => prev.filter((m) => !(m.entrepriseUserId === activeEntrepriseId && m.senderType === "entreprise")));
      setInfo(`${nomActif} est bloquée : ses messages sont masqués. Vous pouvez la débloquer depuis Messages.`);
      setActiveEntrepriseId(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setSending(false);
    }
  }

  async function grantPhotos() {
    if (!activeEntrepriseId) return;
    setSending(true);
    try {
      const response = await fetch(`/api/marketplace/offres/${params.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "photo_grant", entrepriseUserId: activeEntrepriseId })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Erreur lors de l'envoi.");
      setMessages((prev) => [...prev, data.message]);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  async function payStep(paiementId) {
    setPaying(paiementId);
    setError("");
    try {
      const response = await fetch(`/api/marketplace/offres/${params.id}/paiement/${paiementId}/checkout`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Erreur lors du paiement.");
      window.location.href = data.url;
    } catch (err) {
      setError(err.message);
      setPaying("");
    }
  }

  async function validateStep(paiementId) {
    setValidating(paiementId);
    setError("");
    try {
      const response = await fetch(`/api/marketplace/offres/${params.id}/paiement/${paiementId}/valider`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Erreur lors de la validation.");
      setPaiements((prev) => prev.map((p) => (p.id === paiementId ? { ...p, status: "released", validatedAt: data.paiement.validatedAt } : p)));
    } catch (err) {
      setError(err.message);
    } finally {
      setValidating("");
    }
  }

  const nomActif = activeConversation?.snapshot?.raisonSociale || "Entreprise";
  const paiementsActifs = activeConversation ? paiements.filter((p) => p.entrepriseUserId === activeEntrepriseId) : [];

  // Colonne de gauche : la demande publiée.
  const demande = offre ? (
    <section className="kc3-pan kcr-fiche">
      <h3>Votre demande</h3>
      {offre.photos?.length > 0 ? (
        <div className="kcr-photos">
          {offre.photos.map((photo, index) => (
            <div className="kcr-photo" key={index}>
              <img src={photo} alt={`Photo ${index + 1}`} />
            </div>
          ))}
        </div>
      ) : null}
      <div>
        <div className="kc-cr"><span>Statut</span><span className="kc-st o">{STATUS_LABEL[offre.status] || offre.status}</span></div>
        <div className="kc-cr"><span>Publiée le</span><b>{shortDate(offre.createdAt)}</b></div>
        <div className="kc-cr kcr-cr-t"><span>Description</span><b>{offre.description || "—"}</b></div>
        <div className="kc-cr"><span>Métier</span><b>{offre.metier || "Non précisé"}</b></div>
        {adresseExacteManquante(offre) ? (
          <div className="kc-cr kcr-cr-t"><span>Ville</span><b>{[offre.postalCode, offre.city].filter(Boolean).join(" ") || "—"}</b></div>
        ) : (
          <div className="kc-cr kcr-cr-t"><span>Adresse</span><b>{offre.address}</b></div>
        )}
        {offre.budget ? <div className="kc-cr kcr-cr-t"><span>Budget indiqué</span><b>{offre.budget}</b></div> : null}
      </div>

      {offre.ouvrages?.length > 0 ? (
        <div className="kcr-lots">
          <p className="kc3-sec">Travaux prévus</p>
          {offre.ouvrages.map((lot) => (
            <div key={lot.room}>
              <b>{lot.room}</b>
              <ul>
                {lot.postes.map((poste, index) => <li key={index}>{poste}</li>)}
              </ul>
            </div>
          ))}
        </div>
      ) : null}

      {offre.status === "Retiree" ? (
        <div className="kc-info">Vous avez retiré cette demande. Les entreprises qui vous avaient répondu ont été prévenues.</div>
      ) : offre.status === "Attribuee" ? (
        <div className="kc-info">Vous avez choisi une entreprise pour ce projet. Les autres ont été prévenues.</div>
      ) : (
        <>
          <div className="kc-info">
            Dès qu'une entreprise dont la zone couvre votre adresse se positionne, vous recevrez son devis ici.
          </div>
          <div className="kc3-outils">
            <button type="button" className="kc3-lien" onClick={retirerDemande} disabled={retrait}>{retrait ? "Retrait…" : "Retirer ma demande"}</button>
          </div>
        </>
      )}
    </section>
  ) : null;

  // Colonne de droite : les entreprises, puis le fil avec l'une d'elles.
  const entreprises = !activeConversation ? (
    <section className="kcr-fiche" aria-label="Entreprises qui vous ont contacté">
      <h2 className="kc2-h2">Entreprises qui vous ont contacté</h2>
      {messagesLoading ? <p className="kc2-vide">Chargement…</p> : null}
      {!messagesLoading && conversations.length === 0 ? (
        <p className="kc2-vide">Aucune entreprise ne vous a encore contacté pour ce chantier.</p>
      ) : null}
      {conversations.length > 0 ? (
        <div className="kc3-list">
          {conversations.map((conv) => {
            const last = conv.messages[conv.messages.length - 1];
            return (
              <button key={conv.entrepriseUserId} type="button" className="kc3-row" onClick={() => setActiveEntrepriseId(conv.entrepriseUserId)}>
                <div>
                  <strong>{conv.snapshot?.raisonSociale || "Entreprise"}</strong>
                  <small>{last?.message?.slice(0, 60) || ""}</small>
                </div>
                {positioned.includes(conv.entrepriseUserId) ? <span className="kc-st">Positionnée</span> : null}
                <span aria-hidden="true">›</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </section>
  ) : (
    <section className="kcr-fiche" aria-label={`Conversation avec ${nomActif}`}>
      <button type="button" className="kc3-lien kcr-retour" onClick={() => setActiveEntrepriseId(null)}>‹ Toutes les entreprises</button>

      <div className="kc3-pan">
        <h3>{nomActif}</h3>
        <div className="kcr-ent">
          {activeConversation.snapshot?.address ? <span>{activeConversation.snapshot.address}</span> : null}
          {activeConversation.snapshot?.website ? (
            <a href={activeConversation.snapshot.website.startsWith("http") ? activeConversation.snapshot.website : `https://${activeConversation.snapshot.website}`} target="_blank" rel="noopener noreferrer">
              {activeConversation.snapshot.website}
            </a>
          ) : null}
        </div>
        {/* Lot C : la KojiPage et la carte de visite de l'entreprise (plus
            l'ancien PDF réservé aux comptes payants). */}
        {kojiPages[activeConversation.entrepriseUserId] ? (
          <>
            <a className="kc2-row" href={kojiPages[activeConversation.entrepriseUserId].page} target="_blank" rel="noopener noreferrer">
              <span className="ic"><CardIcon /></span>
              <div>
                <strong>Sa page Koji</strong>
                <small>Réalisations, avis et informations de l'entreprise</small>
              </div>
              <span className="chev" aria-hidden="true">›</span>
            </a>
            <a className="kc2-row" href={kojiPages[activeConversation.entrepriseUserId].carte} target="_blank" rel="noopener noreferrer">
              <span className="ic"><CardIcon /></span>
              <div>
                <strong>Sa carte de visite</strong>
                <small>Appeler, enregistrer le contact</small>
              </div>
              <span className="chev" aria-hidden="true">›</span>
            </a>
          </>
        ) : null}
      </div>

      {activeConversation.messages.some((m) => m.entrepriseUserId === activeEntrepriseId) && paiementsActifs.length > 0 ? (
        <div className="kcr-fiche">
          <p className="kc3-sec">Paiement échelonné</p>
          <div className="kc2-pays">
            {paiementsActifs.map((p) => (
              <div key={p.id} className={`kc2-pay${p.status === "pending" ? " due" : ""}`}>
                <div>
                  <b>{STEP_LABEL[p.step] || p.step}</b>
                  <small>{euro(p.amountTtc)} · {PAIEMENT_STATUS_LABEL[p.status]}</small>
                </div>
                {p.status === "pending" ? (
                  <button type="button" className="kc-btn sm" onClick={() => payStep(p.id)} disabled={paying === p.id}>
                    {paying === p.id ? "Redirection…" : "Payer"}
                  </button>
                ) : null}
                {p.status === "paid_platform" && p.photos.length > 0 ? (
                  <button type="button" className="kc-btn sm" onClick={() => validateStep(p.id)} disabled={validating === p.id}>
                    {validating === p.id ? "Validation…" : "Valider cette étape"}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="kc3-pan">
        <div className="kc3-mh">
          <b>Discussion interne Koji</b>
          <small>Vos échanges restent sur Koji tant que le rendez-vous n'est pas confirmé.</small>
        </div>
        <div className="kc3-chat">
          {activeConversation.messages.map((m) => (
            <div key={m.id} className={`kc3-bub ${m.senderType === "particulier" ? "out" : "in"}${m.kind === "rdv_proposal" && m.senderType === "entreprise" ? " rdv" : ""}`}>
              {m.auteur && m.senderType === "entreprise" ? <b>{m.auteur}</b> : null}
              {m.message}
              <PiecesMessage pieces={m.pieces} className="kcx-orig" />
              {m.kind === "rdv_proposal" && m.senderType === "entreprise" && !hasResponse(m.id) ? (
                <>
                  {demanderAdresse ? (
                    <AdresseVisiteChamp
                      id={`kc-adr-${m.id}`}
                      value={adresseExacte}
                      onChange={(v) => { setAdresseExacte(v); setAdresseErreur(""); }}
                      erreur={adresseErreur}
                      disabled={sending}
                    />
                  ) : null}
                  <span className="kc3-bact">
                    <button type="button" className="kc-btn sm" onClick={() => respondRdv(m.id, "accepted")} disabled={sending}>{demanderAdresse ? "Confirmer la visite" : "Accepter"}</button>
                    <button type="button" className="kc-sec" onClick={() => respondRdv(m.id, "declined")} disabled={sending}>Refuser</button>
                  </span>
                </>
              ) : null}
              {m.kind === "rdv_proposal" && m.senderType === "particulier" && !hasResponse(m.id) ? <small>En attente de la réponse de l'entreprise</small> : null}
              <Traduction tr={m.traduction} />
              <small>{shortDate(m.createdAt)}</small>
            </div>
          ))}
        </div>

        <form className="kc3-in" onSubmit={sendReply}>
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Écrire un message…" aria-label="Votre message" />
          <button type="submit" disabled={sending || !draft.trim()} aria-label="Envoyer">
            <SendIcon />
          </button>
        </form>

        {showRdvForm ? (
          <form className="kc3-rdvf" onSubmit={proposeRdv}>
            {demanderAdresse ? (
              <AdresseVisiteChamp
                id="kc-adr-proposition"
                value={adresseExacte}
                onChange={(v) => { setAdresseExacte(v); setAdresseErreur(""); }}
                erreur={adresseErreur}
                disabled={sending}
              />
            ) : null}
            <input type="datetime-local" value={rdvDate} onChange={(e) => setRdvDate(e.target.value)} required aria-label="Date et heure du rendez-vous" />
            <button type="submit" className="kc-sec" disabled={sending || !rdvDate}>Proposer</button>
            <button type="button" className="kc3-lien" onClick={() => setShowRdvForm(false)}>Annuler</button>
          </form>
        ) : (
          <div className="kc3-outils">
            <button type="button" className="kc3-lien" onClick={() => setShowRdvForm(true)}>Proposer un rendez-vous</button>
            <BoutonPiece className="kc3-lien" disabled={sending} onPiece={async (piece) => {
              const response = await fetch(`/api/marketplace/offres/${params.id}/messages`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ message: draft.trim(), piece, entrepriseUserId: activeEntrepriseId })
              });
              const data = await response.json().catch(() => ({}));
              if (!response.ok) throw new Error(data.error || "La pièce jointe n'est pas partie.");
              setMessages((prev) => [...prev, data.message]);
              setDraft("");
            }} />
            {offre.photos?.length > 0 &&
            activeConversation.messages.some((m) => m.kind === "photo_request") &&
            !activeConversation.messages.some((m) => m.kind === "photo_grant") ? (
              <button type="button" className="kc3-lien" onClick={grantPhotos} disabled={sending}>
                Débloquer mes photos pour {activeConversation.snapshot?.raisonSociale || "cette entreprise"}
              </button>
            ) : null}
          </div>
        )}
        <div className="kc3-outils">
          <button type="button" className="kc3-lien" onClick={signaler} disabled={sending}>Signaler la conversation</button>
          <button type="button" className="kc3-lien" onClick={bloquer} disabled={sending}>Bloquer cette entreprise</button>
        </div>
      </div>
    </section>
  );

  return (
    <div className={`${CHARTE_CLIENT} kc`}>
      <ClientTopbar titre="Ma demande" sousTitre={offre?.metier || ""} backHref="/client" />
      <main className="kc-m">
        <div className="kc2-in kcr kcr-large">
          <div className="kc-d kcr-hd">
            <span className="kc-ey">{offre ? `Publiée le ${shortDate(offre.createdAt)}` : "Demande publiée"}</span>
            <h1 className="kc-h">Détail de la demande</h1>
          </div>

          {loading ? <p className="kc-vide">Chargement…</p> : null}
          {!loading && error && !offre ? <p className="kc-err">{error}</p> : null}

          {!loading && offre ? (
            <>
              {error ? <p className="kc-alerte" role="alert">{error}</p> : null}
              {info ? <p className="kc-info" role="status">{info}</p> : null}
              <div className="kc3-cols kcr-cols">
                {demande}
                {entreprises}
              </div>
            </>
          ) : null}
        </div>
      </main>
    </div>
  );
}
