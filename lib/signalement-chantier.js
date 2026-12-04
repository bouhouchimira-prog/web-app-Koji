import { prochainNumero } from "./reserves.js";

// « Signaler quelque chose » sur un chantier (maquettes CLI-02 et PRO-02.3,
// audit du 1er déc. 2026, n° 17). Pendant les travaux comme après la
// réception, le signalement du client arrive chez l'entreprise comme une
// réserve « proposée par la cliente » (photo facultative) : l'entreprise
// l'attribue (elle devient une réserve à faire) ou en parle avec le client.
// Avant la réception, il part aussi comme une alerte du chantier (cloche
// et tableau de bord de l'entreprise), comme avant.
// Règles pures : la route écrit la base et la photo. Sans module Node :
// la page du chantier lit aussi TYPES_SIGNALEMENT.

export const TYPES_SIGNALEMENT = [
  { value: "autre", label: "Autre chose à signaler" },
  { value: "degat", label: "Dégât matériel" },
  { value: "fuite", label: "Fuite ou dégât des eaux" },
  { value: "incendie", label: "Incendie ou fumée" },
  { value: "urgence", label: "Urgence" }
];

const TYPES = new Set(TYPES_SIGNALEMENT.map((t) => t.value));
const LIBELLES_ALERTE = { degat: "Dégât", fuite: "Fuite", urgence: "Urgence", incendie: "Incendie", autre: "Alerte" };

export const typeSignalement = (v, defaut = "autre") => (TYPES.has(v) ? v : defaut);

// Alerte du chantier pour l'entreprise : l'alerte, sa notification (cloche
// de Koji Pro) et la ligne d'historique. Même forme que /api/urgent-alerts.
export function alerteChantier({ companyUserId, source = "client", senderName = "Client", type = "autre", message = "", projectId = "", projectTitle = "Chantier", quoteId = "", taskIds = [], taskLabels = [], reserveId = "", maintenant = new Date().toISOString(), suffixe = Math.random().toString(16).slice(2, 6) } = {}) {
  const t = typeSignalement(type, "urgence");
  const horodatage = Date.parse(maintenant) || Date.now();
  const alert = {
    id: `ua-${horodatage}-${suffixe}`,
    userId: companyUserId,
    source,
    senderName,
    type: t,
    message,
    projectId,
    projectTitle,
    quoteId,
    taskIds,
    taskLabels,
    ...(reserveId ? { reserveId } : {}),
    status: "active",
    createdAt: maintenant
  };
  const notification = {
    id: `notif-ua-${horodatage}`,
    userId: companyUserId,
    type: "urgent.alert",
    title: `🚨 ${LIBELLES_ALERTE[t]} — ${projectTitle}`,
    message: `${senderName} (${source === "client" ? "client" : "ouvrier"}) : ${String(message).slice(0, 120)}`,
    alertId: alert.id,
    projectId,
    actionUrl: projectId ? `/chantiers?project=${projectId}` : "/chantiers",
    actionLabel: "Voir le chantier",
    read: false,
    createdAt: maintenant
  };
  const historique = {
    userId: companyUserId,
    type: "urgent.alert",
    label: `Alerte urgente: ${LIBELLES_ALERTE[t]} — ${projectTitle}`,
    entityId: alert.id,
    entityType: "urgent-alert",
    meta: { source, senderName, projectId, quoteId, taskIds }
  };
  return { alert, notification, historique };
}

// Réserve proposée par le client (statut « proposee », source « client »).
// [pendantTravaux] : signalée avant la réception (PRO-02.3, « devient une
// réserve si besoin »). [ouvrages] : libellés des ouvrages concernés, qui
// donnent le lieu quand le client n'en a pas écrit.
export function reserveDuClient({ chantier = {}, reservesDuChantier = [], titre = "", lieu = "", type = "autre", ouvrages = [], auteur = "", pendantTravaux = false, maintenant = new Date().toISOString(), id = globalThis.crypto.randomUUID() } = {}) {
  const t = typeSignalement(type);
  return {
    id,
    userId: chantier.user_id,
    projectId: chantier.id,
    numero: `R${prochainNumero(reservesDuChantier)}`,
    titre: String(titre || "").trim().slice(0, 200),
    lieu: (String(lieu || "").trim() || ouvrages.filter(Boolean).join(", ")).slice(0, 120),
    attribueeA: "",
    attribueeNom: "",
    pourLe: "",
    statut: "proposee",
    source: "client",
    signaleePar: auteur,
    ...(t !== "autre" ? { type: t } : {}),
    ...(pendantTravaux ? { pendantTravaux: true } : {}),
    photoId: "",
    photoLeveeId: "",
    note: "",
    creeLe: maintenant
  };
}

// Ce que la route peut accepter. { erreur } ou { garantieFinie: false }.
// Avant la réception : toujours (pendant les travaux). Après : pendant la
// garantie de parfait achèvement (un an).
export function signalementPossible({ receptionLe = "", finGarantie = "", aujourdhui = new Date().toISOString().slice(0, 10) } = {}) {
  if (!receptionLe) return { pendantTravaux: true };
  if (finGarantie && aujourdhui > finGarantie) return { erreur: "La garantie de parfait achèvement est terminée : contactez directement l'entreprise." };
  return { pendantTravaux: false };
}

function jourCourtParis(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short" }).format(d);
}

// État d'un signalement vu par le client (audit outils n° 25) : il suit sa
// réserve sans voir l'organisation interne de l'entreprise (attribution,
// intervenant, date prévue).
export function etatSignalementClient(r = {}) {
  switch (r.statut) {
    case "levee":
      return { etat: "levee", libelle: r.leveeLe ? `Levé le ${jourCourtParis(r.leveeLe)}` : "Levé" };
    case "faite":
      return { etat: "faite", libelle: "Corrigé · vérification par l'entreprise" };
    case "a_faire":
      return { etat: "a_faire", libelle: "Pris en compte · à corriger" };
    default:
      return { etat: "proposee", libelle: "Reçu par l'entreprise" };
  }
}

// « Vos signalements » : les réserves proposées par le client sur ce
// chantier, de la plus récente à la plus ancienne. Rien de l'entreprise
// (ses propres réserves, notes internes) n'en sort.
export function signalementsDuClient(reserves = [], projectId = "") {
  return (reserves || [])
    .filter((r) => r && r.source === "client" && projectId && r.projectId === projectId)
    .sort((a, b) => String(b.creeLe || "").localeCompare(String(a.creeLe || "")))
    .map((r) => {
      const { etat, libelle } = etatSignalementClient(r);
      const le = jourCourtParis(r.creeLe);
      return {
        id: r.id,
        numero: r.numero || "",
        titre: r.titre || "Signalement",
        detail: [le ? `signalé le ${le}` : "", r.lieu || ""].filter(Boolean).join(" · "),
        etat,
        libelle
      };
    });
}
