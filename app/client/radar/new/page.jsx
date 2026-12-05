"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ClientTopbar, CHARTE_CLIENT } from "../../../../components/ClientTopbar";
import { RadarAddressAutocomplete } from "../../../../components/RadarAddressAutocomplete";
import { normesFor } from "../../../../lib/renovation-question-bank";
import ChoiceList from "../../../../components/ChoiceList";
import { MESSAGE_LIEU, budgetDonne } from "../../../../lib/adresse-demande";
import { InscriptionPublication } from "../../../../components/InscriptionPublication";
import { CHAMPS_PROJET } from "../../../../lib/radar-details";
import { appliquerProposition, normaliserDonnees, resumeProjet } from "../../../../lib/radar-chat-engine";
import { compresserPhoto, MESSAGE_PHOTOS_TROP_LOURDES } from "../../../../lib/photo-compression";
import { TOTAL_ETAPES } from "../../../../lib/radar-etapes";
import "../../cli02.css";
import "../../cli03.css";
import "../../cli-complements.css";
import "../radar-client.css";

// Charte Koji Client (30 nov.) : tout le parcours reprend les classes des
// écrans déjà convertis (kc- de client.css, kc2- de cli02.css, kc3- de
// cli03.css) ; radar-client.css n'ajoute que ce qui manquait (kcr-).
// Comportement, appels et états inchangés.

// Creer une offre — deux onglets ("Offre IA" / "Saisie libre").
//
// v4 (12 oct) : l'onglet "Offre IA" ne passe plus par un parcours en etapes
// (questions fixes puis 6 ecrans de formulaire separes — equipements, style,
// etat general, travaux, precisions, recap). Le chat (app/api/radar-chat,
// moteur 100% IA avec tool use, meme moteur que app/client/radar/new-chat/
// page.jsx) pose lui-meme toutes les questions necessaires — y compris
// celles que les anciens ecrans posaient — puis enchaine DIRECTEMENT sur le
// recapitulatif existant, inchange, une fois terminer_collecte appelee.
// Toujours /api/expertise-koji pour la fourchette de prix, /api/chantier-
// offres pour la publication — jamais de devis interne montre, jamais
// d'estimation avant que le client ne la demande.
//
// Maquette PRO-13.5 (30 nov.) : à la publication, seules la ville et le code
// postal sont demandés (lib/adresse-demande.js) ; l'adresse exacte l'est
// quand le particulier confirme une visite (Messages, fiche de la demande).
// Le budget est une question facultative, gardée telle quelle, sans effet
// sur aucun calcul ; aucun prix Koji n'est jamais affiché ici.

function SparkleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
function PencilIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 21l4-1 11-11-3-3L4 17l-1 4zM14 6l3 3" />
    </svg>
  );
}
function UploadIcon() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 16V4M7 9l5-5 5 5" />
      <path d="M4 16v3a2 2 0 002 2h12a2 2 0 002-2v-3" />
    </svg>
  );
}
// Champ modifiable du récapitulatif (kc-fld) : une ligne, ou un texte sur
// plusieurs lignes quand `rows` est donné.
function Champ({ id, label, value, onChange, rows, placeholder }) {
  return (
    <div className="kc-fld">
      <label htmlFor={id}>{label}</label>
      {rows
        ? <textarea id={id} rows={rows} value={value || ""} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
        : <input id={id} type="text" value={value || ""} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />}
    </div>
  );
}

// Lieu du chantier à la publication (maquette PRO-13.5) : ville et code
// postal seulement.
const CODE_POSTAL = /^\d{5}$/;
const LIEU_VIDE = { address: "", city: "", postalCode: "", lat: null, lon: null };
const lieuValide = (lieu) => Boolean(String(lieu?.city || "").trim()) && CODE_POSTAL.test(String(lieu?.postalCode || "").trim());
const texteLieu = (lieu) => [lieu?.postalCode, lieu?.city].filter(Boolean).join(" ");

// « 69003 Lyon », « Lyon 69003 », « 12 rue X, 69003 Lyon » → { city,
// postalCode } ; null si le texte ne contient pas les deux (au mieux).
function lieuDepuisTexte(texte) {
  const t = String(texte || "").replace(/\s+/g, " ").trim();
  const avant = /\b(\d{5})\s+(\p{L}[\p{L}'’ -]*)/u.exec(t);
  if (avant) return { postalCode: avant[1], city: avant[2].trim().replace(/[ -]+$/, "") };
  const apres = /(\p{L}[\p{L}'’ -]*?)[\s,]*\(?(\d{5})\)?(?!\d)/u.exec(t);
  if (apres) return { postalCode: apres[2], city: apres[1].trim().replace(/[ -]+$/, "") };
  return null;
}

// Coordonnées de la commune (BAN), pour le matching géographique des
// entreprises ; le lieu reste valable sans elles.
async function completerCoordonnees(lieu) {
  if (lieu.lat != null && lieu.lon != null) return lieu;
  try {
    const q = encodeURIComponent(texteLieu(lieu));
    const response = await fetch(`https://api-adresse.data.gouv.fr/search/?q=${q}&type=municipality&postcode=${encodeURIComponent(lieu.postalCode)}&limit=1`);
    const data = await response.json();
    const feature = data.features?.[0];
    if (!feature) return lieu;
    const [lon, lat] = feature.geometry.coordinates;
    return { ...lieu, lat, lon };
  } catch {
    return lieu;
  }
}

// « Ville du chantier » : suggestions de communes (RadarAddressAutocomplete,
// variante ville) ; une fois choisie, la ville s'affiche avec « Modifier ».
function VilleChantier({ id, lieu, saisie, onSaisie, onChoix, onManuel, onModifier, autoFocus }) {
  return (
    <div className="kc-fld">
      <label htmlFor={id}>Ville du chantier</label>
      {lieuValide(lieu) ? (
        <div className="kcr-ville">
          <input id={id} type="text" readOnly value={texteLieu(lieu)} />
          <button type="button" className="kc3-lien" onClick={onModifier}>Modifier</button>
        </div>
      ) : (
        <RadarAddressAutocomplete variante="ville" id={id} autoFocus={autoFocus} value={saisie} onChange={onSaisie} onSelect={onChoix} onManualSubmit={onManuel} />
      )}
      <small className="kc-s">L'adresse exacte n'est demandée qu'au moment où vous confirmez une visite avec une entreprise.</small>
    </div>
  );
}
function SendIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 2L11 13" />
      <path d="M22 2L15 22l-4-9-9-4 20-7z" />
    </svg>
  );
}

function PaperclipIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21.44 11.05l-9.19 9.19a5 5 0 01-7.07-7.07l9.19-9.19a3.5 3.5 0 014.95 4.95l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48" />
    </svg>
  );
}
function CameraIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 8a2 2 0 012-2h1l1.5-2h7L17 6h1a2 2 0 012 2v10a2 2 0 01-2 2H6a2 2 0 01-2-2V8z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}
function GalleryIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="2" />
      <path d="M21 16l-5.5-5.5L5 21" />
    </svg>
  );
}

function MicIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0014 0M12 18v3" />
    </svg>
  );
}

// Texte lu par les lecteurs d'écran seulement (annonce du dernier message
// de l'assistant, audit F10).
const LECTEUR_SEUL = { position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0 };

