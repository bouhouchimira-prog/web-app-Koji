import { createHash } from "node:crypto";

// Version envoyée figée (maquette PRO-03.6, audit du 1er déc. 2026,
// 5-signature n° 15, 16, 29 et 53 ; lot B).
//
// À chaque envoi, Koji fige ce que le client va lire et signer : lignes,
// pièces, totaux, TVA, conditions (metadata : validité, adresse, début,
// entreprise, récapitulatif et lots des devis de l'app) et les champs de
// contenu de web_extras. L'instantané et son empreinte SHA-256 sont rangés
// dans web_extras.versionEnvoyee. Ensuite :
// - le client (lien de signature, Koji Client, PDF) lit l'instantané, jamais
//   la ligne courante : « Modifier » et l'enregistrement automatique
//   préparent la version suivante sans toucher à celle qu'il signe ;
// - la signature porte l'empreinte de la version lue (refus 409 si une
//   nouvelle version est partie entre-temps) ;
// - à la signature, si la ligne a bougé depuis l'envoi, elle reprend le
//   contenu signé (le brouillon écarté est gardé à part) et l'empreinte est
//   recopiée dans web_extras.versionSignee.
// Règles pures, sauf `figerVersion` (lecture des lignes de l'app).

// Champs de web_extras qui décrivent le devis lui-même (pas son état).
export const EXTRAS_CONTENU = [
  "versionNumber", "clientReference", "clientType", "clientFirstName", "clientLastName", "clientCompanyName",
  "chantierAddressDetails", "notes", "surcharges", "situationFactors", "vatRate", "project", "projectReference",
  "workDescription", "tva", "autoliquidation", "paymentMilestones"
];

// Champs de metadata qui changent sans changer le devis : coordonnées du
// client mises à jour à la signature, anciennes traces de signature de l'app.
const METADATA_HORS_CONTENU = ["signature_url", "signatureDate", "signatureLieu"];

function trie(valeur) {
  if (Array.isArray(valeur)) return valeur.map(trie);
  if (valeur && typeof valeur === "object") {
    return Object.keys(valeur).sort().reduce((o, k) => {
      if (valeur[k] !== undefined) o[k] = trie(valeur[k]);
      return o;
    }, {});
  }
  return valeur;
}

/** JSON aux clés triées : la même donnée donne toujours le même texte. */
export const jsonCanonique = (valeur) => JSON.stringify(trie(valeur ?? null));

export const sha256 = (donnee) => createHash("sha256").update(typeof donnee === "string" ? donnee : Buffer.from(donnee)).digest("hex");

