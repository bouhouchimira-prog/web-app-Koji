import { randomUUID } from "node:crypto";
import { montant, nomEntreprise, titreChantier, titreOffre } from "./projets-client.js";
import { acompteDevis, changementsVersion, lignePaiement, totauxDevis, NOTE_PAIEMENT } from "./chantier-client.js";
import { regleSignature } from "./signature-devis.js";
import { normalizeEmail, quoteBelongsToClient } from "./portal-acces.js";

// Koji Client · notifications du particulier (maquette CLI-04) : devis à
// signer, nouvelle version, devis bientôt expiré, devis signé, rétractation
// enregistrée, visite confirmée, facture
// à payer, paiement reçu, photo « après » du jour, signalement pris en
// compte, réserve levée, dossier de fin remis, avis demandé. Chaque notification porte ce que le détail montre (l'objet,
// l'écart de version, le rappel sous le bouton) et le lien de l'action réelle
// dans l'espace Koji Client. Aucun prix calculé par Koji : les montants sont
// ceux du devis ou de la facture de l'entreprise.

const lienChantier = (quoteId, onglet) => `/client/chantier/${encodeURIComponent(quoteId)}?onglet=${onglet}`;
const minuscule = (t) => String(t || "").replace(/^./, (c) => c.toLowerCase());

function numeroVersion(q = {}) {
  const versions = Array.isArray(q.versions) ? q.versions : [];
  const n = Number(versions[versions.length - 1]?.number) || Number.parseInt(q.versionNumber, 10) || 1;
  return n > 0 ? n : 1;
}

// Devis envoyé au particulier : « prêt à signer », ou nouvelle version d'un
// devis déjà envoyé (PRO-03.6).
export function notifDevisEnvoye(q = {}, { nouvelleVersion = false } = {}) {
  const entreprise = nomEntreprise(q);
  const version = numeroVersion(q);
  const total = montant(q.totalTtc);
  const numero = String(q.quoteNumber || "").trim();
  const tva = totauxDevis(q).find((t) => /^TVA/.test(t.libelle))?.libelle.split(" · ")[0] || "";
  const acompte = acompteDevis(q);
  const changements = nouvelleVersion ? changementsVersion(q) : null;
  const [ecartTitre, ecartDetail] = changements ? changements.texte.split(" : ") : ["", ""];
  const signable = Boolean(regleSignature(q));
  const retractation = signable && Boolean(regleSignature(q)?.retractation);
  return {
    type: nouvelleVersion ? "devis.nouvelle_version" : "devis.a_signer",
    title: nouvelleVersion ? `Nouvelle version du devis : version ${version}` : "Votre devis est prêt à signer",
    message: [entreprise, minuscule(titreChantier(q)), `${total} TTC`, version > 1 ? `version ${version}` : ""].filter(Boolean).join(" · "),
    texte: nouvelleVersion
      ? `${entreprise} a mis à jour le devis : version ${version}, ${total} TTC.${version > 1 ? ` Vous pouvez comparer avec la version ${version - 1} avant de signer.` : ""}`
      : `${entreprise} vous a envoyé le devis${numero ? ` ${numero}` : ""} : ${total} TTC.`,
    entrepriseName: entreprise,
    quoteId: q.id || "",
    projectId: q.projectId || "",
    // « Poser une question » : le fil de la demande Radar, s'il existe.
    ...(q.chantierOffreId && q.userId ? { offerId: q.chantierOffreId, entrepriseUserId: q.userId } : {}),
    objet: {
      titre: `Devis${numero ? ` ${numero}` : ""}${version > 1 ? ` · version ${version}` : ""}`,
      detail: [`${total} TTC`, tva, acompte ? `acompte ${acompte.pourcent} à la signature` : ""].filter(Boolean).join(" · ")
    },
    ecart: ecartTitre ? { titre: ecartTitre, detail: ecartDetail.replace(/ TTC,/, ",").replace(/ TTC$/, "").replace(/, /, " · "), lien: lienChantier(q.id, "devis") } : null,
    rappel: retractation ? "Signer en ligne : vous gardez 14 jours pour changer d'avis (formulaire dans Documents)." : "",
    actionUrl: lienChantier(q.id, "devis"),
    actionLabel: signable ? "Lire et signer" : "Voir le devis"
  };
}

