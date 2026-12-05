import { estASigner } from "./projets-client.js";

// « Demander une modification » côté client (audit 5, n° 31 ; maquette
// PRO-03.6, encadré « Demande de la cliente »). Le client écrit ce qu'il
// veut changer sur un devis à signer ; la demande part dans le fil du devis
// (table quote_messages), là où Koji Pro la lit : écran Versions de l'app
// (« Demande de la cliente », dernier message du client après l'envoi) et
// Messages du site. L'entreprise reçoit la notification habituelle d'un
// message du client (notifMessageDevis).
//
// Même règle sur le site (Koji Client, page du lien) et dans l'app Koji.
// Règles pures, testées dans tests/unit/demande-modification.test.js.

export const PREFIXE_DEMANDE_MODIFICATION = "Demande de modification : ";
export const TEXTE_MAX_DEMANDE = 2000;

/** Texte enregistré dans le fil, ou "" si la demande est vide. */
export function texteDemandeModification(texte = "") {
  const propre = String(texte || "").replace(/\r\n?/g, "\n").trim().slice(0, TEXTE_MAX_DEMANDE);
  return propre ? `${PREFIXE_DEMANDE_MODIFICATION}${propre}` : "";
}

/** Le message est-il une demande de modification ? */
export function estDemandeModification(texte = "") {
  return String(texte || "").startsWith(PREFIXE_DEMANDE_MODIFICATION);
}

/** Une demande n'a de sens que sur un devis envoyé, pas encore signé ni annulé. */
export function refusDemandeModification(quote = {}) {
  if (quote.retracteLe || quote.signatureStatus === "Retracte") return { erreur: "Ce devis est annulé.", code: 409 };
  if (!estASigner(quote)) return { erreur: "Ce devis n'est plus à signer : écrivez plutôt à l'entreprise.", code: 409 };
  return null;
}

/** Confirmation affichée au client après l'envoi. */
export function confirmationDemande(entreprise = "") {
  const qui = String(entreprise || "").trim() || "L'entreprise";
  return `Demande envoyée. ${qui} la lit dans le fil du devis et vous enverra une nouvelle version si besoin. Ce devis reste signable en attendant.`;
}
