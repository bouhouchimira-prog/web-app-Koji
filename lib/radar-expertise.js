// « Relancer l'analyse » (audit 4, D5) : chaque relance créait un nouveau
// devis interne et laissait le précédent orphelin dans `quotes`. La relance
// envoie désormais l'identifiant de l'analyse qu'elle remplace ; celle-ci
// n'est supprimée que si c'est bien une analyse interne de ce particulier,
// jamais encore publiée.

/** quote : devis lu par mapQuote ; extras : web_extras de la ligne brute. */
export function expertiseRemplacable(quote, { adminUserId, portalUserId, extras = {} } = {}) {
  if (!quote || !adminUserId || !portalUserId) return false;
  if (!quote.internalOnly) return false;
  if (String(quote.userId || "") !== String(adminUserId)) return false;
  if (String(quote.clientPortalUserId || "") !== String(portalUserId)) return false;
  // Déjà reliée à une demande publiée : gardée (les entreprises en reçoivent
  // une copie quand elles se positionnent).
  if (extras?.chantierOffreId || quote.chantierOffreId) return false;
  return true;
}

// Message montré au particulier quand l'analyse échoue : jamais de détail
// technique (clé, crédits, base), audit B13.
export const MESSAGE_ANALYSE_INDISPONIBLE = "L'analyse de votre projet n'a pas pu se terminer. Réessayez dans un instant.";