// Facture émise par l'entreprise : un paiement à faire.
export function notifFactureEmise(facture = {}, q = {}, { factures = [], aujourdhui } = {}) {
  const ligne = lignePaiement(facture, factures, aujourdhui);
  if (!ligne || ligne.etat !== "a_payer") return null;
  const entreprise = nomEntreprise(q);
  return {
    type: "facture.emise",
    title: `Facture à payer : ${ligne.montant}`,
    message: [entreprise, ligne.titre, ligne.detail].filter(Boolean).join(" · "),
    texte: `${entreprise} vous a envoyé la facture ${String(facture.invoiceNumber || "").trim()}${q.quoteNumber ? ` du devis ${q.quoteNumber}` : ""}.`.replace("facture  du", "facture du"),
    entrepriseName: entreprise,
    quoteId: q.id || "",
    projectId: q.projectId || facture.projectId || "",
    invoiceId: facture.id || "",
    objet: { titre: ligne.titre, detail: [ligne.montant, ligne.detail].join(" · ") },
    ecart: null,
    rappel: NOTE_PAIEMENT,
    actionUrl: lienChantier(q.id, "paiements"),
    actionLabel: "Voir la facture"
  };
}

// Paiement enregistré par l'entreprise (tout ou partie d'une facture).
export function notifPaiementRecu(facture = {}, q = {}, paiement = {}) {
  const entreprise = nomEntreprise(q);
  const acompte = /acompte/i.test(String(facture.type || ""));
  const numero = String(facture.invoiceNumber || "").trim();
  return {
    type: "paiement.recu",
    title: acompte ? "Acompte reçu par l'entreprise" : "Paiement reçu par l'entreprise",
    message: [montant(paiement.amount), numero ? `facture ${numero}` : "", paiement.recuEnvoye ? "reçu envoyé par e-mail" : ""].filter(Boolean).join(" · "),
    texte: `${entreprise} a enregistré votre paiement de ${montant(paiement.amount)}${numero ? ` pour la facture ${numero}` : ""}.`,
    entrepriseName: entreprise,
    quoteId: q.id || "",
    projectId: q.projectId || facture.projectId || "",
    invoiceId: facture.id || "",
    objet: null,
    ecart: null,
    rappel: "",
    actionUrl: lienChantier(q.id, "paiements"),
    actionLabel: "Voir les paiements"
  };
}

const quandVisite = (iso) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(/ (\d{1,2}):00$/, " $1 h").replace(/ (\d{1,2}):(\d{2})$/, " $1 h $2");

// Visite confirmée : le particulier a accepté le créneau d'une entreprise.
export function notifVisiteConfirmee(offre = {}, { entrepriseUserId = "", entrepriseName = "", rdvDate = "" } = {}) {
  const valide = rdvDate && Number.isFinite(new Date(rdvDate).getTime());
  const projet = titreOffre(offre);
  return {
    type: "visite.confirmee",
    title: valide ? `Visite confirmée ${quandVisite(rdvDate)}` : "Visite confirmée",
    message: [entrepriseName, projet].filter(Boolean).join(" · "),
    texte: `${entrepriseName || "L'entreprise"} vient visiter votre chantier${valide ? ` ${quandVisite(rdvDate)}` : ""}. Ses coordonnées et les vôtres sont maintenant partagées pour ce rendez-vous.`,
    entrepriseName,
    offerId: offre.id || "",
    entrepriseUserId,
    objet: { titre: "Projet", detail: projet },
    ecart: null,
    rappel: "",
    actionUrl: `/client/messages?fil=${encodeURIComponent(`${offre.id || ""}:${entrepriseUserId}`)}`,
    actionLabel: "Ouvrir la conversation",
    // « Ajouter à mon agenda » (.ics) dans le détail : date et lieu de la visite.
    rdvDate: valide ? rdvDate : "",
    lieu: String(offre.address || "")
  };
}

