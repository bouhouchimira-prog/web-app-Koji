// Shared row <-> app-shape mapping for the `quotes` table, used by both the
// CRUD route (app/api/quotes/route.js) and any other route that needs to
// read/write a quote directly (documents, signature) without duplicating the
// metadata/web_extras layout.

// Frais d'un devis fait dans l'app Koji Pro (retours du build 64, sprint 3).
// L'app les garde en pourcentages dans metadata.recap, et le site ne les
// lisait pas : son PDF et ses calculs partaient des lignes seules, alors que
// le total enregistré (total_ht) comprend ces frais. Ils deviennent ici des
// majorations comme celles de l'éditeur du site, chacune calculée sur le
// total des lots, exactement comme l'app les a comptées.
const FRAIS_APP = [
  ["sc-coord", "Coordination de chantier", "coordPct"],
  ["sc-alea", "Provision aléas de chantier", "aleasPct"],
  ["sc-assur", "Assurance décennale", "decennalePct"]
];
const MODES = new Set(["excluded", "internal", "client"]);

// Depuis les décisions D-5 et D-7 (28 nov. 2026), l'app applique les mêmes
// règles que le site et enregistre la liste complète de ses frais dans
// metadata.recap.surcharges (même format que les majorations du site). Un
// devis de l'app enregistré avant n'a que trois pourcentages, sur les lignes
// seules : son total ne bouge pas.
export function majorationsDeLApp(recap) {
  if (!recap || typeof recap !== "object") return [];
  if (Array.isArray(recap.surcharges)) {
    return recap.surcharges
      .filter((m) => m && typeof m === "object" && String(m.label || "").trim())
      .map((m, index) => ({
        id: String(m.id || `sc-app-${index}`),
        label: String(m.label),
        percent: Math.max(0, Number(m.percent) || 0),
        mode: MODES.has(m.mode) ? m.mode : "excluded",
        calculationBase: m.calculationBase === "chiffrage_cumule" || m.cumulative === true ? "chiffrage_cumule" : "total_lots",
        ...(m.kind === "fixe" || m.kind === "minimum" ? { kind: m.kind, montant: Math.max(0, Number(m.montant) || 0) } : {})
      }));
  }
  return FRAIS_APP
    .map(([id, label, cle]) => ({ id, label, percent: Number(recap[cle]) || 0, mode: "client", calculationBase: "total_lots" }))
    .filter((m) => m.percent > 0);
}

