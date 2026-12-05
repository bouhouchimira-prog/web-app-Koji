import { getSupabaseAdmin } from "./supabase.js";
import { mapQuote } from "./quote-mapping.js";
import { buildInvoicePdf, buildQuotePdf } from "./document-generator/index.js";
import { fixObjectText } from "./text.js";
import { avecProfil } from "./document-profil.js";
import { avecLignesApp } from "./devis-app-lignes.js";
import { ligneVueParLeClient } from "./devis-fige.js";
import { lireExemplaire } from "./exemplaire-signe.js";
import { loadInvoiceContext } from "./invoice-context.js";
import { chargerDevis, devisDuClient } from "./projets-client-serveur.js";
import { documentsDuClient } from "./documents-client.js";
import { creerZip } from "./zip-simple.js";

// « Télécharger mes documents » (maquette CLI-06, audit du 1er déc., n° 56)
// : les mêmes PDF que les boutons de Koji Client (devis signé conservé,
// factures envoyées), réunis en une archive ZIP. Seulement les documents
// du particulier connecté (devisDuClient : même contrôle que ses lectures).

async function projetDuDevis(supabase, quote) {
  if (!quote.projectId) return {};
  const { data: c } = await supabase.from("chantiers").select("*").eq("id", quote.projectId).maybeSingle();
  if (!c) return {};
  return fixObjectText({
    title: c.reference || "Chantier",
    reference: c.reference || "",
    client: c.client_email ? c.client_email.split("@")[0] : "",
    address: [c.street, c.postal_code, c.city].filter(Boolean).join(", "),
    city: c.city || ""
  });
}

// Le devis tel que le particulier le télécharge : l'exemplaire signé
// conservé, sinon la dernière version envoyée (comme
// app/api/client/quotes/[id]/pdf).
export async function pdfDevisClient(supabase, db, row) {
  const stocke = await lireExemplaire(supabase, row).catch(() => null);
  if (stocke) return Buffer.from(stocke);
  const quote = fixObjectText(mapQuote(row));
  await avecProfil(db, quote.userId);
  return Buffer.from(buildQuotePdf({ quote: fixObjectText(await avecLignesApp(supabase, mapQuote(ligneVueParLeClient(row)))), project: await projetDuDevis(supabase, quote), db, documentType: "devis" }));
}

export async function pdfFactureClient(db, invoice) {
  const { quote, project } = await loadInvoiceContext(invoice);
  await avecProfil(db, invoice.userId);
  return Buffer.from(buildInvoicePdf({ invoice, quote, project, db }));
}

/** Liste des documents du particulier (sans fabriquer les PDF). */
export async function listeDocumentsClient({ db, user }) {
  const devis = devisDuClient(db, user, await chargerDevis());
  return documentsDuClient(devis, db.invoices || []);
}

/** { zip, nombre, erreurs } : l'archive des documents du particulier. */
export async function archiveDocumentsClient(client) {
  const { db } = client;
  const liste = await listeDocumentsClient(client);
  const supabase = getSupabaseAdmin();
  const ids = [...new Set(liste.filter((d) => d.type === "devis").map((d) => d.id))];
  const { data: lignes } = ids.length ? await supabase.from("quotes").select("*").in("id", ids) : { data: [] };
  const parId = new Map((lignes || []).map((row) => [row.id, row]));
  const fichiers = [];
  const erreurs = [];
  for (const d of liste) {
    try {
      if (d.type === "devis") {
        const row = parId.get(d.id);
        if (!row) continue;
        fichiers.push({ nom: d.nom, octets: await pdfDevisClient(supabase, db, row) });
      } else {
        fichiers.push({ nom: d.nom, octets: await pdfFactureClient(db, d.invoice) });
      }
    } catch {
      erreurs.push(d.nom);
    }
  }
  return { zip: creerZip(fichiers), nombre: fichiers.length, erreurs };
}