// Réserve levée par l'entreprise (PRO-02.3).
export function notifReserveLevee(reserve = {}, q = {}) {
  const entreprise = nomEntreprise(q);
  return {
    type: "reserve.levee",
    title: "Réserve levée",
    message: [reserve.numero, reserve.titre, entreprise].filter(Boolean).join(" · "),
    texte: `${entreprise} a levé la réserve ${[reserve.numero, reserve.titre ? `« ${reserve.titre} »` : ""].filter(Boolean).join(" ")}.`,
    entrepriseName: entreprise,
    quoteId: q.id || "",
    projectId: reserve.projectId || q.projectId || "",
    objet: { titre: `Réserve ${reserve.numero || ""}`.trim(), detail: [reserve.titre, reserve.lieu].filter(Boolean).join(" · ") },
    ecart: null,
    rappel: "",
    actionUrl: lienChantier(q.id, "chantier"),
    actionLabel: "Voir le chantier"
  };
}

// ─── Audit du 1er déc., n° 45 : les types annoncés par la maquette CLI-04
// et par les familles de Paramètres qui n'existaient pas encore. ─────────

const jourLong = (iso) => {
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(iso || "")) ? `${iso}T12:00:00Z` : iso);
  return Number.isFinite(t) ? new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long" }).format(new Date(t)) : "";
};

// Photo « après » du jour (PRO-02.2) : la photo prise par l'entreprise à
// la fin d'une étape, visible dans l'onglet Chantier. Une seule non lue par
// chantier (l'appelant remplace la précédente).
export function notifPhotoApres(photo = {}, q = {}) {
  const entreprise = nomEntreprise(q);
  const lot = String(photo.lot || "").trim();
  return {
    type: "photo.apres",
    title: "Nouvelle photo de votre chantier",
    message: [entreprise, lot, "photo après"].filter(Boolean).join(" · "),
    texte: `${entreprise} a ajouté une photo « après »${lot ? ` de l'étape ${lot}` : ""} sur votre chantier.`,
    entrepriseName: entreprise,
    quoteId: q.id || "",
    projectId: photo.projectId || q.projectId || "",
    objet: null,
    ecart: null,
    rappel: "",
    actionUrl: lienChantier(q.id, "chantier"),
    actionLabel: "Voir la photo"
  };
}

// Signalement pris en compte (PRO-02.3) : l'entreprise a accepté la
// réserve proposée par le client et l'a attribuée.
export function notifReserveRecue(reserve = {}, q = {}) {
  const entreprise = nomEntreprise(q);
  const quand = reserve.pourLe ? jourLong(reserve.pourLe) : "";
  return {
    type: "reserve.recue",
    title: "Signalement pris en compte",
    message: [reserve.numero, reserve.titre, entreprise].filter(Boolean).join(" · "),
    texte: `${entreprise} a pris en compte votre signalement ${[reserve.numero, reserve.titre ? `« ${reserve.titre} »` : ""].filter(Boolean).join(" ")} : c'est maintenant une réserve à faire${quand ? `, prévue pour le ${quand}` : ""}.`,
    entrepriseName: entreprise,
    quoteId: q.id || "",
    projectId: reserve.projectId || q.projectId || "",
    objet: { titre: `Réserve ${reserve.numero || ""}`.trim(), detail: [reserve.titre, reserve.lieu].filter(Boolean).join(" · ") },
    ecart: null,
    rappel: "",
    actionUrl: lienChantier(q.id, "chantier"),
    actionLabel: "Voir le chantier"
  };
}

