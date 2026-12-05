import { badRequest, ok } from "../../../../../../lib/http";
import { addHistory, makeToken, readDb, writeDb } from "../../../../../../lib/db";
import { resolveEntreprise, loadEntrepriseSnapshot, requireProUser } from "../../../../../../lib/entreprise-auth";
import { getVerifiedPortalUserId } from "../../../../../../lib/portal-session";
import { maxPositionsForPlan } from "../../../../../../lib/plan";
import { contexteRadar, decorerOffre } from "../../../../../../lib/radar-server";
import { prixRecommandesPour } from "../../../../../../lib/prix-recommande-server";
import { fixText } from "../../../../../../lib/text";
import { entreprisesBloqueesPar, refusEcriture } from "../../../../../../lib/blocages";
import { demanderAlertePlace, notifierProposition, passerAlertesPlace } from "../../../../../../lib/radar-suivi";
import { validerMise, vueEnchere } from "../../../../../../lib/radar-enchere";
import { cloturerEncheres } from "../../../../../../lib/radar-enchere-serveur";
import { messageAvantOuverture } from "../../../../../../lib/radar-ouverture";

// Positionnement d'une entreprise sur un chantier (cahier des charges 3.3 et
// 4.3) : premier arrive premier servi, pas de plafond sur le nombre
// d'entreprises pouvant se positionner sur UN chantier, mais un plafond sur
// le nombre de chantiers qu'UNE entreprise peut avoir en positionnement
// simultane, pour eviter qu'elle ne se disperse. Plafond desormais
// dependant du plan (24 oct, maxPositionsForPlan) — avant cette date,
// MAX_ACTIVE_POSITIONNEMENTS=5 etait fixe pour tout le monde.

function publicPositionnement(entry) {
  return {
    id: entry.id,
    jetons: Number(entry.jetons) || 0,
    creneaux: entry.creneaux || [],
    offerId: entry.offerId,
    entrepriseUserId: entry.entrepriseUserId,
    entrepriseSnapshot: entry.entrepriseSnapshot || null,
    status: entry.status,
    createdAt: entry.createdAt
  };
}

// Mise (ou relance d'une mise) sur un chantier aux enchères.
async function miser({ body, db, offre, entreprise, ctx, existing, prix, maintenant }) {
  const vue = vueEnchere(db.chantierPositionnements || [], offre, entreprise.userId, maintenant);
  const enCours = existing?.enchere && existing.status === "Active" && !existing.enchereResultat ? existing : null;
  const maMise = enCours ? Number(enCours.jetons) || 0 : 0;
  // Le solde ne compte pas la mise déjà réservée : on ajoute seulement l'écart.
  const v = validerMise({ mise: body.mise, maMise, solde: ctx.solde.solde, ouverte: vue.ouverte });
  if (v.erreur) return Response.json({ error: v.erreur, ...(v.manque ? { code: "solde", manque: v.manque } : {}) }, { status: 409 });
  const entrepriseSnapshot = await loadEntrepriseSnapshot(entreprise);
  if (!enCours) {
    const maxPositions = maxPositionsForPlan(entrepriseSnapshot.plan);
    if (activeCount(db, entreprise.userId) >= maxPositions) {
      return badRequest(`Vous êtes déjà positionnée sur ${maxPositions} chantiers simultanés. Retirez-vous de l'un d'eux pour miser sur celui-ci.`, 409);
    }
  }
  const message = fixText(String(body.message || "")).trim().slice(0, 2000);
  const creneaux = (Array.isArray(body.creneaux) ? body.creneaux : [])
    .map((c) => String(c || ""))
    .filter((c) => Number.isFinite(new Date(c).getTime()) && new Date(c).getTime() > Date.now())
    .slice(0, 4);
  const devisTtc = body.joindreDevis === true ? Number(prix.get(offre.id)?.ttc) || 0 : 0;
  const champs = {
    enchere: true, jetons: v.mise, miseLe: maintenant, status: "Active", entrepriseSnapshot, retireLe: "",
    ...(message || !enCours ? { message } : {}),
    ...(creneaux.length || !enCours ? { creneaux } : {}),
    ...(body.joindreDevis !== undefined || !enCours ? { devisEstimatifTtc: devisTtc || null } : {})
  };
  let entry;
  if (enCours) {
    Object.assign(enCours, champs);
    entry = enCours;
  } else if (existing) {
    // Ancienne position retirée sur ce chantier : elle repart comme mise.
    delete existing.enchereResultat;
    delete existing.proposeLe;
    Object.assign(existing, champs, { createdAt: maintenant });
    entry = existing;
  } else {
    entry = { id: makeToken("position"), offerId: offre.id, entrepriseUserId: entreprise.userId, createdAt: maintenant, ...champs };
    db.chantierPositionnements.push(entry);
  }
  offre.enchere = true;
  addHistory(db, {
    userId: entreprise.userId,
    type: "radar.enchere",
    label: `Mise de ${v.mise} jetons sur l'enchère : ${offre.description.slice(0, 60)}`,
    entityId: offre.id,
    entityType: "chantier-offre",
    meta: { offerId: offre.id, mise: v.mise }
  });
  await writeDb(db);
  return ok({ positionnement: publicPositionnement(entry), enchere: vueEnchere(db.chantierPositionnements, offre, entreprise.userId, maintenant) }, enCours ? 200 : 201);
}

