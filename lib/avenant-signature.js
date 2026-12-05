import { jsonCanonique, sha256 } from "./devis-fige.js";
import { imageSignatureValide, preuveDeRequete, TEXTE_PREUVE } from "./signature-devis.js";

// Signature en ligne d'un avenant (maquette PRO-05, audit du 1er déc. 2026
// n° 57 ; lot B) : le même moteur que le devis — signature tracée, cases
// jamais cochées à l'avance, preuve (horodatage, adresse de connexion,
// appareil), contenu figé à l'envoi avec son empreinte, exemplaire conservé
// et envoyé, lien qui expire. Règles pures, testées dans tests/unit.
//
// Pour l'avocat : faut-il une nouvelle information de rétractation pour un
// avenant signé à distance par un particulier ? (éléments juridiques n° 11).
// Rien n'est affiché à ce sujet tant que ce n'est pas tranché.

export const AVENANT_SIGNATURE_JOURS = 30;

/** Contenu de l'avenant que le client signe (ce qui ne doit plus bouger). */
export function contenuAvenant(a = {}) {
  return {
    numero: a.numero || "",
    quoteId: a.quoteId || "",
    lignes: Array.isArray(a.lignes) ? a.lignes : [],
    totalHtDelta: Number(a.totalHtDelta) || 0,
    totalTtcDelta: Number(a.totalTtcDelta) || 0,
    vatRate: Number(a.vatRate ?? 20),
    impactJours: Number(a.impactJours) || 0,
    motif: a.motif || "",
    message: a.message || ""
  };
}

export const empreinteAvenant = (a) => sha256(jsonCanonique(contenuAvenant(a)));

/** Champs posés à l'envoi : empreinte du contenu envoyé et fin du lien. */
export function champsEnvoiAvenant(a = {}, { now = new Date().toISOString() } = {}) {
  return {
    empreinteEnvoyee: empreinteAvenant(a),
    signatureExpiresAt: new Date(Date.parse(now) + AVENANT_SIGNATURE_JOURS * 86400000).toISOString()
  };
}

export const avenantExpire = (a = {}, now = new Date().toISOString()) => {
  if (a.status === "Signe") return false;
  const fin = Date.parse(a.signatureExpiresAt || "");
  return Number.isFinite(fin) && fin <= Date.parse(now);
};

/** Ce que l'écran de signature montre (même forme que regleSignature). */
export function reglesAvenant(a = {}) {
  return {
    retractation: "",
    mentionTva: null,
    demarrage: null,
    acceptation: `J'ai lu l'avenant ${a.numero ? `${a.numero} ` : ""}et je l'accepte, avec le nouveau total du marché ; ma signature vaut accord sur cet avenant.`,
    preuve: TEXTE_PREUVE
  };
}

/**
 * Peut-on signer cet avenant maintenant ? Renvoie "" ou { erreur, code }.
 * `empreinteLue` : celle que la page affichait (absente pour une page
 * ancienne : acceptée, le contenu ayant été figé à l'envoi).
 */
export function refusSignatureAvenant(a = {}, body = {}, { now = new Date().toISOString() } = {}) {
  if (!a || ["Archive", "Brouillon"].includes(a.status)) return { erreur: "Lien d'avenant invalide.", code: 404 };
  if (a.status === "Refuse") return { erreur: "Cet avenant a été refusé.", code: 409 };
  if (avenantExpire(a, now)) return { erreur: "Ce lien a expiré. Demandez à l'entreprise de vous renvoyer l'avenant.", code: 410 };
  if (a.empreinteEnvoyee && empreinteAvenant(a) !== a.empreinteEnvoyee) return { erreur: "L'avenant a changé depuis son envoi : demandez à l'entreprise de vous le renvoyer.", code: 409 };
  const lue = String(body.empreinte || "").trim();
  if (lue && a.empreinteEnvoyee && lue !== a.empreinteEnvoyee) return { erreur: "Une autre version de l'avenant a été envoyée. Rechargez la page.", code: 409 };
  if (body.consent !== true) return { erreur: "Cochez la case pour accepter l'avenant.", code: 400 };
  if (!String(body.signerName || "").trim()) return { erreur: "Indiquez votre nom pour signer.", code: 400 };
  if (!imageSignatureValide(body.signature)) return { erreur: "Signez dans le cadre avant de valider.", code: 400 };
  return "";
}

/** Champs enregistrés sur l'avenant au moment de la signature. */
export function champsAvenantSigne(a = {}, body = {}, { now = new Date().toISOString(), headers = {}, fixText = (v) => String(v || "") } = {}) {
  return {
    status: "Signe",
    signedAt: now,
    signerName: fixText(String(body.signerName || "")).trim().slice(0, 120),
    signerEmail: String(body.signerEmail || "").trim().toLowerCase().slice(0, 200),
    signatureProvider: "en-ligne",
    signatureImage: String(body.signature || ""),
    preuveSignature: { ...preuveDeRequete(headers, now), origine: "lien de signature de l'avenant" },
    consentements: { acceptation: now },
    empreinteSignee: a.empreinteEnvoyee || empreinteAvenant(a),
    updatedAt: now
  };
}