// Dossier de fin de chantier remis (PRO-02.6) : envoyé par e-mail et
// rangé dans Documents.
export function notifDossierRemis(q = {}) {
  const entreprise = nomEntreprise(q);
  return {
    type: "cloture.dossier_remis",
    title: "Dossier de fin de chantier",
    message: [entreprise, minuscule(titreChantier(q))].filter(Boolean).join(" · "),
    texte: `${entreprise} vous a remis le dossier de fin de chantier : photos avant / après, garanties, conseils d'entretien et documents. Il est aussi dans l'onglet Documents.`,
    entrepriseName: entreprise,
    quoteId: q.id || "",
    projectId: q.projectId || "",
    objet: null,
    ecart: null,
    rappel: "Les garanties courent à partir de la réception.",
    actionUrl: lienChantier(q.id, "documents"),
    actionLabel: "Voir les documents"
  };
}

// Avis demandé (PRO-02.6) : le chantier est terminé, le client peut le noter.
export function notifAvisDemande(q = {}) {
  const entreprise = nomEntreprise(q);
  return {
    type: "cloture.avis_demande",
    title: "Votre avis sur vos travaux",
    message: [entreprise, minuscule(titreChantier(q))].filter(Boolean).join(" · "),
    texte: `Vos travaux avec ${entreprise} sont terminés. Une note, quatre critères, quelques mots : votre avis aide d'autres particuliers à choisir.`,
    entrepriseName: entreprise,
    quoteId: q.id || "",
    projectId: q.projectId || "",
    objet: null,
    ecart: null,
    rappel: "Tous les avis sont publiés, positifs comme négatifs ; l'entreprise peut répondre, pas les supprimer.",
    actionUrl: lienChantier(q.id, "chantier"),
    actionLabel: "Donner votre avis"
  };
}