function activeCount(db, entrepriseUserId) {
  return (db.chantierPositionnements || []).filter(
    (p) => p.entrepriseUserId === entrepriseUserId && p.status === "Active"
  ).length;
}

export async function GET(request, context) {
  const { id } = await context.params;
  const db = await readDb();
  // Enchères terminées : les 3 meilleures mises deviennent des propositions.
  if (cloturerEncheres(db).length) await writeDb(db);

  const entreprise = await resolveEntreprise(request);
  if (entreprise) {
    const mine = (db.chantierPositionnements || []).find(
      (p) => p.offerId === id && p.entrepriseUserId === entreprise.userId && p.status === "Active"
    );
    const snapshot = await loadEntrepriseSnapshot(entreprise);
    return ok({ positionnee: Boolean(mine), plafondAtteint: activeCount(db, entreprise.userId) >= maxPositionsForPlan(snapshot.plan) });
  }

  // Cote particulier (proprietaire de l'offre) : qui s'est positionne.
  // Auth obligatoire ici aussi — sans elle, n'importe qui pourrait lister
  // les entreprises positionnees (nom, adresse, telephone) sur une offre.
  const portalUserId = await getVerifiedPortalUserId(request);
  if (!portalUserId) return badRequest("Session expirée. Reconnectez-vous.", 401);

  const offre = (db.chantierOffres || []).find((entry) => entry.id === id);
  if (!offre || offre.userId !== portalUserId) return badRequest("Offre introuvable.", 404);

  // Entreprises bloquées par le particulier : retirées de sa liste.
  const bloquees = entreprisesBloqueesPar(db, portalUserId);
  // Lot C : la KojiPage publiée de chaque entreprise (page et carte de visite).
  const slugs = new Map((db.companySites || []).filter((s) => s.published && /^[a-z0-9-]+$/i.test(String(s.slug || ""))).map((s) => [s.userId, s.slug]));
  const list = (db.chantierPositionnements || [])
    // Les mises d'une enchère en cours ne sont pas des propositions : le
    // client ne voit que les 3 gagnantes, à la fin des 48 h.
    .filter((p) => p.offerId === id && p.status === "Active" && !bloquees.has(p.entrepriseUserId) && !(p.enchere && !p.enchereResultat))
    .map((p) => ({ ...publicPositionnement(p), kojiPage: slugs.has(p.entrepriseUserId) ? { page: `/site/${slugs.get(p.entrepriseUserId)}`, carte: `/site/${slugs.get(p.entrepriseUserId)}/carte` } : null }));
  return ok({ positionnements: list });
}

