import { etatPosition } from "./radar-jetons.js";
import { notifChoix, notifDemandeRetiree, notifierEntreprise } from "./notifications-entreprise.js";
import { etatChoix } from "./projets-client.js";

export { etatChoix };

// Koji Client · choisir une entreprise et retirer sa demande (maquettes
// CLI-01 et PRO-04). Le client choisit une des entreprises positionnées :
// la demande lui est attribuée, les autres passent « Non retenu » et leurs
// jetons réservés leur sont rendus. Ou il retire sa demande : toutes les
// entreprises positionnées la voient « Retirée », jetons rendus. Les jetons
// déjà débités (visite confirmée) le restent. Les états et les jetons se
// lisent ensuite dans lib/radar-jetons.js (etatPosition).
//
// Règles pures, testées dans tests/unit/choix-entreprise.test.js. Elles
// modifient `db` ; l'appelant l'écrit ensuite.

/** Refus d'écrire pour l'entreprise sur une demande fermée, ou "". */
export function filFerme(offre = {}, entrepriseUserId = "") {
  if (offre.status === "Retiree") return "Le client a retiré sa demande.";
  if (offre.attribueeA && offre.attribueeA !== entrepriseUserId) return "Le client a choisi une autre entreprise.";
  return "";
}

// Jetons rendus à une entreprise par ce changement : ceux qui étaient
// réservés (position en attente), jamais ceux déjà débités.
function jetonsRendus(db, offre, pos, maintenant) {
  const e = etatPosition(pos, { offre, messages: db.chantierOffreMessages, maintenant });
  return e.etat === "attente" ? Number(pos.jetons) || 0 : 0;
}

const positionsActives = (db, offre) => (db.chantierPositionnements || []).filter((p) => p.offerId === offre.id && p.status === "Active");

/** Le client choisit cette entreprise. { ok } ou { erreur, code }. */
export function choisirEntreprise(db, offre, entrepriseUserId, maintenant = new Date().toISOString()) {
  const positions = positionsActives(db, offre);
  if (!etatChoix(offre, positions).peutChoisir) return { erreur: "Cette demande n'attend plus de choix.", code: 409 };
  const retenue = positions.find((p) => p.entrepriseUserId === String(entrepriseUserId || ""));
  if (!retenue) return { erreur: "Cette entreprise n'a pas répondu à votre demande.", code: 404 };
  const rendus = new Map(positions.map((p) => [p.entrepriseUserId, jetonsRendus(db, offre, p, maintenant)]));
  offre.attribueeA = retenue.entrepriseUserId;
  offre.attribueeLe = maintenant;
  offre.status = "Attribuee";
  offre.updatedAt = maintenant;
  for (const p of positions) {
    const estRetenue = p.entrepriseUserId === retenue.entrepriseUserId;
    notifierEntreprise(db, notifChoix(offre, { entrepriseUserId: p.entrepriseUserId, retenue: estRetenue, jetons: estRetenue ? 0 : rendus.get(p.entrepriseUserId) }), { particulierUserId: offre.userId, maintenant });
  }
  return { ok: true, retenue: retenue.entrepriseUserId, autres: positions.length - 1 };
}

/**
 * Signer le devis d'une entreprise du Radar vaut choix de cette entreprise
 * (lot C, suite) : la demande lui est attribuée comme avec « Choisir cette
 * entreprise », les autres sont prévenues et leurs jetons réservés rendus.
 * Rien si le devis ne vient pas du Radar, si la demande est déjà attribuée
 * ou retirée, ou si l'entreprise ne s'y est pas positionnée. Renvoie le
 * résultat de choisirEntreprise, ou null.
 */
export function choixParSignature(db, quote = {}, maintenant = new Date().toISOString()) {
  if (!quote.chantierOffreId || !quote.userId) return null;
  const offre = (db.chantierOffres || []).find((o) => o.id === quote.chantierOffreId);
  if (!offre || offre.attribueeA || ["Retiree", "Attribuee"].includes(offre.status)) return null;
  const r = choisirEntreprise(db, offre, quote.userId, maintenant);
  return r.ok ? r : null;
}

/** Le client retire sa demande. { ok } ou { erreur, code }. */
export function retirerDemande(db, offre, maintenant = new Date().toISOString()) {
  const positions = positionsActives(db, offre);
  if (!etatChoix(offre, positions).peutRetirer) return { erreur: "Cette demande ne peut plus être retirée.", code: 409 };
  const rendus = new Map(positions.map((p) => [p.entrepriseUserId, jetonsRendus(db, offre, p, maintenant)]));
  offre.status = "Retiree";
  offre.retireeLe = maintenant;
  offre.updatedAt = maintenant;
  for (const p of positions) {
    notifierEntreprise(db, notifDemandeRetiree(offre, { entrepriseUserId: p.entrepriseUserId, jetons: rendus.get(p.entrepriseUserId) }), { particulierUserId: offre.userId, maintenant });
  }
  return { ok: true, prevenues: positions.length };
}