export function mapQuote(row) {
  const metadata = row.metadata || {};
  const extras = row.web_extras || {};
  const client = metadata.client || {};
  return {
    id: row.id,
    userId: row.user_id,
    quoteNumber: row.reference || metadata.quoteNumber || "",
    versionNumber: extras.versionNumber || "001",
    client: client.name || "",
    clientReference: extras.clientReference || "",
    clientEmail: client.email || "",
    clientPhone: client.phone || "",
    // Identite structuree + adresse structuree (22 septembre) — "client" et
    // "chantierAddress" ci-dessus restent les chaines uniques que tout le
    // reste de l'app lit deja (PDF, factures, assistant koji...), derivees
    // de ces champs par DevisEditor.jsx au moment de l'enregistrement.
    // Devis de l'app : le type de client vient de la question TVA (PRO-03.5).
    clientType: extras.clientType === "societe" || (!extras.clientType && ["entreprise", "sous-traitance"].includes(metadata.recap?.tva?.client)) ? "societe" : "particulier",
    clientFirstName: extras.clientFirstName || "",
    clientLastName: extras.clientLastName || "",
    clientCompanyName: extras.clientCompanyName || "",
    chantierAddressDetails: extras.chantierAddressDetails || null,
    project: extras.project || "",
    projectId: row.chantier_id || "",
    contactId: extras.contactId || "",
    projectReference: extras.projectReference || "",
    chantierAddress: metadata.siteAddress || "",
    startDate: metadata.travauxStart || "",
    expectedDuration: metadata.travauxDuration || "",
    workDescription: extras.workDescription || "",
    validityDays: Number(metadata.validity || 30),
    company: metadata.company || {},
    quoteDate: metadata.date || String(row.created_at || "").slice(0, 10),
    status: row.status || "Brouillon",
    signatureStatus: extras.signatureStatus || "Non envoye",
    rooms: Array.isArray(row.rooms) ? row.rooms : [],
    items: Array.isArray(row.items) ? row.items : [],
    notes: Array.isArray(extras.notes) ? extras.notes : [],
    surcharges: Array.isArray(extras.surcharges) ? extras.surcharges : majorationsDeLApp(metadata.recap),
    situationFactors: extras.situationFactors && typeof extras.situationFactors === "object" ? extras.situationFactors : {},
    // Les devis de l'app gardent leur taux exact (5,5 %) dans metadata.recap.
    vatRate: extras.vatRate != null ? Number(extras.vatRate) : metadata.recap?.tvaRate != null ? Number(metadata.recap.tvaRate) : Number(row.tva_rate ?? 20),
    draftStep: Number(extras.draftStep || 0),
    draftData: extras.draftData || null,
    isCreationDraft: Boolean(extras.isCreationDraft),
    totalHt: Number(row.total_ht || 0),
    totalTtc: Number(row.total_ttc || 0),
    createdAt: extras.createdAt || String(row.created_at || "").slice(0, 10),
    createdAtIso: row.created_at || "",
    updatedAt: row.updated_at || "",
    signatureToken: extras.signatureToken || "",
    signatureProvider: extras.signatureProvider || "",
    acceptanceReason: extras.acceptanceReason || "",
    acceptanceNote: extras.acceptanceNote || "",
    sentAt: extras.sentAt || "",
    // Premier envoi (note v3, lot 2) : la limite de Start compte les devis
    // par mois de premier envoi ; un renvoi ne compte pas deux fois.
    premierEnvoiLe: extras.premierEnvoiLe || "",
    viewedAt: extras.viewedAt || "",
    // Ouvertures par le client (PRO-03.3, lib/devis-vues.js).
    vuesNombre: Number(extras.vuesNombre) || (extras.viewedAt ? 1 : 0),
    derniereVueLe: extras.derniereVueLe || extras.viewedAt || "",
    // Relances du devis envoyé (PRO-03) : [{ le, canal }].
    relances: Array.isArray(extras.relances) ? extras.relances : [],
    // Instantanés des versions envoyées (PRO-03.6), voir app/api/quotes PATCH "send".
    versions: Array.isArray(extras.versions) ? extras.versions : [],
    // Version figée (lot B, lib/devis-fige.js) : seulement son numéro et son
    // empreinte ici ; l'instantané complet reste dans web_extras (jamais
    // réécrit par quoteToRow, les écritures fusionnent web_extras).
    versionEnvoyee: extras.versionEnvoyee?.empreinte ? { numero: extras.versionEnvoyee.numero || "", empreinte: extras.versionEnvoyee.empreinte, envoyeeLe: extras.versionEnvoyee.envoyeeLe || "" } : null,
    versionSignee: extras.versionSignee && typeof extras.versionSignee === "object" ? extras.versionSignee : null,
    exemplaireSigne: extras.exemplaireSigne && typeof extras.exemplaireSigne === "object" ? extras.exemplaireSigne : null,
    // Canaux du dernier envoi (PRO-03.3, « Conditions envoyées ») et mention
    // TVA certifiée par le client à la signature (PRO-03.5).
    envoi: extras.envoi && typeof extras.envoi === "object" ? extras.envoi : null,
    mentionTva: extras.mentionTva === true,
    mentionTvaLe: extras.mentionTvaLe || "",
    // TVA automatique (PRO-03.5) : réponses aux trois questions, numéro de
    // commande du client, autoliquidation (sous-traitance).
    tva: extras.tva && typeof extras.tva === "object" ? extras.tva : metadata.recap?.tva && typeof metadata.recap.tva === "object" ? metadata.recap.tva : null,
    autoliquidation: extras.autoliquidation === true || metadata.recap?.autoliquidation === true,
    // Signature et rétractation (PRO-03.7).
    signatureLieu: extras.signatureLieu || "",
    signatureImage: extras.signatureImage || "",
    // Preuve de la signature en ligne (CLI-02/CLI-07) : horodatage, adresse
    // de connexion, appareil, origine (lien de signature ou espace Koji Client).
    preuveSignature: extras.preuveSignature && typeof extras.preuveSignature === "object" ? extras.preuveSignature : null,
    consentements: extras.consentements && typeof extras.consentements === "object" ? extras.consentements : null,
    retractationJusquau: extras.retractationJusquau || "",
    acompteAPartirDu: extras.acompteAPartirDu || "",
    demarrageDemande: extras.demarrageDemande || "",
    retracteLe: extras.retracteLe || "",
    readyAt: extras.readyAt || "",
    refusedAt: extras.refusedAt || "",
    refusalReason: extras.refusalReason || "",
    signedAt: extras.signedAt || "",
    signerName: extras.signerName || "",
    signerEmail: extras.signerEmail || "",
    signaturePlace: extras.signaturePlace || "",
    signerMessage: extras.signerMessage || "",
    archivedAt: extras.archivedAt || "",
    cancelledAt: extras.cancelledAt || "",
    restoredAt: extras.restoredAt || "",
    clientPortalUserId: extras.clientPortalUserId || "",
    clientPortalAccess: extras.clientPortalAccess || null,
    signatureUrl: extras.signatureUrl || "",
    localSignatureUrl: extras.localSignatureUrl || "",
    signatureClientAccess: extras.signatureClientAccess || null,
    signatureAccessIdentifier: extras.signatureAccessIdentifier || "",
    // Legacy plaintext, kept only so signature-login can migrate it once (see
    // that route) — new sends never write this field again, only the hash.
    signatureAccessPassword: extras.signatureAccessPassword || "",
    signatureAccessPasswordHash: extras.signatureAccessPasswordHash || "",
    signatureAccessPasswordSalt: extras.signatureAccessPasswordSalt || "",
    signatureAccessCreatedAt: extras.signatureAccessCreatedAt || "",
    // Set only on devis auto-generated from a Radar des Chantiers offer (see
    // app/api/estimer-devis/route.js) — lets the UI badge them as "provisoire
    // / IA" and trace them back to the offer they came from.
    chantierOffreId: extras.chantierOffreId || "",
    aiGenerated: Boolean(extras.aiGenerated),
    // Devis interne cree par l'expertise IA (app/api/expertise-koji/route.js)
    // avant meme la publication de l'offre — jamais montre au particulier ni
    // a une entreprise. Le devis qu'une entreprise voit est une COPIE
    // (app/api/estimer-devis/route.js), pas ce devis-ci.
    internalOnly: Boolean(extras.internalOnly),
    // Conseils (avec impact %) proposes par l'expertise IA sur ce devis
    // interne — permet de recalculer la fourchette publiee cote serveur a
    // partir des conseils selectionnes par le particulier, sans jamais
    // faire confiance a un chiffre envoye par le client.
    expertiseConseils: Array.isArray(extras.expertiseConseils) ? extras.expertiseConseils : null,
    expertiseDelaiJours: extras.expertiseDelaiJours != null ? Number(extras.expertiseDelaiJours) : null,
    // Etapes de paiement definies par l'entreprise dans son devis (module D,
    // paiement echelonne Radar des Chantiers) — [{ id, label, percent }],
    // somme des percent = 100. Absent = pas encore defini par l'entreprise.
    paymentMilestones: Array.isArray(extras.paymentMilestones) ? extras.paymentMilestones : null,
    // Distingue les deux chemins de creation de devis : "manuel" (par
    // defaut, cree/rempli ligne par ligne) ou "ia_complet" (devis 100%
    // genere par l'IA en un appel, app/api/devis-ia/route.js). N'affecte
    // aucun comportement du chemin manuel — sert juste a suivre les deux
    // chemins separement (lib/ia-devis-outcomes.js).
    mode: extras.mode === "ia_complet" ? "ia_complet" : "manuel",
    // Detail par lot valide par l'entreprise avant la generation du devis
    // 100% IA — [{ nom, laborLevel, joursEstimes }] — sert de trace pour le
    // coefficient de prix deterministe applique (voir app/api/devis-ia) et
    // pour enrichir la bibliotheque de prix plus tard.
    iaLotDetails: Array.isArray(extras.iaLotDetails) ? extras.iaLotDetails : null,
    // Set uniquement sur un devis genere depuis la visite guidee (voir
    // app/api/marketplace/offres/[id]/visite/route.js) — pointe vers
    // l'enregistrement complet et horodate de la visite dans
    // db.chantierVisites, pour tracabilite.
    visiteId: extras.visiteId || ""
  };
}