// Devis bientôt expiré : encore à signer, sa validité finit dans quelques
// jours ([fin] : AAAA-MM-JJ, dernier jour de validité).
export function notifDevisExpiration(q = {}, fin = "") {
  const entreprise = nomEntreprise(q);
  const numero = String(q.quoteNumber || "").trim();
  const quand = jourLong(fin);
  return {
    type: "devis.expiration",
    title: `Votre devis expire bientôt${quand ? ` : le ${quand}` : ""}`,
    message: [entreprise, minuscule(titreChantier(q)), `${montant(q.totalTtc)} TTC`].filter(Boolean).join(" · "),
    texte: `Le devis${numero ? ` ${numero}` : ""} de ${entreprise} est valable jusqu'au ${quand || "terme indiqué"}. Après cette date, l'entreprise devra vous en envoyer un nouveau.`,
    entrepriseName: entreprise,
    quoteId: q.id || "",
    projectId: q.projectId || "",
    ...(q.chantierOffreId && q.userId ? { offerId: q.chantierOffreId, entrepriseUserId: q.userId } : {}),
    objet: { titre: `Devis${numero ? ` ${numero}` : ""}`, detail: `${montant(q.totalTtc)} TTC${quand ? ` · valable jusqu'au ${quand}` : ""}` },
    ecart: null,
    rappel: "",
    actionUrl: lienChantier(q.id, "devis"),
    actionLabel: "Lire et signer"
  };
}

// Devis signé (audit 5, n° 67) : confirmation au particulier, qu'il ait
// signé en ligne (lien, Koji Client) ou sur place sur l'appareil de
// l'entreprise ; « accepté » quand l'entreprise l'a marqué accepté.
export function notifDevisSigne(q = {}) {
  const entreprise = nomEntreprise(q);
  const numero = String(q.quoteNumber || "").trim();
  const total = montant(q.totalTtc);
  const accepte = q.signatureProvider === "manuel";
  const le = jourLong(q.signedAt);
  const fin = jourLong(q.retractationJusquau);
  return {
    type: "devis.signe",
    title: accepte ? "Devis accepté" : "Devis signé",
    message: [entreprise, minuscule(titreChantier(q)), `${total} TTC`].filter(Boolean).join(" · "),
    texte: accepte
      ? `${entreprise} a enregistré votre accord sur le devis${numero ? ` ${numero}` : ""}${le ? ` le ${le}` : ""} : ${total} TTC. Le suivi du chantier est dans Koji.`
      : `Vous avez signé le devis${numero ? ` ${numero}` : ""} de ${entreprise}${le ? ` le ${le}` : ""} : ${total} TTC. Votre exemplaire signé est dans l'onglet Devis.`,
    entrepriseName: entreprise,
    quoteId: q.id || "",
    projectId: q.projectId || "",
    objet: { titre: `Devis${numero ? ` ${numero}` : ""}`, detail: [`${total} TTC`, le ? `${accepte ? "accepté" : "signé"} le ${le}` : ""].filter(Boolean).join(" · ") },
    ecart: null,
    rappel: fin ? `Vous pouvez changer d'avis sans motif jusqu'au ${fin} inclus (formulaire dans Documents).` : "",
    actionUrl: lienChantier(q.id, "devis"),
    actionLabel: accepte ? "Voir le devis" : "Voir le devis signé"
  };
}

// Rétractation enregistrée (audit 5, n° 67) : le particulier a annulé le
// devis dans le délai ; l'accusé de réception part aussi par e-mail
// (lib/retractation-devis.js).
export function notifRetractationEnregistree(q = {}) {
  const entreprise = nomEntreprise(q);
  const numero = String(q.quoteNumber || "").trim();
  const le = jourLong(q.retracteLe);
  return {
    type: "devis.retractation",
    title: "Rétractation enregistrée",
    message: [entreprise, minuscule(titreChantier(q))].filter(Boolean).join(" · "),
    texte: `Votre rétractation du devis${numero ? ` ${numero}` : ""} de ${entreprise} est enregistrée${le ? ` le ${le}` : ""}. Le devis est annulé ; ${entreprise} est prévenue et vous rembourse les sommes versées sous 14 jours.`,
    entrepriseName: entreprise,
    quoteId: q.id || "",
    projectId: q.projectId || "",
    objet: { titre: `Devis${numero ? ` ${numero}` : ""}`, detail: `annulé${le ? ` le ${le}` : ""}` },
    ecart: null,
    rappel: "",
    actionUrl: lienChantier(q.id, "devis"),
    actionLabel: "Voir le devis"
  };
}

// Devis à prévenir aujourd'hui : envoyés, encore à signer, dont la
// validité finit dans [jours] jours au plus, pas encore prévenus.
// [finDe(q)] : dernier jour de validité ; [aSigner(q)] : encore à signer.
export function devisAPrevenirExpiration(devis = [], { aujourdhui, jours = 3, finDe, aSigner, dejaPrevenus = new Set() } = {}) {
  const t = Date.parse(`${aujourdhui}T12:00:00Z`);
  if (!Number.isFinite(t)) return [];
  const cible = new Date(t + jours * 86400000).toISOString().slice(0, 10);
  return devis
    .filter((q) => q?.id && !q.internalOnly && aSigner(q) && !dejaPrevenus.has(q.id))
    .map((q) => ({ q, fin: finDe(q) }))
    .filter(({ fin }) => fin && fin >= aujourdhui && fin <= cible);
}

// Comptes Koji Client à qui le devis appartient (portail, accès donné,
// e-mail du devis ou du chantier) : même contrôle que leurs lectures.
export function particuliersDuDevis(users = [], quote = {}, chantierEmail = "") {
  return (users || [])
    .filter((u) => u?.id && u.accountType === "particulier" && quoteBelongsToClient(quote, { clientEmail: chantierEmail }, u, normalizeEmail(u.email)))
    .map((u) => u.id);
}

// Ajoute la notification pour chacun de ces comptes ; renvoie leur nombre.
export function notifierParticuliers(db, userIds = [], notif, maintenant = new Date().toISOString()) {
  if (!notif || !userIds.length) return 0;
  if (!Array.isArray(db.notifications)) db.notifications = [];
  for (const userId of userIds) {
    db.notifications.unshift({ id: `notif-cli-${randomUUID()}`, userId, accountType: "particulier", ...notif, read: false, createdAt: maintenant });
  }
  return userIds.length;
}
