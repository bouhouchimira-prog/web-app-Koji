import { estSigne, titreChantier } from "./projets-client.js";

// « Télécharger mes documents » avant de supprimer son compte (maquette
// CLI-06, audit du 1er déc. 2026, n° 56) : les devis signés et les
// factures (et avoirs) envoyées de tous les chantiers du particulier, en
// une archive ZIP. Règles pures : quels documents, sous quel nom.

const propre = (t) => String(t || "").replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();

// Factures visibles du particulier pour un devis (comme Paiements et
// Documents) : envoyées, non archivées, du même devis ou chantier, de la
// même entreprise.
export function facturesDuDevisClient(q = {}, factures = []) {
  return (factures || []).filter((f) => f
    && !f.archived
    && !["Brouillon"].includes(f.status)
    && (!f.userId || !q.userId || f.userId === q.userId)
    && ((q.id && f.quoteId === q.id) || (q.projectId && f.projectId === q.projectId)));
}

/** Liste des documents de l'archive : [{ type: "devis" | "facture", id, dossier, nom, quote?, invoice? }]. */
export function documentsDuClient(devis = [], factures = []) {
  const liste = [];
  const vues = new Set();
  for (const q of devis || []) {
    if (!q?.id || !estSigne(q) || q.retracteLe) continue;
    const dossier = propre(titreChantier(q)) || "Chantier";
    liste.push({ type: "devis", id: q.id, dossier, nom: `${dossier}/Devis signé ${propre(q.quoteNumber) || q.id}.pdf`, quote: q });
    for (const f of facturesDuDevisClient(q, factures)) {
      if (vues.has(f.id)) continue;
      vues.add(f.id);
      const genre = f.kind === "avoir" ? "Avoir" : "Facture";
      liste.push({ type: "facture", id: f.id, dossier, nom: `${dossier}/${genre} ${propre(f.invoiceNumber) || f.id}.pdf`, invoice: f, quote: q });
    }
  }
  return liste;
}

/** « 3 fichiers · 1,2 Mo » ; « aucun document » sans rien. */
export function resumeDocuments(nombre = 0, octets = 0) {
  if (!nombre) return "aucun document pour le moment";
  const mo = octets / (1024 * 1024);
  const taille = mo >= 1 ? `${mo.toFixed(1).replace(".", ",")} Mo` : `${Math.max(1, Math.round(octets / 1024))} Ko`;
  return `${nombre} fichier${nombre > 1 ? "s" : ""}${octets ? ` · ${taille}` : ""}`;
}

export const NOM_ARCHIVE = (jour = new Date().toISOString().slice(0, 10)) => `koji-mes-documents-${jour}.zip`;
