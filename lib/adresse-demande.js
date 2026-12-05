// Adresse et budget d'une demande Koji (maquette PRO-13.5, décisions
// suivies le 30 nov. 2026) :
// - à la publication, la ville et le code postal suffisent ; les
//   entreprises ne voient que cela avant une visite (lib/offer-privacy.js) ;
// - l'adresse exacte est demandée au particulier quand il confirme une
//   visite, et n'est montrée qu'à l'entreprise de cette visite ;
// - le budget est facultatif, gardé tel que le client l'a donné, et ne
//   change aucun calcul.
// Les anciennes versions de l'app envoient encore l'adresse complète à la
// publication : elle reste acceptée.

const CODE_POSTAL = /^\d{5}$/;

export const MESSAGE_LIEU = "Indiquez la ville et le code postal du chantier.";
export const MESSAGE_ADRESSE_VISITE = "Indiquez l'adresse exacte du chantier : elle est donnée à cette entreprise seulement, pour la visite.";

const texte = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Lieu d'une demande à publier : `{ address, city, postalCode }` ou `{ erreur }`. */
export function lieuDePublication(body = {}) {
  const city = texte(body.city, 100);
  const postalCode = texte(body.postalCode, 20);
  const address = texte(body.address, 200);
  if (city && CODE_POSTAL.test(postalCode)) return { address, city, postalCode };
  if (address) return { address, city, postalCode };
  return { erreur: MESSAGE_LIEU };
}

/** L'adresse exacte manque-t-elle (demande publiée avec la ville seule) ? */
export function adresseExacteManquante(offre = {}) {
  const a = texte(offre.address, 200);
  if (!a) return true;
  // Ville seule recopiée dans le champ : pas une adresse exacte.
  const ville = [offre.postalCode, offre.city].filter(Boolean).join(" ").trim();
  return a === ville || a === texte(offre.city, 100);
}

/** Adresse exacte donnée à la confirmation d'une visite, ou "" si absente ou trop courte. */
export function adresseExacteDonnee(valeur) {
  const a = texte(valeur, 200);
  return a.length >= 6 ? a : "";
}

/** Budget facultatif tel que donné, ou "" (rien, ou « je préfère ne pas le dire »). */
export function budgetDonne(valeur) {
  const b = texte(valeur, 60);
  if (!b || /ne pas (le )?dire|pas de budget|je ne sais pas/i.test(b)) return "";
  return b;
}