const nombre = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * Contenu d'un devis tel que le client le lit. `items` : les lignes déjà
 * résolues (devis de l'app : lues dans quote_rooms / quote_tasks), sinon
 * celles de la ligne.
 */
export function contenuDevis(row = {}, { items } = {}) {
  const extras = row.web_extras || {};
  const metadata = { ...(row.metadata || {}) };
  for (const cle of METADATA_HORS_CONTENU) delete metadata[cle];
  if (metadata.client && typeof metadata.client === "object") {
    // eslint-disable-next-line no-unused-vars
    const { email: _e, phone: _p, ...client } = metadata.client;
    metadata.client = client;
  }
  const lignes = Array.isArray(items) && items.length ? items : Array.isArray(row.items) ? row.items : [];
  const contenuExtras = {};
  for (const cle of EXTRAS_CONTENU) if (extras[cle] !== undefined) contenuExtras[cle] = extras[cle];
  return {
    rooms: Array.isArray(row.rooms) ? row.rooms : [],
    items: lignes,
    lignesApp: !(Array.isArray(row.items) && row.items.length) && lignes.length > 0,
    total_ht: nombre(row.total_ht),
    total_ttc: nombre(row.total_ttc),
    tva_rate: nombre(row.tva_rate),
    metadata,
    extras: contenuExtras
  };
}

export const empreinteContenu = (contenu) => sha256(jsonCanonique(contenu));

/** Instantané d'une version envoyée : { numero, envoyeeLe, empreinte, contenu }. */
export function instantaneVersion(row = {}, { items, numero, now = new Date().toISOString() } = {}) {
  const contenu = contenuDevis(row, { items });
  return {
    numero: String(numero || row.web_extras?.versionNumber || "001"),
    envoyeeLe: now,
    empreinte: empreinteContenu(contenu),
    contenu
  };
}

/** L'instantané lit les lignes de l'app s'il le faut (client Supabase fourni). */
export async function figerVersion(supabase, row = {}, options = {}) {
  let items = Array.isArray(row.items) && row.items.length ? row.items : [];
  if (!items.length && row.id && supabase) {
    const { avecLignesApp } = await import("./devis-app-lignes.js");
    const complet = await avecLignesApp(supabase, { id: row.id, items: [] });
    items = complet.items || [];
  }
  return instantaneVersion(row, { ...options, items });
}

export const versionEnvoyee = (row = {}) => {
  const v = row?.web_extras?.versionEnvoyee;
  return v && typeof v === "object" && v.contenu && v.empreinte ? v : null;
};

/**
 * La ligne telle que le client doit la voir : contenu de la dernière version
 * envoyée par-dessus l'état courant (statut, signature, accès, dates). Sans
 * instantané (devis envoyé avant le lot B), la ligne telle quelle.
 */
export function ligneVueParLeClient(row = {}) {
  const v = versionEnvoyee(row);
  if (!v) return row;
  const c = v.contenu;
  const metadataCourante = row.metadata || {};
  return {
    ...row,
    rooms: c.rooms,
    items: c.items,
    total_ht: c.total_ht,
    total_ttc: c.total_ttc,
    tva_rate: c.tva_rate,
    metadata: {
      ...c.metadata,
      // Coordonnées du client : celles d'aujourd'hui (l'exemplaire part là).
      client: { ...(c.metadata?.client || {}), ...(metadataCourante.client?.email ? { email: metadataCourante.client.email } : {}), ...(metadataCourante.client?.phone ? { phone: metadataCourante.client.phone } : {}) }
    },
    web_extras: { ...(row.web_extras || {}), ...c.extras }
  };
}

/** La ligne a-t-elle été modifiée depuis l'envoi ? (lignes résolues fournies) */
export function modifieeDepuisEnvoi(row = {}, { items } = {}) {
  const v = versionEnvoyee(row);
  if (!v) return false;
  return empreinteContenu(contenuDevis(row, { items })) !== v.empreinte;
}

/**
 * Colonnes à réécrire pour que la ligne reprenne le contenu signé. `extras` :
 * les web_extras à compléter (déjà ceux de la signature). Le brouillon
 * écarté (modifications jamais envoyées) est gardé dans
 * web_extras.brouillonEcarte pour préparer un avenant.
 */
export function restaurerContenuSigne(row = {}, extras = {}, { now = new Date().toISOString(), items } = {}) {
  const v = versionEnvoyee(row);
  if (!v) return null;
  const c = v.contenu;
  const ecarte = contenuDevis(row, { items });
  return {
    rooms: c.rooms,
    items: c.items,
    total_ht: c.total_ht,
    total_ttc: c.total_ttc,
    tva_rate: c.tva_rate,
    metadata: { ...(row.metadata || {}), ...c.metadata, client: { ...(row.metadata?.client || {}), ...(c.metadata?.client || {}) } },
    web_extras: { ...extras, ...c.extras, brouillonEcarte: { le: now, totalHt: ecarte.total_ht, totalTtc: ecarte.total_ttc, contenu: ecarte } }
  };
}

/**
 * Contrôle de la version lue au moment de signer. `empreinteLue` : celle que
 * la page affichait (absente pour un client ancien : la version courante est
 * retenue et notée comme non confirmée). Renvoie { ok, erreur, code,
 * confirmee }.
 */
export const MESSAGE_NOUVELLE_VERSION = "Une nouvelle version du devis vient d'être envoyée. Rechargez la page pour la lire avant de signer.";

export function controleVersionLue(row = {}, empreinteLue) {
  const v = versionEnvoyee(row);
  const lue = String(empreinteLue || "").trim();
  if (!v) return { ok: true, confirmee: false };
  if (!lue) return { ok: true, confirmee: false };
  if (lue !== v.empreinte) return { ok: false, erreur: MESSAGE_NOUVELLE_VERSION, code: 409, confirmee: false };
  return { ok: true, confirmee: true };
}

/** Ce que la page du client reçoit pour renvoyer à la signature. */
export function versionPublique(row = {}) {
  const v = versionEnvoyee(row);
  return v ? { numero: v.numero, empreinte: v.empreinte, envoyeeLe: v.envoyeeLe } : null;
}

/** Versions envoyées, sans contenu (à exposer avec le devis). */
export function versionResumee(v) {
  if (!v || typeof v !== "object") return null;
  const { contenu: _c, ...reste } = v; // eslint-disable-line no-unused-vars
  return reste;
}