// Dictée (maquette PRO-13.5 « texte libre ou voix », audit F7) : la
// reconnaissance vocale du navigateur, quand il en a une (Chrome, Edge,
// Safari) ; sinon le bouton n'apparaît pas.
function reconnaissanceVocale() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function nowTime() {
  return new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

// Avant un evenement "choice"/"photo-request", le texte deja diffuse en
// direct (liveText) peut soit redire la meme question (redondant, a
// supprimer), soit etre un vrai accuse de reception/une vraie proposition de
// l'IA (ex: "je vous propose du grès cérame") — a GARDER dans la discussion.
// Remplace l'ancienne regle "supprime tout ce qui finit par un ?" (12 oct,
// bug remonte par Amira : une vraie proposition finissant par une question
// disparaissait completement) par une comparaison de mots partages avec la
// question/le sujet de l'outil — ne supprime que si c'est vraiment la meme
// chose reformulee.
function looksRedundantWithPrompt(ack, prompt) {
  if (!ack || !prompt) return false;
  const words = (s) => s
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3);
  const ackWords = new Set(words(ack));
  const promptWords = new Set(words(prompt));
  if (ackWords.size === 0 || promptWords.size === 0) return false;
  let shared = 0;
  for (const w of ackWords) if (promptWords.has(w)) shared += 1;
  return shared / Math.min(ackWords.size, promptWords.size) >= 0.6;
}

// Réponses relues par le client, envoyées à l'expertise et publiées pour
// les entreprises : sans les photos (envoyées une seule fois à part) ni les
// marqueurs internes de l'écran (audit A1, A6).
function reponsesSansPhotos(answers = {}) {
  return Object.fromEntries(Object.entries(answers).filter(([cle]) => cle !== "photos" && !cle.startsWith("_")));
}

