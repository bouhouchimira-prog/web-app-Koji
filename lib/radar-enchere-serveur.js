import { makeToken } from "./db.js";
import { notifierProposition } from "./radar-suivi.js";
import { finEnchere, resultatEnchere } from "./radar-enchere.js";

// Clôture des enchères terminées (propositions d'Imed, point 6). Appelée à
// la lecture du Radar (listes, fiche, positions, côté client) et par la
// tâche du matin : la première lecture après les 48 h fait le travail, une
// seule fois par offre (offre.enchereClotureLe).
// - Les 3 meilleures mises deviennent des positions normales : leur message
//   et leurs créneaux partent au client, leurs jetons restent réservés (le
//   délai de 7 jours sans réponse part de la fin de l'enchère).
// - Les autres sont rendues (statut « Perdue »).
// Renvoie les identifiants des offres clôturées (la base est à écrire).

// Message, créneaux et devis estimatif d'une entreprise au client (même
// forme que app/api/marketplace/offres/[id]/positionner).
export function publierProposition(db, { offre, entrepriseUserId, entrepriseSnapshot = {}, message = "", creneaux = [], devisTtc = 0, now }) {
  const base = { offerId: offre.id, particulierUserId: offre.userId, entrepriseUserId, entrepriseSnapshot, senderType: "entreprise", respondsToId: null, rdvStatus: null, ...(entrepriseSnapshot.auteur ? { auteur: entrepriseSnapshot.auteur } : {}) };
  const texte = [message, devisTtc ? `Devis estimatif à mes prix : ${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(devisTtc)} € TTC, à confirmer après la visite.` : ""].filter(Boolean).join("\n\n");
  db.chantierOffreMessages = db.chantierOffreMessages || [];
  if (texte) db.chantierOffreMessages.push({ id: makeToken("radarmsg"), ...base, message: texte, kind: "text", rdvDate: null, createdAt: now });
  for (const c of creneaux) {
    const quand = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "full", timeStyle: "short" }).format(new Date(c));
    db.chantierOffreMessages.push({ id: makeToken("radarmsg"), ...base, message: `Proposition de visite : ${quand}.`, kind: "rdv_proposal", rdvDate: c, createdAt: now });
  }
  notifierProposition(db, { offre, entrepriseUserId, entrepriseName: entrepriseSnapshot.raisonSociale, maintenant: now, id: makeToken("notif") });
}

export function cloturerEncheres(db, maintenant = new Date().toISOString()) {
  const closes = [];
  const positions = db.chantierPositionnements || [];
  for (const offre of db.chantierOffres || []) {
    if (!offre.enchere || offre.enchereClotureLe) continue;
    const fin = finEnchere(offre);
    if (new Date(maintenant).getTime() < new Date(fin).getTime()) continue;
    const { gagnantes, perdantes } = resultatEnchere(positions, offre.id);
    for (const p of gagnantes) {
      p.enchereResultat = "gagnee";
      p.proposeLe = maintenant;
      const futurs = (p.creneaux || []).filter((c) => new Date(c).getTime() > new Date(maintenant).getTime());
      if (offre.status === "Publiee") {
        publierProposition(db, { offre, entrepriseUserId: p.entrepriseUserId, entrepriseSnapshot: p.entrepriseSnapshot || {}, message: p.message || "", creneaux: futurs, devisTtc: Number(p.devisEstimatifTtc) || 0, now: maintenant });
      }
    }
    for (const p of perdantes) {
      p.enchereResultat = "perdue";
      p.status = "Perdue";
      p.renduLe = maintenant;
    }
    offre.enchereClotureLe = maintenant;
    closes.push(offre.id);
  }
  return closes;
}
