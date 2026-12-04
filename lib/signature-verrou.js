// Deux signatures simultanées du même devis (audit 5, n° 65).
//
// Avant, deux envois quasi simultanés passaient tous deux les contrôles
// « déjà signé ? » et faisaient chacun les suites de la signature (chantier,
// tâches, échéances, notification) avant d'écrire. Le premier qui réserve le
// devis par une écriture conditionnelle continue ; l'autre reçoit 409. La
// réservation (web_extras.signatureEnCours) est levée par l'écriture de la
// signature, ou rendue en cas d'échec. Une réservation de plus de 5 minutes
// (serveur arrêté en route) peut être reprise.
//
// `supabase` est le client du serveur (clé de service) ; seules des
// écritures conditionnelles par égalité ou nullité sont utilisées.

export const RESERVATION_MAX_MS = 5 * 60 * 1000;
export const MESSAGE_SIGNATURE_EN_COURS = "Une signature de ce devis est déjà en cours. Patientez quelques secondes puis rechargez la page.";

const CHAMP = "web_extras->>signatureEnCours";

/** La réservation lue est-elle trop ancienne pour être encore active ? */
export function reservationPerimee(valeur, maintenant = Date.now()) {
  const t = Date.parse(valeur || "");
  return !Number.isFinite(t) || Number(maintenant) - t > RESERVATION_MAX_MS;
}

/**
 * Réserve le devis `row` (ligne lue) pour une signature. Renvoie
 * { ok: true, web_extras } (les web_extras écrits) ou { ok: false }.
 */
export async function reserverSignature(supabase, row, { maintenant = new Date().toISOString() } = {}) {
  const extras = row?.web_extras || {};
  const precedente = extras.signatureEnCours || null;
  if (precedente && !reservationPerimee(precedente, Date.parse(maintenant))) return { ok: false };
  const web_extras = { ...extras, signatureEnCours: maintenant };
  let requete = supabase.from("quotes").update({ web_extras }).eq("id", row.id);
  requete = precedente ? requete.eq(CHAMP, precedente) : requete.is(CHAMP, null);
  // Pas de filtre sur signatureStatus : `<>` écarte aussi les lignes où il
  // manque (NULL). L'appelant contrôle « déjà signé » avant et après.
  const { data, error } = await requete.select("id");
  if (error || !data?.length) return { ok: false };
  return { ok: true, web_extras };
}

/** Rend la réservation après un échec (au mieux : une erreur est ignorée). */
export async function rendreReservation(supabase, id, reservation) {
  if (!reservation) return;
  try {
    const { data } = await supabase.from("quotes").select("web_extras").eq("id", id).maybeSingle();
    if (!data || data.web_extras?.signatureEnCours !== reservation) return;
    await supabase.from("quotes")
      .update({ web_extras: { ...data.web_extras, signatureEnCours: null } })
      .eq("id", id)
      .eq(CHAMP, reservation);
  } catch {
    // La réservation périmera d'elle-même (RESERVATION_MAX_MS).
  }
}