// Panneau « Votre projet se remplit au fil de vos réponses » (maquette
// PRO-13.5, audits F1) : ce que l'assistant a déjà retenu, jamais de prix.
// Les hypothèses de Koji sont marquées « proposée par Koji », à accepter ou
// à retirer ; « Quand » n'est rempli que si le client l'a dit (le délai
// n'est jamais demandé). Sur ordinateur, à côté du chat.
function PanneauProjet({ projet, visiteur, onProposition, occupe }) {
  const lignes = [
    ["Pièce", projet?.piece],
    ["Travaux", (projet?.travaux || []).join(" · ") || (projet?.metier ? projet.metier : "")]
  ];
  const suite = [
    ["Votre budget", projet?.budget],
    ["Photos", projet?.photos ? `${projet.photos} ajoutée${projet.photos > 1 ? "s" : ""}` : ""],
    ["Accès", projet?.acces],
    ["Quand", projet?.quand],
    ["Ville", projet?.ville]
  ];
  const propositions = Array.isArray(projet?.propositions) ? projet.propositions : [];
  const ligne = ([libelle, valeur]) => (
    <div className="kc-cr" key={libelle}><span>{libelle}</span><b className={valeur ? "" : "kcr-vide"}>{valeur || "à préciser"}</b></div>
  );
  return (
    <section className="kc3-pan kcr-projet" aria-label="Votre projet">
      <h3>Votre projet <small>se remplit au fil de vos réponses</small></h3>
      {lignes.map(ligne)}
      {propositions.length > 0 ? (
        <div className="kcr-props" role="group" aria-label="Propositions de Koji">
          {propositions.map((p) => (
            <div className="kcr-prop" key={p.cle}>
              <p><span>{p.libelle}</span> {p.valeur} <small>· proposée par Koji</small></p>
              <div>
                <button type="button" className="kc3-lien" disabled={occupe} onClick={() => onProposition?.(p.cle, "accepter")} aria-label={`Accepter la proposition de Koji : ${p.libelle}`}>Accepter</button>
                <button type="button" className="kc3-lien" disabled={occupe} onClick={() => onProposition?.(p.cle, "retirer")} aria-label={`Retirer la proposition de Koji : ${p.libelle}`}>Retirer</button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {suite.map(ligne)}
      <p className="kc-s">
        {visiteur
          ? "Votre projet reste sur cette page : votre espace Koji se crée quand vous l'envoyez, en 30 secondes, sans mot de passe."
          : "Votre projet est gardé si vous quittez : retrouvez-le dans Mes projets."}
      </p>
    </section>
  );
}

// Ordre des phases de l'onglet "Offre IA", pour l'indicateur de
// progression (points) — la maquette d'Amira numerote chaque etape.
const IA_PHASES = ["hero", "chat", "recap", "result"];

function getStoredUser() {
  if (typeof window === "undefined") return null;
  try { return JSON.parse(localStorage.getItem("koji-user") || "null"); } catch { return null; }
}

export default function NewRadarOffrePage() {
  const [mode, setMode] = useState("ia"); // ia | manuel
  const [phase, setPhase] = useState("hero"); // hero | chat | recap | loading | result
  const [metier, setMetier] = useState("");
  const [photos, setPhotos] = useState([]);
  // Agrandissement d'une photo au clic (8 oct, demande d'Amira) — une seule
  // photo a la fois, affichee en grand dans une carte ouvrable par-dessus la
  // conversation ; null = fermee.
  const [lightboxPhoto, setLightboxPhoto] = useState(null);
  useEffect(() => {
    if (!lightboxPhoto) return;
    const onKeyDown = (e) => { if (e.key === "Escape") setLightboxPhoto(null); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxPhoto]);
  // Menu "prendre une photo / depuis la galerie" du trombone (12 oct,
  // demande d'Amira) — ferme au clic en dehors, meme principe que la
  // lightbox ci-dessus.
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const attachMenuRef = useRef(null);
  useEffect(() => {
    if (!attachMenuOpen) return;
    const onClickOutside = (e) => {
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target)) setAttachMenuOpen(false);
    };
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [attachMenuOpen]);
  const [description, setDescription] = useState("");
  const [surface, setSurface] = useState("");
  // Lieu du chantier : ville et code postal (address reste vide, l'adresse
  // exacte est donnée à la confirmation d'une visite).
  const [address, setAddress] = useState(LIEU_VIDE);
  const [addressDraft, setAddressDraft] = useState("");
  // Budget facultatif, texte libre tel que donné (jamais un prix Koji).
  const [budget, setBudget] = useState("");
  const [expertise, setExpertise] = useState(null);
  const [selectedConseils, setSelectedConseils] = useState(new Set());
  const [error, setError] = useState("");
  const [publishing, setPublishing] = useState(false);
  // Accord donné à la publication (maquette CLI-01) : jamais pré-coché.
  const [accepte, setAccepte] = useState(false);
  // Detail de la fourchette par lot (1er oct, demande d'Amira : "le prix
  // soit cliquable et detaille, le total de chaque metier").
  const [showBreakdown, setShowBreakdown] = useState(false);
  // « Recevoir les propositions » (CLI-01, lot C) : un visiteur sans compte
  // crée son espace au moment de l'analyse ou de la publication, puis
  // l'action reprend ({ action, suite } ; null = fermé).
  const [inscription, setInscription] = useState(null);
  function exigerCompte(action, suite) {
    if (getStoredUser()?.id) return true;
    setInscription({ action, suite });
    return false;
  }

  // Etat du nouveau chat 100% IA (12 oct, meme moteur que app/client/radar/
  // new-chat/page.jsx — voir sendToEngine plus bas) — plus de liste de
  // questions fixe cote client, Claude pilote la conversation lui-meme via
  // ses outils (lib/radar-assistant-tools.js) et le brouillon structure
  // (radar_offer_drafts) cote serveur.
  const [turns, setTurns] = useState([]);
  // Identifiant stable pour toute la conversation (2 oct, demande d'Amira :
  // enregistrer la conversation "en cas ou on rencontre un probleme",
  // consultable cote admin). Regenere a chaque nouvelle conversation
  // (openChat/restart) — voir logConversation plus bas.
  const [conversationId, setConversationId] = useState(() => `radarconv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [expertiseAnswers, setExpertiseAnswers] = useState({});
  // Question a choix en attente de reponse (10 oct, outil proposer_choix) —
  // affichee via <ChoiceList />, EN PLUS du champ de texte libre habituel,
  // jamais a sa place (le client garde toujours la possibilite de repondre
  // en texte).
  const [pendingChoice, setPendingChoice] = useState(null);
  // Demande de photo en attente (10 oct, outil demander_photo) — simple
  // bandeau au-dessus du formulaire, le trombone reste le seul moyen
  // d'envoyer une photo.
  const [pendingPhotoRequest, setPendingPhotoRequest] = useState(null);
  // Panneau « Votre projet se remplit » : renvoyé par le serveur à chaque tour.
  const [projetEnCours, setProjetEnCours] = useState(null);
  const [champsRecap, setChampsRecap] = useState([]);
  // Dictée : disponible seulement si le navigateur sait la faire (lu après
  // le montage, pour un rendu identique côté serveur).
  const [dicteeDispo, setDicteeDispo] = useState(false);
  const [dictee, setDictee] = useState(false);
  const dicteeRef = useRef(null);
  useEffect(() => {
    setDicteeDispo(Boolean(reconnaissanceVocale()));
    return () => { try { dicteeRef.current?.abort(); } catch { /* rien */ } };
  }, []);
  // Dernier message de l'assistant, annoncé une fois complet (audit F10).
  const [annonce, setAnnonce] = useState("");
  const draftIdRef = useRef("");
  // Visiteur sans compte (CTA « Décrire mon projet ») : le serveur n'écrit
  // rien en base ; le brouillon vit ici, renvoyé à chaque tour (`donnees`),
  // jusqu'à la création du compte à l'analyse ou à la publication.
  const donneesVisiteurRef = useRef(null);
  const [visiteur, setVisiteur] = useState(false);
  // « Réessayer » après une erreur de l'assistant (audit B13) : le dernier
  // envoi, rejoué tel quel.
  const dernierEnvoiRef = useRef(null);
  const [peutReessayer, setPeutReessayer] = useState(false);
  const [propositionEnCours, setPropositionEnCours] = useState(false);
  const cameraInputRef = useRef(null);
  const galerieInputRef = useRef(null);
  const messagesEndRef = useRef(null);
  const bottomAnchorRef = useRef(null);

  // Scrolle vers le bas a chaque reponse — pas seulement la liste de bulles
  // (messagesEndRef, a l'interieur du conteneur a hauteur fixe), mais aussi
  // la page entiere jusqu'au bas du bloc interactif (bottomAnchorRef, APRES
  // la nouvelle question a choix / le composeur) (12 oct, bug remonte par
  // Amira : sans ca, la nouvelle question + ses options apparaissaient sous
  // la ligne de flottaison et la page semblait "remonter" a chaque reponse).
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    bottomAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, sending, pendingChoice, pendingPhotoRequest, streamingText]);

  // Pont avec un lien ?draftId= direct (ex: reprise d'une conversation) —
  // charge l'etat structure depuis radar_offer_drafts et saute directement
  // au recap. Meme chargeur que la fin de la conversation normale (voir
  // loadDraftIntoRecap plus bas, defini apres sendToEngine mais accessible
  // ici par hoisting de la declaration de fonction).
  const [loadingDraft, setLoadingDraft] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const draftId = params.get("draftId");
    if (!draftId) return;
    // « Continuer » depuis Mes projets (CLI-01) : la conversation reprend sur
    // le même brouillon, l'assistant sait déjà ce qui a été dit.
    if (params.get("reprendre") === "1") { reprendreBrouillon(draftId); return; }
    setLoadingDraft(true);
    loadDraftIntoRecap(draftId)
      .catch(() => setError("Impossible de charger votre projet. Réessayez depuis le chat."))
      .finally(() => setLoadingDraft(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Demande KojiPage restée sans réponse 48 h (note v3) : « Proposer sur le
  // Radar » ouvre la saisie libre préremplie avec la demande ; le client
  // relit, complète le code postal et publie lui-même.
  const depuisDemandeRef = useRef("");
  useEffect(() => {
    if (typeof window === "undefined") return;
    const id = new URLSearchParams(window.location.search).get("depuis");
    if (!id) return;
    fetch(`/api/client/demande-kojipage?id=${encodeURIComponent(id)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const d = data?.demande;
        if (!d) return;
        depuisDemandeRef.current = id;
        setMode("manuel");
        setPhase("form");
        setDescription(d.description || "");
        if (d.surface) setSurface(String(d.surface));
        if (d.budget) setBudget(d.budget);
        if (d.ville) setAddress({ ...LIEU_VIDE, city: d.ville });
      })
      .catch(() => {});
  }, []);

  function switchMode(next) {
    if (phase !== "form" && phase !== "hero") return;
    setMode(next);
    // "Saisie libre" n'a pas d'ecran d'accueil dedie — va directement au
    // formulaire ; "Offre IA" repasse par l'accueil si on y revient.
    setPhase(next === "manuel" ? "form" : "hero");
    setError("");
  }

  function onPhotosChange(event) {
    const files = Array.from(event.target.files || []).slice(0, 8 - photos.length);
    if (!files.length) return;
    // Réduites avant l'envoi (1 600 px, JPEG) : audit A6.
    Promise.all(files.map((f) => compresserPhoto(f)))
      .then((dataUrls) => setPhotos((p) => [...p, ...dataUrls.filter(Boolean)].slice(0, 8)));
    event.target.value = "";
  }
  function removePhoto(index) {
    setPhotos((p) => p.filter((_, i) => i !== index));
  }

  // Journal de la conversation : écrit par le serveur à chaque tour
  // (ai_conversations). L'ancien appel /api/radar-assistant/log, qui
  // réécrivait tout l'état partagé à chaque message, est retiré (audit B15).

  // Ouvre directement la discussion : l'assistant koji ouvre lui-meme la
  // conversation (accueil personnalise par prenom, voir isFirstMessage dans
  // lib/radar-chat-prompt.js), via un message "Bonjour" synthetique jamais
  // affiche cote client — seule la reponse de l'IA apparait. Les photos
  // restent attachables a tout moment via le trombone de la barre de saisie.
  function openChat() {
    setError("");
    setPhotos([]);
    setConversationId(`radarconv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    draftIdRef.current = "";
    donneesVisiteurRef.current = null;
    setVisiteur(false);
    setPeutReessayer(false);
    setExpertiseAnswers({});
    setProjetEnCours(null);
    setPendingChoice(null);
    setPendingPhotoRequest(null);
    setPhase("chat");
    setTurns([]);
    sendToEngine([{ role: "user", text: "Bonjour" }], []);
  }

  // Reprend un brouillon en cours : même ouverture que openChat, mais sur le
  // brouillon existant. Le serveur vérifie qu'il appartient bien au compte ;
  // s'il est déjà complet, il renvoie vers le récapitulatif.
  async function reprendreBrouillon(id) {
    setMode("ia");
    setError("");
    setPhotos([]);
    setConversationId(`radarconv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    draftIdRef.current = id;
    donneesVisiteurRef.current = null;
    setVisiteur(false);
    setPeutReessayer(false);
    setExpertiseAnswers({});
    setProjetEnCours(null);
    setPendingChoice(null);
    setPendingPhotoRequest(null);
    setPhase("chat");
    // La conversation déjà tenue est réaffichée et renvoyée à l'assistant
    // (audit E2) ; sans elle, l'assistant repart des seuls champs retenus.
    let historique = [];
    try {
      const response = await fetch(`/api/radar-chat/draft/${encodeURIComponent(id)}`);
      const body = await response.json().catch(() => ({}));
      if (response.ok && Array.isArray(body.draft?.historique)) {
        historique = body.draft.historique
          .filter((t) => t && (t.role === "user" || t.role === "assistant") && typeof t.text === "string")
          .map((t) => ({ role: t.role, text: t.text }));
      }
    } catch { /* reprise sans l'historique */ }
    setTurns(historique);
    sendToEngine([...historique, { role: "user", text: "Bonjour, je reprends ma demande là où je l'avais laissée." }], []);
  }

  // Charge un brouillon termine (radar_offer_drafts) et saute directement au
  // recap — reutilise a la fois par le pont ?draftId= (lien direct) et par
  // la fin normale de la conversation (sendToEngine, evenement "done" avec
  // finished=true une fois terminer_collecte appelee cote serveur).
  async function loadDraftIntoRecap(id) {
    const response = await fetch(`/api/radar-chat/draft/${encodeURIComponent(id)}`);
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Brouillon introuvable.");
    draftIdRef.current = id;
    remplirRecap(body.draft?.data || {});
  }

  // Récapitulatif à partir des données du brouillon : celui du serveur, ou
  // celui gardé dans la page pour un visiteur sans compte (avec les photos
  // envoyées pendant la conversation).
  function remplirRecap(brut, photosDuProjet) {
    // Valeurs relues de façon tolérante : une liste enregistrée par l'IA ne
    // casse plus l'écran (audit A4).
    const data = normaliserDonnees(brut || {});
    if (Array.isArray(photosDuProjet)) data.photos = photosDuProjet.slice(0, 8);
    setMetier(data.metier || "Tout corps d'état");
    setMode("ia");
    setExpertiseAnswers({ ...data, _needsRoomBreakdown: Array.isArray(data.rooms) && data.rooms.length > 0, _freeformSummary: true });
    // Champs affichés au récapitulatif : ceux que l'assistant a remplis (un
    // champ vidé pendant la relecture reste à l'écran).
    setChampsRecap(CHAMPS_PROJET.map((c) => c.cle).filter((cle) => Boolean(data[cle])));
    if (Array.isArray(data.photos)) setPhotos(data.photos);
    // Ville et budget donnés à l'assistant : « 69003 Lyon » ou « Lyon
    // 69003 » remplit la ville ; sinon le texte reste dans le champ, avec
    // ses suggestions, pour que le client choisisse.
    const lieu = lieuDepuisTexte(data.adresse);
    if (lieu) { setAddress({ ...LIEU_VIDE, ...lieu }); setAddressDraft(""); }
    else { setAddress(LIEU_VIDE); setAddressDraft(String(data.adresse || "").trim()); }
    setBudget(budgetDonne(data.budget));
    setPhase("recap");
  }

  // Un tour de conversation avec le nouveau moteur 100% IA (app/api/radar-
  // chat — streaming SSE + tool use cote serveur, meme moteur que app/client/
  // radar/new-chat/page.jsx). Claude pose lui-meme la question suivante et
  // appelle ses outils (enregistrer_info/proposer_choix/demander_photo/
  // consulter_bibliotheque_prix/terminer_collecte) au fil de l'eau — plus
  // aucune liste de questions fixe ni garde-fou cote code ici.
  async function sendToEngine(nextTurns, photosForThisTurn) {
    setSending(true);
    setError("");
    setStreamingText("");
    setPendingPhotoRequest(null);
    setPeutReessayer(false);
    dernierEnvoiRef.current = { nextTurns, photosForThisTurn };
    const user = getStoredUser();
    const prenom = (user?.name || "").trim().split(/\s+/)[0] || "";
    // Photos envoyées pendant la conversation (visiteur sans compte : le
    // serveur ne les garde pas).
    const photosEnvoyees = nextTurns.flatMap((t) => (Array.isArray(t.photos) ? t.photos : [])).slice(0, 8);

    try {
      const response = await fetch("/api/radar-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turns: nextTurns.map(({ role, text }) => ({ role, text })),
          conversationId,
          draftId: draftIdRef.current || undefined,
          photos: photosForThisTurn,
          prenom,
          donnees: donneesVisiteurRef.current || undefined
        })
      });
      if (response.status === 413) throw new Error(MESSAGE_PHOTOS_TROP_LOURDES);
      // Jamais d'impasse « Session expirée » : la création de l'espace,
      // puis le même message repart.
      if (response.status === 401) {
        setInscription({ action: "continuer avec l'assistant Koji", suite: () => sendToEngine(nextTurns, photosForThisTurn) });
        return;
      }
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "L'assistant n'a pas pu répondre.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let liveText = "";
      let uiHandled = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() || "";
        for (const frame of frames) {
          const eventMatch = /event: (\w+)/.exec(frame);
          const dataMatch = /data: (.+)/.exec(frame);
          if (!eventMatch || !dataMatch) continue;
          const eventType = eventMatch[1];
          let data;
          try { data = JSON.parse(dataMatch[1]); } catch { continue; }

          if (eventType === "draft") {
            // Identifiant du brouillon dès le début du tour (audit A5) : une
            // erreur plus loin ne fait plus repartir d'un brouillon vide.
            if (data.draftId) draftIdRef.current = data.draftId;
          } else if (eventType === "delta") {
            liveText += data.text;
            setStreamingText(liveText);
          } else if (eventType === "choice") {
            // Accuse de reception deja diffuse (s'il n'est pas une pure
            // redite de la question de l'outil) devient sa propre bulle
            // D'ABORD — jamais supprime pour la seule raison qu'il finit par
            // un "?" (bug remonte par Amira : une vraie proposition de l'IA
            // disparaissait) — puis la question de l'outil devient la
            // sienne ; les options s'affichent a part sous le composeur
            // habituel. Purge liveText pour ne pas le reafficher au "done".
            const ack = liveText.trim();
            const redundant = looksRedundantWithPrompt(ack, data.question || "");
            setTurns((current) => {
              const withAck = ack && !redundant ? [...current, { role: "assistant", text: ack, time: nowTime() }] : current;
              return data.question ? [...withAck, { role: "assistant", text: data.question, time: nowTime() }] : withAck;
            });
            liveText = "";
            uiHandled = true;
            setStreamingText("");
            setPendingChoice(data);
            setAnnonce(data.question || "");
          } else if (eventType === "photo-request") {
            const ack = liveText.trim();
            if (ack && !looksRedundantWithPrompt(ack, data.sujet || "")) {
              setTurns((current) => [...current, { role: "assistant", text: ack, time: nowTime() }]);
            }
            liveText = "";
            uiHandled = true;
            setStreamingText("");
            setPendingPhotoRequest(data);
            setAnnonce(`Une photo aiderait : ${data.sujet || "l'état actuel"}.`);
          } else if (eventType === "done") {
            draftIdRef.current = data.draftId || "";
            const deVisiteur = data.donnees && typeof data.donnees === "object";
            if (deVisiteur) { donneesVisiteurRef.current = data.donnees; setVisiteur(true); }
            const finalMessage = uiHandled ? "" : (data.message || liveText || "").trim();
            // setTurns part d'un update FONCTIONNEL (current), jamais de
            // nextTurns ici — nextTurns contient le "Bonjour" synthetique du
            // demarrage automatique (jamais pousse dans l'etat visible par
            // openChat), le reintroduire via nextTurns l'aurait fait
            // apparaitre comme une vraie bulle (bug remonte par Amira,
            // visible uniquement sur le tout premier message).
            if (finalMessage) setTurns((current) => [...current, { role: "assistant", text: finalMessage, time: nowTime() }]);
            if (finalMessage) setAnnonce(finalMessage);
            setStreamingText("");
            if (data.projet) setProjetEnCours(deVisiteur ? { ...data.projet, photos: photosEnvoyees.length } : data.projet);
            if (data.finished) {
              if (deVisiteur) remplirRecap(data.donnees, photosEnvoyees);
              else {
                loadDraftIntoRecap(data.draftId).catch(() => { setError("Impossible de charger le récapitulatif. Réessayez."); setPeutReessayer(true); });
              }
            }
          } else if (eventType === "error") {
            if (data.draftId) draftIdRef.current = data.draftId;
            if (data.donnees && typeof data.donnees === "object") { donneesVisiteurRef.current = data.donnees; setVisiteur(true); }
            setPeutReessayer(true);
            // Ce qui était déjà écrit reste dans le fil.
            const partiel = liveText.trim();
            if (partiel && !uiHandled) setTurns((current) => [...current, { role: "assistant", text: partiel, time: nowTime() }]);
            liveText = "";
            setStreamingText("");
            setError(data.message || "L'assistant n'a pas pu répondre.");
          }
        }
      }
    } catch (err) {
      setError(err.message || "L'assistant n'a pas pu répondre. Réessayez.");
      setPeutReessayer(true);
    } finally {
      setSending(false);
    }
  }

  // « Réessayer » : le dernier envoi repart tel quel (le message du client
  // est déjà dans le fil).
  function reessayer() {
    const envoi = dernierEnvoiRef.current;
    if (!envoi || sending) return;
    sendToEngine(envoi.nextTurns, envoi.photosForThisTurn);
  }

  // Proposition de Koji acceptée ou retirée depuis le panneau (F1).
  async function repondreProposition(cle, action) {
    if (sending || propositionEnCours) return;
    if (donneesVisiteurRef.current) {
      const champ = appliquerProposition(donneesVisiteurRef.current, cle, action);
      if (!champ) return;
      donneesVisiteurRef.current = { ...donneesVisiteurRef.current, ...champ };
      setProjetEnCours((p) => ({ ...resumeProjet(donneesVisiteurRef.current), photos: p?.photos || 0 }));
      return;
    }
    if (!draftIdRef.current) return;
    setPropositionEnCours(true);
    try {
      const response = await fetch(`/api/radar-chat/draft/${encodeURIComponent(draftIdRef.current)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proposition: cle, action })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "La proposition n'a pas pu être enregistrée. Réessayez.");
      if (body.projet) setProjetEnCours(body.projet);
    } catch (err) {
      setError(err.message);
    } finally {
      setPropositionEnCours(false);
    }
  }

  function answerText(text) {
    const trimmed = text.trim();
    if ((!trimmed && photos.length === 0) || sending) return;
    // Les photos jointes partent DANS la bulle du message envoye (8 oct,
    // demande d'Amira), jamais dans une liste a part.
    const userTurn = { role: "user", text: trimmed, time: nowTime() };
    if (photos.length > 0) userTurn.photos = photos;
    const nextTurns = [...turns, userTurn];
    setTurns(nextTurns);
    setDraft("");
    setPendingChoice(null);
    const photosForThisTurn = photos;
    setPhotos([]);
    sendToEngine(nextTurns, photosForThisTurn);
  }

  // Dictée : le texte reconnu s'ajoute au champ, le client relit et envoie.
  function basculerDictee() {
    const Reconnaissance = reconnaissanceVocale();
    if (!Reconnaissance) return;
    if (dictee) { try { dicteeRef.current?.stop(); } catch { /* rien */ } return; }
    try {
      const r = new Reconnaissance();
      r.lang = "fr-FR";
      r.interimResults = false;
      r.maxAlternatives = 1;
      r.onresult = (e) => {
        const texte = Array.from(e.results || []).map((res) => res[0]?.transcript || "").join(" ").trim();
        if (texte) setDraft((d) => (d.trim() ? `${d.trim()} ${texte}` : texte));
      };
      r.onerror = (e) => {
        if (e?.error === "not-allowed" || e?.error === "service-not-allowed") setError("Autorisez le micro dans votre navigateur pour dicter, ou écrivez votre réponse.");
      };
      r.onend = () => setDictee(false);
      dicteeRef.current = r;
      setDictee(true);
      r.start();
    } catch {
      setDictee(false);
    }
  }

  function handleChatSubmit(event) {
    event.preventDefault();
    answerText(draft);
  }

  // Commune choisie dans les suggestions (BAN, type=municipality) : ville,
  // code postal et coordonnées, jamais de rue.
  function selectVille(feature) {
    const [lon, lat] = feature.geometry.coordinates;
    setAddress({
      address: "",
      city: feature.properties.city || feature.properties.name || "",
      postalCode: feature.properties.postcode || "",
      lat, lon
    });
    setAddressDraft("");
    setError("");
  }

  // Validée sans choisir de suggestion : acceptée si le texte contient la
  // ville et le code postal (« 69003 Lyon »), sinon le client est invité à
  // les donner.
  function submitVilleManuelle(text) {
    const lieu = lieuDepuisTexte(text);
    if (!lieu) { setError(MESSAGE_LIEU); return; }
    setAddress({ ...LIEU_VIDE, ...lieu });
    setAddressDraft("");
    setError("");
  }

  function modifierVille() {
    setAddressDraft(address.city || "");
    setAddress(LIEU_VIDE);
  }

  const villeChantier = (id, autoFocus) => (
    <VilleChantier
      id={id}
      lieu={address}
      saisie={addressDraft}
      onSaisie={setAddressDraft}
      onChoix={selectVille}
      onManuel={submitVilleManuelle}
      onModifier={modifierVille}
      autoFocus={autoFocus}
    />
  );
  const champBudget = (id) => (
    <Champ id={id} label="Budget (facultatif)" value={budget} onChange={setBudget} placeholder="ex. 5 000 à 10 000 €" />
  );

  // Edition directement sur l'ecran recapitulatif (30 sept, demande d'Amira :
  // "modifier quelque chose" ne doit plus quitter cette page) — met a jour
  // un champ texte issu de la conversation garde-fou (adresse, surface...).
  function setAnswerField(key, value) {
    setExpertiseAnswers((current) => ({ ...current, [key]: value }));
  }

  // Edition d'un ajout de derniere minute (1er oct, demande d'Amira :
  // plusieurs ajouts possibles, un par un — voir app/api/radar-assistant) —
  // expertiseAnswers.complements est une liste de {item, precision}.
  function setComplementField(index, field, value) {
    setExpertiseAnswers((current) => {
      const complements = Array.isArray(current.complements) ? [...current.complements] : [];
      complements[index] = { ...complements[index], [field]: value };
      return { ...current, complements };
    });
  }

  function removeComplement(index) {
    setExpertiseAnswers((current) => {
      const complements = Array.isArray(current.complements) ? current.complements.filter((_, i) => i !== index) : [];
      return { ...current, complements };
    });
  }

  // Edition d'une piece sur le recapitulatif (1er oct, decoupage par piece)
  // — expertiseAnswers.rooms est la liste structuree construite cote serveur
  // (app/api/radar-assistant), modifiable ici comme tout le reste.
  function setRoomField(index, field, value) {
    setExpertiseAnswers((current) => {
      const rooms = Array.isArray(current.rooms) ? [...current.rooms] : [];
      rooms[index] = { ...rooms[index], [field]: value };
      return { ...current, rooms };
    });
  }

  function removeRoom(index) {
    setExpertiseAnswers((current) => {
      const rooms = Array.isArray(current.rooms) ? current.rooms.filter((_, i) => i !== index) : [];
      return { ...current, rooms };
    });
  }

  // Valide le recapitulatif : ville et code postal obligatoires, coordonnées
  // de la commune (matching geographique des entreprises, voir
  // completerCoordonnees) puis lance l'expertise — passe l'objet directement a
  // launchExpertise plutot que de compter sur expertiseAnswers (setState
  // est asynchrone, la valeur en state ne serait pas encore a jour).
  async function confirmRecap() {
    if (!lieuValide(address)) { setError(MESSAGE_LIEU); return; }
    const lieu = await completerCoordonnees(address);
    setAddress(lieu);
    const normes = normesFor(metier);
    const enriched = { ...expertiseAnswers, metier, normes, adresse: texteLieu(lieu) };
    setExpertiseAnswers(enriched);
    launchExpertise(enriched);
  }

  async function launchExpertise(overrideAnswers) {
    if (mode === "manuel") {
      if (!description.trim()) { setError("Décrivez les travaux à réaliser."); return; }
      if (!lieuValide(address)) { setError(MESSAGE_LIEU); return; }
    }
    const answers = mode === "ia"
      ? (overrideAnswers || expertiseAnswers)
      : { intro: description.trim(), adresse: texteLieu(address), cotes: surface.trim() };
    if (!exigerCompte("lancer l'analyse de votre projet", () => launchExpertise(answers))) return;
    if (mode === "manuel") setAddress(await completerCoordonnees(address));
    setPhase("loading");
    setError("");
    try {
      const response = await fetch("/api/expertise-koji", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Les photos partent une seule fois, à part (audit A6).
        // Une relance remplace l'analyse précédente, qui ne reste pas
        // orpheline (audit D5).
        body: JSON.stringify({ answers: reponsesSansPhotos(answers), photos, remplaceExpertiseId: expertise?.expertiseId || undefined })
      });
      if (response.status === 413) throw new Error(MESSAGE_PHOTOS_TROP_LOURDES);
      const data = await response.json();
      // Session absente ou expirée : l'inscription au dernier moment, puis
      // l'analyse reprend, sans rien perdre.
      if (response.status === 401) {
        try { localStorage.removeItem("koji-user"); } catch { /* rien */ }
        setPhase(mode === "ia" ? "recap" : "form");
        setInscription({ action: "lancer l'analyse de votre projet", suite: () => launchExpertise(answers) });
        return;
      }
      if (!response.ok) throw new Error(data.error || "L'expertise n'a pas pu se terminer.");
      setExpertise(data);
      setSelectedConseils(new Set());
      setShowBreakdown(false);
      setPhase("result");
    } catch (err) {
      setError(err.message);
      setPhase(mode === "ia" ? "recap" : "form");
    }
  }

  function toggleConseil(id) {
    setSelectedConseils((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function publish() {
    if (!lieuValide(address)) { setError(MESSAGE_LIEU); return; }
    if (!accepte) { setError("Cochez la case d'accord pour publier votre projet."); return; }
    if (!exigerCompte("recevoir les propositions", () => publish())) return;
    setPublishing(true);
    setError("");
    try {
      const response = await fetch("/api/chantier-offres", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expertiseId: expertise.expertiseId,
          conseilsSelectionnes: Array.from(selectedConseils),
          photos,
          description: expertise.description,
          metier: expertise.metier,
          // Ville et code postal seulement : l'adresse exacte est demandée
          // à la confirmation d'une visite (maquette PRO-13.5).
          address: "",
          city: address.city.trim(),
          postalCode: address.postalCode.trim(),
          lat: address.lat,
          lon: address.lon,
          budget: budget.trim(),
          conversationId,
          // Tout ce que l'assistant a recueilli, avec les corrections du
          // récapitulatif, pour les entreprises (audit A1) ; le brouillon
          // publié quitte « Mes projets » (A3).
          details: mode === "ia" ? reponsesSansPhotos(expertiseAnswers) : { intro: description.trim(), cotes: surface.trim() },
          draftId: draftIdRef.current || undefined,
          // Demande KojiPage d'origine (note v3) : l'entreprise voit que le
          // client l'a soumise sur le Radar.
          depuisDemande: depuisDemandeRef.current || undefined,
          consentement: true
        })
      });
      if (response.status === 413) throw new Error(MESSAGE_PHOTOS_TROP_LOURDES);
      const data = await response.json();
      if (response.status === 401) {
        try { localStorage.removeItem("koji-user"); } catch { /* rien */ }
        setInscription({ action: "recevoir les propositions", suite: () => publish() });
        return;
      }
      if (!response.ok) throw new Error(data.error || "Erreur lors de la publication.");
      // Confirmation avant le retour à Mes projets (audit D7).
      setPhase("publie");
    } catch (err) {
      setError(err.message);
    } finally {
      setPublishing(false);
    }
  }

  // « Modifier ma demande » (audit A8) : retour au récapitulatif, rien
  // n'est effacé ; la saisie libre revient à son formulaire.
  function modifierDemande() {
    setError("");
    setAccepte(false);
    setPhase(mode === "ia" ? "recap" : "form");
  }

  // « Recommencer » efface la conversation : toujours après confirmation.
  function confirmerRecommencer() {
    const texte = visiteur
      ? "Recommencer depuis le début ? La conversation en cours et ce que Koji a retenu seront effacés."
      : "Recommencer depuis le début ? La conversation en cours sera effacée de cet écran (votre brouillon reste dans Mes projets).";
    if (typeof window !== "undefined" && !window.confirm(texte)) return;
    restart();
  }

  function restart() {
    setProjetEnCours(null);
    donneesVisiteurRef.current = null;
    setVisiteur(false);
    setPeutReessayer(false);
    setPhase(mode === "ia" ? "hero" : "form");
    setExpertise(null);
    setSelectedConseils(new Set());
    setError("");
    setTurns([]);
    setConversationId(`radarconv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    draftIdRef.current = "";
    setPendingChoice(null);
    setPendingPhotoRequest(null);
    setStreamingText("");
    setExpertiseAnswers({});
    setMetier("");
    setPhotos([]);
  }

  const iaStepIndex = IA_PHASES.indexOf(phase);
  const enCours = mode === "ia" && iaStepIndex > 0 && phase !== "loading" && phase !== "result";
  // « Étape N sur 6 » (maquette PRO-13.5, audit F3) : calculée par le
  // serveur sur ce que l'assistant a déjà retenu ; le récapitulatif est la
  // dernière étape.
  const etape = phase === "recap"
    ? { numero: TOTAL_ETAPES, total: TOTAL_ETAPES, libelle: "récapitulatif" }
    : (projetEnCours?.etape || { numero: 1, total: TOTAL_ETAPES, libelle: "vos travaux" });

  const cadre = (contenu) => (
    <div className={`${CHARTE_CLIENT} kc`}>
      <ClientTopbar titre="Publier un chantier" sousTitre="avec l'assistant Koji ou vous-même" backHref="/client" />
      <main className="kc-m">
        <div className={`kc2-in kcr${phase === "chat" ? " kcr-large" : ""}`}>
          <div className="kc-d kcr-hd">
            <span className="kc-ey">Avec l'assistant Koji, ou en remplissant vous-même.</span>
            <h1 className="kc-h">Publier un chantier</h1>
          </div>
          {contenu}
        </div>
      </main>
    </div>
  );

  if (loadingDraft) {
    return cadre(
      <div className="kc3-pan kcr-charge" role="status">
        <span className="kcr-roue" aria-hidden="true" />
        <p className="kc-p">Chargement de votre projet…</p>
      </div>
    );
  }

  return cadre(
    <>
      {phase === "form" || phase === "hero" ? (
        <div className="kc3-list" role="group" aria-label="Comment décrire votre projet">
          <button type="button" className={`kc3-row${mode === "ia" ? " on" : ""}`} aria-pressed={mode === "ia"} onClick={() => switchMode("ia")}>
            <span className="ic"><SparkleIcon /></span>
            <div>
              <strong>Avec l'assistant Koji</strong>
              <small>Description + photos, puis quelques questions</small>
            </div>
          </button>
          <button type="button" className={`kc3-row${mode === "manuel" ? " on" : ""}`} aria-pressed={mode === "manuel"} onClick={() => switchMode("manuel")}>
            <span className="ic"><PencilIcon /></span>
            <div>
              <strong>Je remplis moi-même</strong>
              <small>Un formulaire à remplir vous-même</small>
            </div>
          </button>
        </div>
      ) : null}

      {enCours ? (
        <div className="kcr-etape">
          <span className="kc-s">Étape {etape.numero} sur {etape.total} · {etape.libelle}</span>
          <div className="kc2-prog" aria-hidden="true"><i style={{ width: `${Math.round((etape.numero / etape.total) * 100)}%` }} /></div>
        </div>
      ) : null}

      {phase === "hero" && mode === "ia" ? (
        <section className="kc3-pan kcr-hero">
          <h2>Votre projet, <em>simplement.</em></h2>
          <p className="kc-p">
            Décrivez vos travaux, l'assistant Koji vous pose quelques questions, puis votre demande part aux artisans près de chez vous.
          </p>
          <button type="button" className="kc-btn" onClick={openChat}>Démarrer mon projet</button>
          <p className="kc-s">C'est gratuit, et c'est vous qui choisissez votre artisan.</p>
        </section>
      ) : null}

      {phase === "chat" ? (
        <div className="kcr-chat-grille">
        <section className="kc3-pan" aria-label="Assistant Koji">
          <div className="kc3-mh kcr-mh">
            <div>
              <b>Assistant Koji</b>
              {/* Transparence IA (maquette PRO-18, AI Act art. 50, audit F2). */}
              <small>Assistant IA · peut se tromper, vous relisez tout avant de publier</small>
            </div>
            <button type="button" className="kc3-lien" onClick={confirmerRecommencer} disabled={sending}>Recommencer</button>
          </div>

          {/* Le fil n'est pas une zone annoncée : le texte qui arrive par
              morceaux n'est plus lu à chaque fragment ; le dernier message
              complet est annoncé à part (audit F10). */}
          <div className="kc3-chat" role="region" aria-label="Conversation avec l'assistant">
            {turns.map((t, index) => (
              <div key={index} className={`kc3-bub ${t.role === "user" ? "out" : "in"}`}>
                {t.photos && t.photos.length > 0 ? (
                  <span className="kcr-bph">
                    {t.photos.map((photo, photoIndex) => (
                      <button type="button" key={photoIndex} onClick={() => setLightboxPhoto(photo)} aria-label={`Agrandir la photo ${photoIndex + 1}`}>
                        <img src={photo} alt={`Photo ${photoIndex + 1}`} />
                      </button>
                    ))}
                  </span>
                ) : null}
                {t.text || null}
                <small>{t.time}</small>
              </div>
            ))}
            {sending ? (
              <div className="kc3-bub in">
                {streamingText || (
                  <span className="kcr-maj">
                    <span className="kcr-ecrit" aria-hidden="true"><i /><i /><i /></span>
                    <small>Koji met à jour votre projet</small>
                  </span>
                )}
              </div>
            ) : null}
            <div ref={messagesEndRef} />
          </div>
          <p style={LECTEUR_SEUL} aria-live="polite">{annonce}</p>

          {error ? (
            <div className="kcr-erreur">
              <p className="kc-alerte" role="alert">{error}</p>
              {peutReessayer && !sending ? (
                <button type="button" className="kc-sec" onClick={reessayer}>Réessayer</button>
              ) : null}
            </div>
          ) : null}

          {pendingPhotoRequest && photos.length === 0 ? (
            <>
              <div className="kc-info">
                Une photo aiderait : {pendingPhotoRequest.sujet || "l'état actuel"}. Ajoutez-la avec le trombone ci-dessous, ou répondez en texte si vous n'en avez pas.
              </div>
              <button
                type="button"
                className="kc-sec"
                disabled={sending}
                onClick={() => answerText("Je n'ai pas de photo pour l'instant, continuons.")}
              >
                Continuer sans photo
              </button>
            </>
          ) : null}

          {photos.length > 0 ? (
            <div className="kcr-photos">
              {photos.map((photo, index) => (
                <div className="kcr-photo" key={index}>
                  <button type="button" onClick={() => setLightboxPhoto(photo)} aria-label={`Agrandir la photo ${index + 1}`}><img src={photo} alt={`Photo ${index + 1}`} /></button>
                  <button type="button" className="x" onClick={() => removePhoto(index)} aria-label="Retirer la photo">×</button>
                </div>
              ))}
            </div>
          ) : null}

          {pendingChoice ? (
            <ChoiceList
              question={pendingChoice.question}
              questionCachee
              options={pendingChoice.options}
              multiple={pendingChoice.multiple}
              allowUnknown={pendingChoice.allowUnknown}
              allowOther={pendingChoice.allowOther}
              onSubmit={answerText}
              disabled={sending}
            />
          ) : null}

          <form className="kc3-in" onSubmit={handleChatSubmit}>
            <div className="kcr-pj" ref={attachMenuRef}>
              <button type="button" title="Ajouter une photo" aria-label="Ajouter une photo" aria-haspopup="menu" aria-expanded={attachMenuOpen} onClick={() => setAttachMenuOpen((o) => !o)}>
                <PaperclipIcon />
              </button>
              {/* Entrées en boutons : atteignables au clavier (audit F9). */}
              <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" onChange={(e) => { onPhotosChange(e); setAttachMenuOpen(false); }} hidden />
              <input ref={galerieInputRef} type="file" accept="image/*" multiple onChange={(e) => { onPhotosChange(e); setAttachMenuOpen(false); }} hidden />
              {attachMenuOpen ? (
                <div className="kcr-menu" role="menu">
                  <button type="button" role="menuitem" onClick={() => cameraInputRef.current?.click()}><CameraIcon /> Prendre une photo</button>
                  <button type="button" role="menuitem" onClick={() => galerieInputRef.current?.click()}><GalleryIcon /> Depuis la galerie</button>
                </div>
              ) : null}
            </div>
            {/* En lecture seule pendant l'envoi (pas désactivé) : le focus
                reste dans le champ d'un tour à l'autre (audit F10). */}
            <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={pendingChoice ? "Écrivez votre réponse, ou choisissez ci-dessus" : (dicteeDispo ? "Écrivez ou dictez votre réponse…" : "Écrivez votre réponse…")} aria-label="Votre réponse" readOnly={sending} aria-busy={sending} />
            {dicteeDispo ? (
              <button type="button" className={dictee ? "kcr-micro on" : "kcr-micro"} onClick={basculerDictee} disabled={sending} aria-pressed={dictee} aria-label={dictee ? "Arrêter la dictée" : "Dicter ma réponse"} title={dictee ? "Arrêter la dictée" : "Dicter ma réponse"}>
                <MicIcon />
              </button>
            ) : null}
            <button type="submit" disabled={sending || (!draft.trim() && photos.length === 0)} aria-label="Envoyer">
              <SendIcon />
            </button>
          </form>
          <div ref={bottomAnchorRef} />
        </section>
        <PanneauProjet projet={projetEnCours} visiteur={visiteur} onProposition={repondreProposition} occupe={sending || propositionEnCours} />
        </div>
      ) : null}

      {phase === "recap" ? (
        <>
          <section className="kc3-pan kcr-form">
            <div>
              <h3>Voici le récapitulatif de votre projet</h3>
              <p className="kc-s">Modifiez directement ce qui ne convient pas avant de publier.</p>
            </div>
            <Champ id="kcr-intro" label="Description" rows={4} value={expertiseAnswers.intro} onChange={(v) => setAnswerField("intro", v)} />
            <div className="kc-cr"><span>Métier</span><b>{metier}</b></div>
            {/* Chaque information retenue par l'assistant, modifiable ; seuls
                les champs remplis s'affichent (audit D1). Ce que le client
                corrige ici part aux entreprises (A1). */}
            {CHAMPS_PROJET.filter(({ cle }) => cle !== "intro" && champsRecap.includes(cle)).map(({ cle, libelle, lignes }) => (
              <Champ key={cle} id={`kcr-${cle}`} label={libelle} rows={lignes} value={expertiseAnswers[cle]} onChange={(v) => setAnswerField(cle, v)} />
            ))}
            {villeChantier("kcr-ville", false)}
            {champBudget("kcr-budget")}
          </section>

          {Array.isArray(expertiseAnswers.complements) && expertiseAnswers.complements.length > 0 ? (
            <section className="kc3-pan kcr-form">
              <h3>Ajouts de dernière minute</h3>
              {expertiseAnswers.complements.map((c, index) => (
                <div key={index} className="kcr-ligne">
                  <input
                    type="text"
                    value={c.item || ""}
                    onChange={(e) => setComplementField(index, "item", e.target.value)}
                    aria-label={`Ajout ${index + 1}`}
                  />
                  <input
                    type="text"
                    value={c.precision || ""}
                    onChange={(e) => setComplementField(index, "precision", e.target.value)}
                    placeholder="Précision (surface, quantité...)"
                    aria-label={`Précision de l'ajout ${index + 1}`}
                  />
                  <button type="button" className="kc-sec" onClick={() => removeComplement(index)} aria-label={`Retirer l'ajout ${index + 1}`}>×</button>
                </div>
              ))}
            </section>
          ) : null}

          {expertiseAnswers._needsRoomBreakdown ? (
            <section className="kc3-pan kcr-form">
              <h3>Pièces détaillées</h3>
              {(expertiseAnswers.rooms || []).map((room, index) => (
                <div key={room.id || index} className="kcr-piece">
                  <div className="kcr-ligne">
                    <input
                      type="text"
                      value={room.label || ""}
                      onChange={(e) => setRoomField(index, "label", e.target.value)}
                      aria-label={`Nom de la pièce ${index + 1}`}
                    />
                    <button type="button" className="kc-sec" onClick={() => removeRoom(index)} aria-label={`Retirer la pièce ${index + 1}`}>×</button>
                  </div>
                  <small className="kc-s">
                    {Array.isArray(room.metiers) && room.metiers.length > 0 ? room.metiers.join(", ") : "Métier non détecté"}
                  </small>
                  <textarea
                    rows={2}
                    value={room.summary || ""}
                    onChange={(e) => setRoomField(index, "summary", e.target.value)}
                    placeholder="Résumé des travaux pour cette pièce"
                    aria-label={`Travaux pour la pièce ${index + 1}`}
                  />
                </div>
              ))}
            </section>
          ) : null}

          <div className="kc-cr"><span>Photos</span><b>{photos.length > 0 ? `${photos.length} photo${photos.length > 1 ? "s" : ""} ajoutée${photos.length > 1 ? "s" : ""}` : "Aucune"}</b></div>
          {photos.length > 0 ? (
            <div className="kcr-photos">
              {photos.map((photo, index) => (
                <div className="kcr-photo" key={index}>
                  <button type="button" onClick={() => setLightboxPhoto(photo)} aria-label={`Agrandir la photo ${index + 1}`}><img src={photo} alt={`Photo ${index + 1}`} /></button>
                  <button type="button" className="x" onClick={() => removePhoto(index)} aria-label="Retirer la photo">×</button>
                </div>
              ))}
            </div>
          ) : null}

          {error ? <p className="kc-alerte" role="alert">{error}</p> : null}
          <button type="button" className="kc-btn" onClick={confirmRecap}>C'est correct</button>
        </>
      ) : null}

      {phase === "form" && mode === "manuel" ? (
        <section className="kc3-pan kcr-form">
          <label className="kcr-drop">
            <input type="file" accept="image/*" multiple onChange={onPhotosChange} />
            <UploadIcon />
            <b>Ajouter des photos</b>
            <small>Cliquez ou glissez vos fichiers ici · 8 max</small>
          </label>
          {photos.length > 0 ? (
            <div className="kcr-photos">
              {photos.map((photo, index) => (
                <div className="kcr-photo" key={index}>
                  <button type="button" onClick={() => setLightboxPhoto(photo)} aria-label={`Agrandir la photo ${index + 1}`}><img src={photo} alt={`Photo ${index + 1}`} /></button>
                  <button type="button" className="x" onClick={() => removePhoto(index)} aria-label="Retirer la photo">×</button>
                </div>
              ))}
            </div>
          ) : null}

          <div className="kc-fld">
            <label htmlFor="kcr-description">Description des travaux</label>
            <textarea
              id="kcr-description"
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex : Je veux refaire la plomberie de ma salle de bain, remplacer la baignoire par une douche…"
            />
          </div>

          {villeChantier("kcr-ville-libre", false)}

          <div className="kc-fld">
            <label htmlFor="kcr-surface">Surface approximative (facultatif)</label>
            <input id="kcr-surface" type="text" value={surface} onChange={(e) => setSurface(e.target.value)} placeholder="Ex : environ 5 m²" />
          </div>

          {champBudget("kcr-budget-libre")}

          {error ? <p className="kc-alerte" role="alert">{error}</p> : null}

          <button type="button" className="kc-btn" onClick={() => launchExpertise()}>Continuer</button>
        </section>
      ) : null}

      {phase === "loading" ? (
        <div className="kc3-pan kcr-charge" role="status">
          <span className="kcr-roue" aria-hidden="true" />
          <h3>Koji prépare votre demande…</h3>
          <p className="kc-p">Votre projet est mis en forme pour les entreprises, ça ne prend que quelques instants.</p>
        </div>
      ) : null}

      {phase === "result" && expertise ? (
        <div className={`${CHARTE_CLIENT} kc-pret`}>
          {/* Maquette CLI-01, « Votre projet est prêt ». La maquette y place un
              « prix recommandé Koji » : non repris (décision du 10 novembre,
              aucun prix calculé par Koji côté particulier). */}
          <div>
            <h2 className="kc-ph">Votre projet est prêt</h2>
            <p className="kc-s">{[expertise.metier, ...(expertise.breakdown || []).map((lot) => lot.room)].filter(Boolean).slice(0, 4).join(" · ")}</p>
          </div>

          {(expertise.breakdown || []).length > 0 ? (
            <div className="kc-cr"><span>Travaux prévus</span><b>{expertise.breakdown.map((lot) => lot.room).join(", ")}</b></div>
          ) : null}
          <div className="kc-info">Chaque entreprise intéressée vous propose son prix, établi avec ses propres tarifs.</div>

          {expertise.conseils && expertise.conseils.length > 0 ? (
            <>
              <p className="kc-s">Conseils pour réduire le coût</p>
              {expertise.conseils.map((c) => (
                <label key={c.id} className="kc-ck">
                  <input type="checkbox" checked={selectedConseils.has(c.id)} onChange={() => toggleConseil(c.id)} />
                  <span>{selectedConseils.has(c.id) ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l5 5L20 6" /></svg> : null}</span>
                  {c.label}
                </label>
              ))}
            </>
          ) : null}

          {villeChantier("kc-ville", false)}
          {budget.trim() ? <div className="kc-cr"><span>Budget indiqué</span><b>{budget.trim()}</b></div> : null}

          <p className="kc-p">Votre numéro n'est donné qu'à l'entreprise avec qui vous prenez rendez-vous.</p>

          <label className="kc-ck">
            <input type="checkbox" checked={accepte} onChange={(e) => { setAccepte(e.target.checked); setError(""); }} />
            <span>{accepte ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l5 5L20 6" /></svg> : null}</span>
            <span className="kc-ck-t">J'accepte les <Link href="/legal/conditions-particuliers" target="_blank">conditions</Link> et j'ai lu la <Link href="/legal/confidentialite" target="_blank">politique de confidentialité</Link></span>
          </label>

          {error ? <p className="kc-alerte" role="alert">{error}</p> : null}

          <button type="button" className="kc-btn" onClick={publish} disabled={publishing || !accepte}>
            {publishing ? "Publication…" : "Publier mon projet"}
          </button>
          <div className="kc-suite">
            <button type="button" className="kc-lien" onClick={modifierDemande}>Modifier ma demande</button>
            <button type="button" className="kc-lien" onClick={() => launchExpertise()}>Relancer l'analyse</button>
          </div>
        </div>
      ) : null}

      {phase === "publie" ? (
        <section className="kc3-pan kcr-hero" role="status">
          <h2>Votre demande est publiée</h2>
          <p className="kc-p">
            Les entreprises de votre secteur la reçoivent maintenant. Vous êtes prévenu dans Koji dès la première proposition.
          </p>
          <Link href="/client" className="kc-btn">Voir mes projets</Link>
        </section>
      ) : null}

      {lightboxPhoto ? (
        <div className="kcx-zoom" role="dialog" aria-modal="true" aria-label="Photo agrandie" onClick={() => setLightboxPhoto(null)}>
          <img src={lightboxPhoto} alt="Photo agrandie" onClick={(e) => e.stopPropagation()} />
          <button type="button" onClick={() => setLightboxPhoto(null)}>Fermer</button>
        </div>
      ) : null}

      {inscription ? (
        <div className={CHARTE_CLIENT}>
          <InscriptionPublication
            action={inscription.action}
            onAnnuler={() => setInscription(null)}
            onConnecte={() => { const suite = inscription.suite; setInscription(null); suite?.(); }}
          />
        </div>
      ) : null}
    </>
  );
}
