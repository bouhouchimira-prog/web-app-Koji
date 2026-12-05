import { badRequest, ok } from "../../../../../lib/http";
import { disponibilitesDe, jourDeVisite } from "../../../../../lib/compte-pro";
import { readDb, writeDb } from "../../../../../lib/db";
import { cloturerEncheres } from "../../../../../lib/radar-enchere-serveur";
import { getVerifiedUserId } from "../../../../../lib/server-auth";
import { hasConfirmedRdv } from "../../../../../lib/rdv";
import { hasPhotoAccess } from "../../../../../lib/photo-access";
import { fixText } from "../../../../../lib/text";
import { clientContactFields } from "../../../../../lib/offer-privacy";
import { getSupabaseAdmin } from "../../../../../lib/supabase";
import { buildWebUser } from "../../../../../lib/user-profile";
import { prixRecommandesPour } from "../../../../../lib/prix-recommande-server";
import { resolveEntreprise } from "../../../../../lib/entreprise-auth";
import { accesRadarPour, contexteRadar, decorerOffre, jetonsPourPage } from "../../../../../lib/radar-server";
import { messageAvantOuverture } from "../../../../../lib/radar-ouverture";
import { creneauxProposes, messagePositionnement, RAISONS_PAS_INTERESSE } from "../../../../../lib/radar-jetons";
import { listeAVerifier } from "../../../../../lib/visite-mode";
import { villeSeule } from "../../../../../lib/radar-display";
import { distanceKm } from "../../../../../lib/geo";
import { prefsCompte } from "../../../../../lib/compte-serveur";
import { paireBloquee } from "../../../../../lib/blocages";
import { detailsAffiches } from "../../../../../lib/radar-details";
import { alertePlaceDemandee } from "../../../../../lib/radar-suivi";

// Detail cote entreprise (Koji Pro) d'une offre Radar des Chantiers.
// Regle unique (decisions du 4 septembre) : aucune coordonnee visible
// (adresse exacte, email, telephone), dans les deux sens, tant que le RDV
// n'est pas confirme — l'echange passe par la messagerie interne. Les
// photos suivent une regle independante : masquees par defaut, debloquees
// par le particulier entreprise par entreprise (lib/photo-access.js).
// clientContactFields (lib/offer-privacy.js, 23 oct) centralise la partie
// coordonnees/adresse, reutilisee telle quelle par
// app/api/marketplace/mes-chantiers/route.js — jamais reecrite 2 fois.
function detailOffer(offer, rdvUnlocked, photosUnlocked) {
  return {
    id: offer.id,
    photos: photosUnlocked ? (Array.isArray(offer.photos) ? offer.photos : []) : [],
    photosCount: Array.isArray(offer.photos) ? offer.photos.length : 0,
    photosUnlocked,
    description: fixText(offer.description || ""),
    ouvrages: Array.isArray(offer.ouvrages) ? offer.ouvrages : [],
    metier: fixText(offer.metier || ""),
    delaiEstimeJours: offer.delaiEstimeJours || null,
    // Budget facultatif du client (maquette PRO-13.5), tel qu'il l'a donné.
    budget: fixText(offer.budget || ""),
    // Ce que l'assistant a recueilli et que le client a relu (audit A1),
    // nettoyé de son identité et de son adresse à la publication.
    details: detailsAffiches(offer),
    // Demande publiée avec la ville seule : l'adresse exacte arrive à la
    // confirmation de la visite (lib/adresse-demande.js).
    adresseApresVisite: !rdvUnlocked || !offer.address,
    status: offer.status,
    createdAt: offer.createdAt,
    rdvConfirmed: rdvUnlocked,
    ...clientContactFields(offer, rdvUnlocked)
  };
}

function reglesVisite(business = {}) {
  if (!business.disponibilites?.visites) return null;
  const v = disponibilitesDe(business).visites;
  const [h1, m1] = v.de.split(":").map(Number);
  const [h2] = v.a.split(":").map(Number);
  const heures = [[h1, m1]];
  if (h1 + 2 < h2) heures.push([h1 + 2, m1]);
  return { jourOk: (jour) => jourDeVisite(business, jour), heures };
}