export function quoteToRow(quote, userId) {
  const totalHt = Number(quote.totalHt || 0);
  const totalTtc = Number(quote.totalTtc || 0);
  const vatRate = quote.vatRate != null
    ? Number(quote.vatRate)
    : (totalHt > 0 ? Math.round(((totalTtc - totalHt) / totalHt) * 100) : 20);
  return {
    user_id: userId,
    chantier_id: quote.projectId || null,
    status: quote.status || "Brouillon",
    reference: quote.quoteNumber,
    total_ht: totalHt,
    total_ttc: totalTtc,
    tva_rate: vatRate,
    rooms: quote.rooms || [],
    items: quote.items || [],
    metadata: {
      quoteNumber: quote.quoteNumber,
      date: quote.quoteDate,
      validity: quote.validityDays,
      siteAddress: quote.chantierAddress,
      travauxStart: quote.startDate,
      travauxDuration: quote.expectedDuration,
      company: quote.company || {},
      client: { name: quote.client, email: quote.clientEmail, phone: quote.clientPhone }
    },
    web_extras: {
      versionNumber: quote.versionNumber,
      clientReference: quote.clientReference || "",
      clientType: quote.clientType === "societe" ? "societe" : "particulier",
      clientFirstName: quote.clientFirstName || "",
      clientLastName: quote.clientLastName || "",
      clientCompanyName: quote.clientCompanyName || "",
      chantierAddressDetails: quote.chantierAddressDetails || null,
      notes: quote.notes || [],
      surcharges: quote.surcharges || [],
      situationFactors: quote.situationFactors || {},
      vatRate: quote.vatRate,
      project: quote.project,
      projectReference: quote.projectReference,
      contactId: quote.contactId || "",
      workDescription: quote.workDescription,
      signatureStatus: quote.signatureStatus,
      draftStep: quote.draftStep,
      draftData: quote.draftData,
      isCreationDraft: quote.isCreationDraft,
      createdAt: quote.createdAt,
      createdAtIso: quote.createdAtIso,
      signatureToken: quote.signatureToken || "",
      signatureProvider: quote.signatureProvider || "",
      acceptanceReason: quote.acceptanceReason || "",
      acceptanceNote: quote.acceptanceNote || "",
      sentAt: quote.sentAt || "",
      premierEnvoiLe: quote.premierEnvoiLe || "",
      viewedAt: quote.viewedAt || "",
      vuesNombre: Number(quote.vuesNombre) || 0,
      derniereVueLe: quote.derniereVueLe || "",
      relances: Array.isArray(quote.relances) ? quote.relances : [],
      envoi: quote.envoi && typeof quote.envoi === "object" ? quote.envoi : null,
      mentionTva: quote.mentionTva === true,
      mentionTvaLe: quote.mentionTvaLe || "",
      tva: quote.tva && typeof quote.tva === "object" ? quote.tva : null,
      autoliquidation: quote.autoliquidation === true,
      signatureLieu: quote.signatureLieu || "",
      signatureImage: quote.signatureImage || "",
      preuveSignature: quote.preuveSignature && typeof quote.preuveSignature === "object" ? quote.preuveSignature : null,
      consentements: quote.consentements && typeof quote.consentements === "object" ? quote.consentements : null,
      retractationJusquau: quote.retractationJusquau || "",
      acompteAPartirDu: quote.acompteAPartirDu || "",
      demarrageDemande: quote.demarrageDemande || "",
      retracteLe: quote.retracteLe || "",
      versions: Array.isArray(quote.versions) ? quote.versions : [],
      versionSignee: quote.versionSignee && typeof quote.versionSignee === "object" ? quote.versionSignee : null,
      exemplaireSigne: quote.exemplaireSigne && typeof quote.exemplaireSigne === "object" ? quote.exemplaireSigne : null,
      readyAt: quote.readyAt || "",
      signedAt: quote.signedAt || "",
      signerName: quote.signerName || "",
      signerEmail: quote.signerEmail || "",
      signaturePlace: quote.signaturePlace || "",
      signerMessage: quote.signerMessage || "",
      archivedAt: quote.archivedAt || "",
      cancelledAt: quote.cancelledAt || "",
      refusedAt: quote.refusedAt || "",
      refusalReason: quote.refusalReason || "",
      restoredAt: quote.restoredAt || "",
      clientPortalUserId: quote.clientPortalUserId || "",
      clientPortalAccess: quote.clientPortalAccess || null,
      signatureUrl: quote.signatureUrl || "",
      localSignatureUrl: quote.localSignatureUrl || "",
      signatureClientAccess: quote.signatureClientAccess || null,
      signatureAccessIdentifier: quote.signatureAccessIdentifier || "",
      // Only ever set by signature-login's one-time legacy migration, never
      // by a fresh send — see buildSignatureAccess in app/api/quotes/route.js.
      signatureAccessPassword: quote.signatureAccessPassword || "",
      signatureAccessPasswordHash: quote.signatureAccessPasswordHash || "",
      signatureAccessPasswordSalt: quote.signatureAccessPasswordSalt || "",
      signatureAccessCreatedAt: quote.signatureAccessCreatedAt || "",
      chantierOffreId: quote.chantierOffreId || "",
      aiGenerated: Boolean(quote.aiGenerated),
      internalOnly: Boolean(quote.internalOnly),
      expertiseConseils: Array.isArray(quote.expertiseConseils) ? quote.expertiseConseils : null,
      expertiseDelaiJours: quote.expertiseDelaiJours != null ? Number(quote.expertiseDelaiJours) : null,
      paymentMilestones: Array.isArray(quote.paymentMilestones) ? quote.paymentMilestones : null,
      mode: quote.mode === "ia_complet" ? "ia_complet" : "manuel",
      iaLotDetails: Array.isArray(quote.iaLotDetails) ? quote.iaLotDetails : null,
      visiteId: quote.visiteId || ""
    },
    updated_at: new Date().toISOString()
  };
}

