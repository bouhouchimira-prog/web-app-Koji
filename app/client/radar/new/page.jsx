"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ClientTopbar, CHARTE_CLIENT } from "../../../../components/ClientTopbar";
import { RadarAddressAutocomplete } from "../../../../components/RadarAddressAutocomplete";
import { normesFor } from "../../../../lib/renovation-question-bank";
import ChoiceList from "../../../../components/ChoiceList";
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
// offres pour la publication — jamais de budget demande au client, jamais de
// devis interne montre, jamais d'estimation avant que le client ne la demande.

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
function Champ({ id, label, value, onChange, rows }) {
  return (
    <div className="kc-fld">
      <label htmlFor={id}>{label}</label>
      {rows
        ? <textarea id={id} rows={rows} value={value || ""} onChange={(e) => onChange(e.target.value)} />
        : <input id={id} type="text" value={value || ""} onChange={(e) => onChange(e.target.value)} />}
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

function readAsDataUrl(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.readAsDataURL(file);
  });
}

// Ordre des phases de l'onglet "Offre IA", pour l'indicateur de
// progression (points) — la maquette d'Amira numerote chaque etape.
const IA_PHASES = ["hero", "chat", "recap", "result"];

function getStoredUser() {
  if (typeof window === "undefined") return null;
  try { return JSON.parse(localStorage.getItem("koji-user") || "null"); } catch { return null; }
}

