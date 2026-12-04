import { demandesAProposerRadar, notifDemandeSansReponse } from "./kojipage.js";
import { notifierParticuliers } from "./notifications-particulier.js";

// Tâche quotidienne (app/api/cron/relances) : demandes KojiPage sans réponse
// depuis 48 h (note v3, partie 6). Décision du 3 déc. : Koji prévient le
// client et lui propose de soumettre sa demande sur le Radar ; c'est lui qui
// publie (formulaire « Publier un chantier » prérempli), rien ne part sans
// lui. Une seule fois par demande (radarProposeLe). La notification suit le
// chemin habituel (téléphone et e-mail selon les réglages du particulier).
export function passerDemandesSansReponse(db, { maintenant = new Date().toISOString(), max = 200 } = {}) {
  const fait = [];
  const aProposer = demandesAProposerRadar(db.companySiteLeads || [], maintenant).slice(0, max);
  for (const d of aProposer) {
    const client = (db.users || []).find((u) => u.id === d.clientUserId && u.accountType === "particulier" && !u.suspendu);
    d.radarProposeLe = maintenant;
    if (!client) continue;
    const site = (db.companySites || []).find((s) => s.id === d.siteId || s.slug === d.slug);
    notifierParticuliers(db, [client.id], notifDemandeSansReponse(d, site?.title || site?.name || "L'entreprise"), maintenant);
    fait.push(d.id);
  }
  return fait;
}