// Champs écrits par une signature en ligne (lib/signature-devis.js
// champsSignes) et par la création de l'accès Koji Client qui la suit.
const CHAMPS_SIGNATURE = [
  "signatureStatus", "signerName", "signerEmail", "signaturePlace", "signerMessage", "signedAt",
  "signatureImage", "mentionTva", "mentionTvaLe", "signatureLieu", "retractationJusquau",
  "consentements", "demarrageDemande", "preuveSignature", "clientPortalUserId", "clientPortalAccess",
  "acompteAPartirDu", "signatureClientAccess", "versionSignee"
];

// Écriture ciblée d'une signature en ligne (lot A1, audit du 1er déc. n° 46) :
// seuls le statut, le chantier, l'e-mail / téléphone du client et les champs
// de la signature changent. Le reste de la ligne est gardé tel quel — la
// réécriture complète (quoteToRow) effaçait metadata.recap, lots, mentions…
// des devis faits dans l'app Koji Pro. Jamais de mot de passe en clair dans
// clientPortalAccess.
export function ligneApresSignature(row = {}, quote = {}) {
  const complet = quoteToRow(quote, quote.userId || row.user_id);
  const web_extras = { ...(row.web_extras || {}) };
  for (const champ of CHAMPS_SIGNATURE) web_extras[champ] = complet.web_extras[champ];
  if (web_extras.clientPortalAccess && typeof web_extras.clientPortalAccess === "object") {
    // eslint-disable-next-line no-unused-vars
    const { password: _jamais, ...acces } = web_extras.clientPortalAccess;
    web_extras.clientPortalAccess = acces;
  }
  const metadata = row.metadata || {};
  const client = metadata.client || {};
  return {
    status: complet.status,
    chantier_id: complet.chantier_id || row.chantier_id || null,
    metadata: {
      ...metadata,
      client: {
        ...client,
        ...(quote.clientEmail ? { email: quote.clientEmail } : {}),
        ...(quote.clientPhone ? { phone: quote.clientPhone } : {})
      }
    },
    web_extras,
    updated_at: complet.updated_at
  };
}

// Sequential per-company quote reference, e.g. "2026_1049" — shared by the
// CRUD route and any other route that creates a quote directly (AI-generated
// devis included).
export async function nextQuoteNumberFor(auth, existingReference = "") {
  const year = new Date().getFullYear();
  const prefix = `${year}_`;
  const { data } = await auth.supabase
    .from("quotes")
    .select("reference")
    .eq("user_id", auth.userId)
    .like("reference", `${prefix}%`);
  let maxSeq = 1048;
  for (const row of data || []) {
    const match = (row.reference || "").match(new RegExp(`^${year}_(\\d+)$`));
    if (match) maxSeq = Math.max(maxSeq, parseInt(match[1], 10));
  }
  const existingMatch = existingReference.match(new RegExp(`^${year}_(\\d+)$`));
  if (existingMatch) maxSeq = Math.max(maxSeq, parseInt(existingMatch[1], 10) - 1);
  return `${prefix}${String(maxSeq + 1).padStart(4, "0")}`;
}