export async function POST(request, context) {
  const body = await request.json().catch(() => ({}));
  const entreprise = await resolveEntreprise(request, body);
  if (!entreprise) return badRequest("Session expirée. Reconnectez-vous.", 401);
  if (!(await requireProUser(entreprise.userId))) return badRequest("Accès réservé aux professionnels.", 403);

  const { id } = await context.params;
  const db = await readDb();
  cloturerEncheres(db);
  const offre = (db.chantierOffres || []).find((entry) => entry.id === id);
  if (!offre) return badRequest("Offre introuvable.", 404);
  // Bloquer (lib/blocages.js) : pas de positionnement entre un client et une
  // entreprise bloqués, dans un sens ou dans l'autre ; refus neutre.
  const refus = refusEcriture(db, { auteur: "entreprise", particulierUserId: offre.userId, entrepriseUserId: entreprise.userId });
  if (refus) return badRequest(refus, 403);

  const existing = (db.chantierPositionnements || []).find(
    (p) => p.offerId === id && p.entrepriseUserId === entreprise.userId
  );
  // Une mise d'enchère peut monter : pas de retour anticipé pour elle.
  if (existing?.status === "Active" && Number(existing.jetons) > 0 && !(existing.enchere && !existing.enchereResultat)) return ok({ positionnement: publicPositionnement(existing) });

  // Jetons et places (maquette PRO-04) : 3 entreprises au plus, jetons
  // réservés maintenant, débités seulement si le client confirme un
  // rendez-vous.
  const maintenant = new Date().toISOString();
  const ctx = await contexteRadar(db, entreprise, maintenant);
  // Avant l'ouverture publique (lib/radar-ouverture.js) : seuls les
  // pionniers prennent un nouveau chantier ; une mise déjà posée peut monter.
  if (!ctx.ouverture.acces && existing?.status !== "Active") {
    return Response.json({ error: messageAvantOuverture(ctx.ouverture.le), code: "radar_ferme", ouverture: ctx.ouverture }, { status: 403 });
  }
  const budgets = new Map();
  const prix = await prixRecommandesPour({ db, userId: entreprise.userId, business: ctx.business, offres: [offre], budgets }).catch(() => new Map());
  const radar = decorerOffre(db, offre, ctx, budgets.get(offre.id), maintenant);
  if (offre.status !== "Publiee" || radar.expiree) return badRequest("Ce chantier n'est plus sur le Radar.", 409);
  if (radar.places.complet) {
    // « M'alerter si une place se libère » (PRO-04) : l'alerte est gardée.
    if (body.alerte === true) {
      demanderAlertePlace(db, { offerId: id, entrepriseUserId: entreprise.userId, maintenant });
      await writeDb(db);
      return ok({ alerte: true });
    }
    return badRequest("Trois entreprises sont déjà positionnées sur ce chantier.", 409);
  }
  // Enchère (plus de 60 000 €, propositions d'Imed) : la place se gagne par
  // la mise. Mise réservée, jamais débitée avant un rendez-vous accepté ;
  // message et créneaux partent au client seulement si l'entreprise est
  // parmi les 3 meilleures à la fin des 48 h (lib/radar-enchere-serveur.js).
  if (radar.enchere) return miser({ request, body, db, offre, entreprise, ctx, existing, prix, maintenant });
  if (ctx.solde.solde < radar.jetons) {
    return Response.json({ error: `Il faut ${radar.jetons} jetons, il vous en reste ${ctx.solde.solde}.`, code: "solde", manque: radar.jetons - ctx.solde.solde }, { status: 409 });
  }
  const message = fixText(String(body.message || "")).trim().slice(0, 2000);
  const creneaux = (Array.isArray(body.creneaux) ? body.creneaux : [])
    .map((c) => String(c || ""))
    .filter((c) => Number.isFinite(new Date(c).getTime()) && new Date(c).getTime() > Date.now())
    .slice(0, 4);
  const devisTtc = body.joindreDevis === true ? Number(prix.get(offre.id)?.ttc) || 0 : 0;

  const entrepriseSnapshot = await loadEntrepriseSnapshot(entreprise);
  const maxPositions = maxPositionsForPlan(entrepriseSnapshot.plan);
  if (activeCount(db, entreprise.userId) >= maxPositions) {
    return badRequest(`Vous êtes déjà positionnée sur ${maxPositions} chantiers simultanés. Retirez-vous de l'un d'eux pour vous positionner sur celui-ci.`, 409);
  }

  const now = new Date().toISOString();

  let entry;
  const proposition = { jetons: radar.jetons, message, creneaux, devisEstimatifTtc: devisTtc || null, retireLe: "" };
  if (existing) {
    Object.assign(existing, { status: "Active", entrepriseSnapshot, createdAt: now, ...proposition });
    entry = existing;
  } else {
    entry = {
      id: makeToken("position"),
      offerId: id,
      entrepriseUserId: entreprise.userId,
      entrepriseSnapshot,
      status: "Active",
      createdAt: now,
      ...proposition
    };
    db.chantierPositionnements.push(entry);
  }

  // Le client reçoit le message, les créneaux (un rendez-vous à accepter
  // par créneau) et, s'il est joint, le montant du devis estimatif.
  const base = { offerId: id, particulierUserId: offre.userId, entrepriseUserId: entreprise.userId, entrepriseSnapshot, senderType: "entreprise", respondsToId: null, rdvStatus: null, ...(entrepriseSnapshot.auteur ? { auteur: entrepriseSnapshot.auteur } : {}) };
  const texte = [message, devisTtc ? `Devis estimatif à mes prix : ${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(devisTtc)} € TTC, à confirmer après la visite.` : ""].filter(Boolean).join("\n\n");
  db.chantierOffreMessages = db.chantierOffreMessages || [];
  if (texte) db.chantierOffreMessages.push({ id: makeToken("radarmsg"), ...base, message: texte, kind: "text", rdvDate: null, createdAt: now });
  for (const c of creneaux) {
    const quand = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "full", timeStyle: "short" }).format(new Date(c));
    db.chantierOffreMessages.push({ id: makeToken("radarmsg"), ...base, message: `Proposition de visite : ${quand}.`, kind: "rdv_proposal", rdvDate: c, createdAt: now });
  }

  // Propositions du même jour regroupées (« 3 propositions reçues », CLI-04).
  notifierProposition(db, { offre, entrepriseUserId: entreprise.userId, entrepriseName: entrepriseSnapshot.raisonSociale, maintenant: now, id: makeToken("notif") });

  addHistory(db, {
    userId: entreprise.userId,
    type: "radar.positionnement",
    label: `Positionnement sur l'offre Radar des Chantiers : ${offre.description.slice(0, 60)}`,
    entityId: offre.id,
    entityType: "chantier-offre",
    meta: { offerId: offre.id }
  });

  await writeDb(db);
  return ok({ positionnement: publicPositionnement(entry) }, 201);
}

export async function DELETE(request, context) {
  const entreprise = await resolveEntreprise(request);
  if (!entreprise) return badRequest("Session expirée. Reconnectez-vous.", 401);

  const { id } = await context.params;
  const db = await readDb();
  const entry = (db.chantierPositionnements || []).find(
    (p) => p.offerId === id && p.entrepriseUserId === entreprise.userId && p.status === "Active"
  );
  if (!entry) return ok({ retiree: true });

  entry.status = "Retiree";
  entry.retireLe = new Date().toISOString();
  // Une place se libère : les entreprises qui l'attendaient sont prévenues.
  passerAlertesPlace(db, entry.retireLe, { offerId: id });
  await writeDb(db);
  return ok({ retiree: true });
}