export async function GET(request, context) {
  const userId = await getVerifiedUserId(request);
  if (!userId) return badRequest("Session expirée. Reconnectez-vous.", 401);

  const { id } = await context.params;
  const db = await readDb();
  // Enchères terminées : les 3 meilleures mises deviennent des propositions.
  if (cloturerEncheres(db).length) await writeDb(db);
  const offre = (db.chantierOffres || []).find((entry) => entry.id === id);
  if (!offre) return badRequest("Offre introuvable.", 404);
  // Blocage (lib/blocages.js) : la fiche d'un client bloqué, ou qui a
  // bloqué l'entreprise, n'est plus lisible (sauf position en cours, pour
  // garder l'historique et pouvoir débloquer).
  const enCours = (db.chantierPositionnements || []).some((p) => p.offerId === id && p.entrepriseUserId === userId);
  if (!enCours && paireBloquee(db, offre.userId, userId)) return badRequest("Offre introuvable.", 404);

  const rdvUnlocked = hasConfirmedRdv(db.chantierOffreMessages, id, userId);
  const photosUnlocked = hasPhotoAccess(db.chantierOffreMessages, id, userId);
  // Prix recommandé avec les prix de l'entreprise qui consulte (jamais
  // envoyé au particulier, voir lib/prix-recommande.js).
  let prixRecommande = null;
  const budgets = new Map();
  let webUser = null;
  try {
    const { data: profile } = await getSupabaseAdmin().from("users").select("*").eq("id", userId).maybeSingle();
    webUser = buildWebUser({ id: userId, email: profile?.email || "", profile });
    const prix = await prixRecommandesPour({ db, userId, business: webUser.business || {}, offres: [offre], budgets });
    prixRecommande = prix.get(offre.id) || null;
  } catch { /* le détail s'affiche sans prix */ }
  // Avant l'ouverture publique (lib/radar-ouverture.js) : fiche réservée aux
  // pionniers, sauf chantier où l'entreprise s'est déjà positionnée.
  const acces = accesRadarPour(db, userId, Boolean(webUser?.isAdmin));
  if (!enCours && !acces.acces) return Response.json({ error: messageAvantOuverture(acces.le), code: "radar_ferme", ouverture: acces }, { status: 403 });

  // Fiche du Radar (maquette PRO-04) : jetons, places, position, et pour se
  // positionner un message et des créneaux tirés du calendrier.
  let radar = {};
  try {
    const entreprise = await resolveEntreprise(request);
    const maintenant = new Date().toISOString();
    const ctx = await contexteRadar(db, entreprise, maintenant);
    const { data: evenements } = await getSupabaseAdmin().from("calendar_events").select("start_at,end_at").eq("user_id", userId).gte("start_at", maintenant);
    const business = ctx.business;
    const zone = Number.isFinite(Number(business.zoneLat)) && Number.isFinite(Number(business.zoneLon))
      ? { lat: Number(business.zoneLat), lon: Number(business.zoneLon), radiusKm: Math.max(1, Number(business.zoneRadiusKm) || 20) }
      : null;
    const distance = zone && Number.isFinite(offre.lat) && Number.isFinite(offre.lon) ? Math.round(distanceKm(zone.lat, zone.lon, offre.lat, offre.lon) * 10) / 10 : null;
    const metier = String(offre.metier || "").toLowerCase();
    const metierCorrespond = (ctx.webUser.professions || []).find((p) => metier && String(p || "").toLowerCase() && (metier.includes(String(p).toLowerCase()) || String(p).toLowerCase().includes(metier))) || "";
    radar = {
      distanceKm: distance,
      dansZone: Boolean(zone && distance != null && distance <= zone.radiusKm),
      metierCorrespond,
      publieLe: offre.publishedAt || offre.createdAt,
      ...decorerOffre(db, offre, ctx, budgets.get(offre.id), maintenant),
      solde: jetonsPourPage(ctx),
      creneaux: creneauxProposes((evenements || []).map((e) => ({ startAt: e.start_at, endAt: e.end_at })), maintenant, 4, reglesVisite(business)),
      messagePropose: messagePositionnement({
        prenom: String(business.firstName || business.prenom || webUser?.name || "").split(" ")[0],
        entreprise: business.raisonSociale || "",
        metier: offre.metier || "",
        ville: villeSeule([offre.postalCode, offre.city].filter(Boolean).join(" "))
      }),
      aVerifier: listeAVerifier([offre.description, offre.details?.resume || "", ...(offre.ouvrages || []).flatMap((o) => [o.room, ...(o.postes || [])])].join(" ")).map((p) => p.libelle),
      raisonsPasInteresse: RAISONS_PAS_INTERESSE,
      // « M'alerter si une place se libère » déjà demandé (PRO-04).
      alertePlace: alertePlaceDemandee(db, id, userId),
      // Langue de l'artisan (PRO-15.1) : ses messages au client partent
      // traduits en français, avec l'original (« voir l'original »).
      langue: prefsCompte(db, userId).langue
    };
  } catch { /* la fiche s'affiche sans les jetons */ }
  return ok({ offre: { ...detailOffer(offre, rdvUnlocked, photosUnlocked), prixRecommande, ...radar } });
}