export default function NewRadarOffrePage() {
  const router = useRouter();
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
  const [address, setAddress] = useState({ address: "", city: "", postalCode: "", lat: null, lon: null });
  const [addressDraft, setAddressDraft] = useState("");
  const [expertise, setExpertise] = useState(null);
  const [selectedConseils, setSelectedConseils] = useState(new Set());
  const [error, setError] = useState("");
  const [publishing, setPublishing] = useState(false);
  // Accord donné à la publication (maquette CLI-01) : jamais pré-coché.
  const [accepte, setAccepte] = useState(false);
  // Detail de la fourchette par lot (1er oct, demande d'Amira : "le prix
  // soit cliquable et detaille, le total de chaque metier").
  const [showBreakdown, setShowBreakdown] = useState(false);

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
  const draftIdRef = useRef("");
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
    Promise.all(files.map(readAsDataUrl)).then((dataUrls) => setPhotos((p) => [...p, ...dataUrls]));
    event.target.value = "";
  }
  function removePhoto(index) {
    setPhotos((p) => p.filter((_, i) => i !== index));
  }

  // Enregistrement de la conversation (2 oct, demande d'Amira) — tache de
  // fond, jamais bloquant, erreurs ignorees : n'interfere jamais avec la
  // conversation garde-fou elle-meme si l'enregistrement echoue.
  function logConversation(allTurns, metier) {
    fetch("/api/radar-assistant/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversationId,
        turns: allTurns.map(({ role, text }) => ({ role, text })),
        metier: metier || expertiseAnswers.metier || ""
      })
    }).catch(() => {});
  }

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
    setExpertiseAnswers({});
    setPendingChoice(null);
    setPendingPhotoRequest(null);
    setPhase("chat");
    setTurns([]);
    sendToEngine([{ role: "user", text: "Bonjour" }], []);
  }

  // Reprend un brouillon en cours : même ouverture que openChat, mais sur le
  // brouillon existant. Le serveur vérifie qu'il appartient bien au compte ;
  // s'il est déjà complet, il renvoie vers le récapitulatif.
  function reprendreBrouillon(id) {
    setMode("ia");
    setError("");
    setPhotos([]);
    setConversationId(`radarconv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    draftIdRef.current = id;
    setExpertiseAnswers({});
    setPendingChoice(null);
    setPendingPhotoRequest(null);
    setPhase("chat");
    setTurns([]);
    sendToEngine([{ role: "user", text: "Bonjour, je reprends ma demande là où je l'avais laissée." }], []);
  }

  // Charge un brouillon termine (radar_offer_drafts) et saute directement au
  // recap — reutilise a la fois par le pont ?draftId= (lien direct) et par
  // la fin normale de la conversation (sendToEngine, evenement "done" avec
  // finished=true une fois terminer_collecte appelee cote serveur).
  async function loadDraftIntoRecap(id) {
    const response = await fetch(`/api/radar-chat/draft/${encodeURIComponent(id)}`);
    const body = await response.json();
    const data = body.draft?.data || {};
    setMetier(data.metier || "Tout corps d'état");
    setMode("ia");
    setExpertiseAnswers({ ...data, _needsRoomBreakdown: Array.isArray(data.rooms) && data.rooms.length > 0, _freeformSummary: true });
    if (Array.isArray(data.photos)) setPhotos(data.photos);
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
    const user = getStoredUser();
    const prenom = (user?.name || "").trim().split(/\s+/)[0] || "";

    try {
      const response = await fetch("/api/radar-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turns: nextTurns.map(({ role, text }) => ({ role, text })),
          conversationId,
          draftId: draftIdRef.current || undefined,
          photos: photosForThisTurn,
          prenom
        })
      });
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

          if (eventType === "delta") {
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
          } else if (eventType === "photo-request") {
            const ack = liveText.trim();
            if (ack && !looksRedundantWithPrompt(ack, data.sujet || "")) {
              setTurns((current) => [...current, { role: "assistant", text: ack, time: nowTime() }]);
            }
            liveText = "";
            uiHandled = true;
            setStreamingText("");
            setPendingPhotoRequest(data);
          } else if (eventType === "done") {
            draftIdRef.current = data.draftId;
            const finalMessage = uiHandled ? "" : (data.message || liveText || "").trim();
            // setTurns part d'un update FONCTIONNEL (current), jamais de
            // nextTurns ici — nextTurns contient le "Bonjour" synthetique du
            // demarrage automatique (jamais pousse dans l'etat visible par
            // openChat), le reintroduire via nextTurns l'aurait fait
            // apparaitre comme une vraie bulle (bug remonte par Amira,
            // visible uniquement sur le tout premier message).
            if (finalMessage) setTurns((current) => [...current, { role: "assistant", text: finalMessage, time: nowTime() }]);
            setStreamingText("");
            logConversation([...nextTurns, ...(finalMessage ? [{ role: "assistant", text: finalMessage }] : [])], expertiseAnswers.metier);
            if (data.finished) {
              loadDraftIntoRecap(data.draftId).catch(() => setError("Impossible de charger le récapitulatif. Réessayez."));
            }
          } else if (eventType === "error") {
            setError(data.message || "L'assistant n'a pas pu répondre.");
          }
        }
      }
    } catch (err) {
      setError(err.message || "L'assistant n'a pas pu répondre. Réessayez.");
    } finally {
      setSending(false);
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

  function handleChatSubmit(event) {
    event.preventDefault();
    answerText(draft);
  }

  function selectAddress(feature) {
    const [lon, lat] = feature.geometry.coordinates;
    const label = feature.properties.label;
    setAddress({
      address: label,
      city: feature.properties.city || "",
      postalCode: feature.properties.postcode || "",
      lat, lon
    });
    setAddressDraft("");
  }

  function submitManualAddress(text) {
    setAddress({ address: text, city: "", postalCode: "", lat: null, lon: null });
    setAddressDraft("");
  }

  // Geocode une adresse en texte libre (BAN, meme API que
  // RadarAddressAutocomplete) — le nouveau moteur de chat n'ayant plus de
  // garde-fou cote serveur dedie a l'adresse, c'est ici qu'on retrouve
  // ville/code postal/latitude-longitude, necessaires au matching
  // geographique des entreprises (/api/chantier-offres). Meme repli que la
  // saisie manuelle si rien ne correspond : l'adresse texte seule suffit a
  // continuer, juste sans coordonnees precises.
  async function geocodeAddressText(text) {
    const query = text.trim();
    const fallback = { address: text, city: "", postalCode: "", lat: null, lon: null };
    if (!query) return fallback;
    try {
      const response = await fetch(`https://api-adresse.data.gouv.fr/search/?q=${encodeURIComponent(query)}&limit=1`);
      const data = await response.json();
      const feature = data.features?.[0];
      if (!feature) return fallback;
      const [lon, lat] = feature.geometry.coordinates;
      return {
        address: feature.properties.label,
        city: feature.properties.city || "",
        postalCode: feature.properties.postcode || "",
        lat, lon
      };
    } catch {
      return fallback;
    }
  }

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

  // Valide le recapitulatif : geocode l'adresse texte (ville/code postal/
  // lat/lon necessaires au matching geographique des entreprises, voir
  // geocodeAddressText) puis lance l'expertise — passe l'objet directement a
  // launchExpertise plutot que de compter sur expertiseAnswers (setState
  // est asynchrone, la valeur en state ne serait pas encore a jour).
  async function confirmRecap() {
    const normes = normesFor(metier);
    const enriched = { ...expertiseAnswers, metier, normes };
    setExpertiseAnswers(enriched);
    const geocoded = await geocodeAddressText(enriched.adresse || "");
    setAddress(geocoded);
    launchExpertise(enriched);
  }

  async function launchExpertise(overrideAnswers) {
    const answers = mode === "ia"
      ? (overrideAnswers || expertiseAnswers)
      : { intro: description.trim(), adresse: address.address, cotes: surface.trim() };
    if (mode === "manuel") {
      if (!description.trim()) { setError("Décrivez les travaux à réaliser."); return; }
      if (!address.address.trim()) { setError("L'adresse du chantier est obligatoire."); return; }
    }
    setPhase("loading");
    setError("");
    try {
      const response = await fetch("/api/expertise-koji", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers, photos })
      });
      const data = await response.json();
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
    if (!address.address.trim()) { setError("L'adresse du chantier est obligatoire."); return; }
    if (!accepte) { setError("Cochez la case d'accord pour publier votre projet."); return; }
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
          address: address.address,
          city: address.city,
          postalCode: address.postalCode,
          lat: address.lat,
          lon: address.lon,
          conversationId,
          consentement: true
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Erreur lors de la publication.");
      router.push("/client");
    } catch (err) {
      setError(err.message);
    } finally {
      setPublishing(false);
    }
  }

  function restart() {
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

  const cadre = (contenu) => (
    <div className={`${CHARTE_CLIENT} kc`}>
      <ClientTopbar titre="Publier un chantier" sousTitre="avec l'assistant Koji ou vous-même" backHref="/client" />
      <main className="kc-m">
        <div className="kc2-in kcr">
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
          <span className="kc-s">{phase === "chat" ? "Étape 1 sur 2 · vos réponses" : "Étape 2 sur 2 · récapitulatif"}</span>
          <div className="kc2-prog" aria-hidden="true"><i style={{ width: phase === "chat" ? "50%" : "100%" }} /></div>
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
        <section className="kc3-pan" aria-label="Assistant Koji">
          <div className="kc3-mh kcr-mh">
            <div>
              <b>Assistant Koji</b>
              <small>Répondez à ses questions pour préparer votre demande</small>
            </div>
            <button type="button" className="kc3-lien" onClick={restart} disabled={sending}>Recommencer</button>
          </div>

          <div className="kc3-chat" role="log" aria-live="polite">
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
                {streamingText || <span className="kcr-ecrit" aria-label="L'assistant écrit"><i /><i /><i /></span>}
              </div>
            ) : null}
            <div ref={messagesEndRef} />
          </div>

          {error ? <p className="kc-alerte" role="alert">{error}</p> : null}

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
              options={pendingChoice.options}
              multiple={pendingChoice.multiple}
              allowUnknown={pendingChoice.allowUnknown}
              allowOther={pendingChoice.allowOther}
              onSubmit={answerText}
              onRestart={restart}
              disabled={sending}
            />
          ) : null}

          <form className="kc3-in" onSubmit={handleChatSubmit}>
            <div className="kcr-pj" ref={attachMenuRef}>
              <button type="button" title="Ajouter une photo" aria-label="Ajouter une photo" aria-haspopup="menu" aria-expanded={attachMenuOpen} onClick={() => setAttachMenuOpen((o) => !o)}>
                <PaperclipIcon />
              </button>
              {attachMenuOpen ? (
                <div className="kcr-menu" role="menu">
                  <label role="menuitem">
                    <input type="file" accept="image/*" capture="environment" onChange={(e) => { onPhotosChange(e); setAttachMenuOpen(false); }} hidden />
                    <CameraIcon /> Prendre une photo
                  </label>
                  <label role="menuitem">
                    <input type="file" accept="image/*" multiple onChange={(e) => { onPhotosChange(e); setAttachMenuOpen(false); }} hidden />
                    <GalleryIcon /> Depuis la galerie
                  </label>
                </div>
              ) : null}
            </div>
            <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Écrivez votre réponse…" aria-label="Votre réponse" disabled={sending} />
            <button type="submit" disabled={sending || (!draft.trim() && photos.length === 0)} aria-label="Envoyer">
              <SendIcon />
            </button>
          </form>
          <div ref={bottomAnchorRef} />
        </section>
      ) : null}

      {phase === "recap" ? (
        <>
          <section className="kc3-pan kcr-form">
            <div>
              <h3>Voici le récapitulatif de votre projet</h3>
              <p className="kc-s">Modifiez directement ce qui ne convient pas avant de publier.</p>
            </div>
            <Champ id="kcr-intro" label="Description" rows={3} value={expertiseAnswers.intro} onChange={(v) => setAnswerField("intro", v)} />
            <div className="kc-cr"><span>Métier</span><b>{metier}</b></div>
            {expertiseAnswers.cadragePrecisions ? (
              <div className="kcr-cr-l">
                <span>Précisions sur les travaux</span>
                <ul>
                  {expertiseAnswers.cadragePrecisions.split(" ; ").map((reponse, index) => <li key={index}>{reponse}</li>)}
                </ul>
              </div>
            ) : null}
            <Champ id="kcr-adresse" label="Adresse" value={expertiseAnswers.adresse} onChange={(v) => setAnswerField("adresse", v)} />
            <Champ id="kcr-cotes" label="Surface" value={expertiseAnswers.cotes} onChange={(v) => setAnswerField("cotes", v)} />
            <Champ id="kcr-disposition" label="Disposition" value={expertiseAnswers.disposition} onChange={(v) => setAnswerField("disposition", v)} />
            <Champ id="kcr-etage" label="Étage" value={expertiseAnswers.etage} onChange={(v) => setAnswerField("etage", v)} />
            <Champ id="kcr-ascenseur" label="Ascenseur" value={expertiseAnswers.ascenseur} onChange={(v) => setAnswerField("ascenseur", v)} />
            <Champ id="kcr-acces" label="Accès" value={expertiseAnswers.acces} onChange={(v) => setAnswerField("acces", v)} />
            <Champ id="kcr-stationnement" label="Stationnement" value={expertiseAnswers.stationnement} onChange={(v) => setAnswerField("stationnement", v)} />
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
          ) : expertiseAnswers._freeformSummary ? (
            // L'IA decrit ces champs en texte libre au fil de la
            // conversation — champs texte simples, modifiables, plutot que
            // des cases a cocher.
            <section className="kc3-pan kcr-form">
              <Champ id="kcr-etat" label="État actuel" rows={2} value={expertiseAnswers.etatGeneral} onChange={(v) => setAnswerField("etatGeneral", v)} />
              <Champ id="kcr-equipements" label="Équipements souhaités" rows={2} value={expertiseAnswers.equipements} onChange={(v) => setAnswerField("equipements", v)} />
              <Champ id="kcr-style" label="Style / gamme" value={expertiseAnswers.style} onChange={(v) => setAnswerField("style", v)} />
              <Champ id="kcr-travaux" label="Travaux" rows={3} value={expertiseAnswers.travauxDetail} onChange={(v) => setAnswerField("travauxDetail", v)} />
              <Champ id="kcr-mesures" label="Mesures et quantités" rows={2} value={expertiseAnswers.travauxPrecisions} onChange={(v) => setAnswerField("travauxPrecisions", v)} />
            </section>
          ) : null}

          <div className="kc-cr"><span>Photos</span><b>{photos.length > 0 ? `${photos.length} photo${photos.length > 1 ? "s" : ""} ajoutée${photos.length > 1 ? "s" : ""}` : "Aucune"}</b></div>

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

          <div className="kc-fld">
            <label htmlFor={address.address ? "kcr-adresse-libre" : undefined}>Adresse du chantier</label>
            {!address.address ? (
              <RadarAddressAutocomplete value={addressDraft} onChange={setAddressDraft} onSelect={selectAddress} onManualSubmit={submitManualAddress} />
            ) : (
              <input id="kcr-adresse-libre" type="text" value={address.address} onChange={(e) => setAddress((c) => ({ ...c, address: e.target.value }))} />
            )}
          </div>

          <div className="kc-fld">
            <label htmlFor="kcr-surface">Surface approximative (facultatif)</label>
            <input id="kcr-surface" type="text" value={surface} onChange={(e) => setSurface(e.target.value)} placeholder="Ex : environ 5 m²" />
          </div>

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
          {expertise.delaiEstimeJours ? (
            <div className="kc-cr"><span>Délai estimé</span><b>{expertise.delaiEstimeJours} jour{expertise.delaiEstimeJours > 1 ? "s" : ""}</b></div>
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

          {!address.address ? (
            <div className="kc-fld">
              <label>Adresse du chantier</label>
              <RadarAddressAutocomplete value={addressDraft} onChange={setAddressDraft} onSelect={selectAddress} onManualSubmit={submitManualAddress} />
            </div>
          ) : (
            <div className="kc-fld">
              <label htmlFor="kc-adresse">Adresse du chantier</label>
              <input id="kc-adresse" type="text" value={address.address} onChange={(e) => setAddress((c) => ({ ...c, address: e.target.value }))} />
            </div>
          )}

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
            <button type="button" className="kc-lien" onClick={restart}>Modifier ma demande</button>
            <button type="button" className="kc-lien" onClick={() => launchExpertise()}>Relancer l'analyse</button>
          </div>
        </div>
      ) : null}

      {lightboxPhoto ? (
        <div className="kcx-zoom" role="dialog" aria-modal="true" aria-label="Photo agrandie" onClick={() => setLightboxPhoto(null)}>
          <img src={lightboxPhoto} alt="Photo agrandie" onClick={(e) => e.stopPropagation()} />
          <button type="button" onClick={() => setLightboxPhoto(null)}>Fermer</button>
        </div>
      ) : null}
    </>
  );
}
