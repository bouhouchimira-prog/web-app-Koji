// Frais d'un devis (coordination, aléas, assurance décennale), calculés
// comme sur le site (décision D-5 du 28 nov. 2026 : le calcul du site fait
// référence). Même règle que computeSurchargeBreakdown dans
// lib/quote-calculations.js, à garder synchronisée :
// - chaque frais se calcule sur le sous-total des lignes, ou, s'il est « sur
//   le cumul » (chiffrage_cumule), sur le sous-total plus les frais qui le
//   précèdent ;
// - chaque montant est arrondi au centime, le total aussi ;
// - l'ordre est coordination, aléas, décennale, celui de l'éditeur du site.
//
// Sur le site, l'assurance décennale est « sur le cumul » par défaut : elle
// porte sur toute l'affaire, frais compris.

/// Valeur enregistrée dans metadata.recap pour un frais calculé sur le cumul.
const String baseCumul = 'chiffrage_cumule';

/// Valeur enregistrée pour un frais calculé sur les lignes seules.
const String baseLignes = 'total_lots';

/// Pour chaque frais : true s'il se calcule sur le cumul.
typedef BasesFrais = ({bool coord, bool aleas, bool decennale});

/// Devis neuf sans réglage du compte : comme l'éditeur du site.
const BasesFrais basesParDefaut = (coord: false, aleas: false, decennale: true);

/// Devis enregistrés par l'app avant le 28 nov. 2026 (aucune base dans
/// metadata.recap) : tout sur les lignes seules, leur total ne change pas.
const BasesFrais basesAnciennes = (coord: false, aleas: false, decennale: false);

double _centime(double v) => ((v + 2.220446049250313e-16) * 100).round() / 100;

/// Les bases enregistrées dans metadata.recap, ou null si le devis n'en a
/// aucune (devis enregistré avant le 28 nov. 2026).
BasesFrais? basesDuRecap(Map<dynamic, dynamic>? recap) {
  if (recap == null) return null;
  const cles = ['coordBase', 'aleasBase', 'decennaleBase'];
  if (!cles.any(recap.containsKey)) return null;
  return (
    coord: recap['coordBase'] == baseCumul,
    aleas: recap['aleasBase'] == baseCumul,
    decennale: recap['decennaleBase'] == baseCumul,
  );
}

/// Les bases à écrire dans metadata.recap.
Map<String, String> basesPourRecap(BasesFrais b) => {
      'coordBase': b.coord ? baseCumul : baseLignes,
      'aleasBase': b.aleas ? baseCumul : baseLignes,
      'decennaleBase': b.decennale ? baseCumul : baseLignes,
    };

/// Les bases réglées par l'entreprise dans « Mes prix »
/// (business.defaultSurcharges), comme l'éditeur du site : un frais absent
/// ou sans base se calcule sur les lignes. Null si rien n'est réglé.
BasesFrais? basesDuCompte(dynamic majorations) {
  if (majorations is! List) return null;
  bool cumul(String id, String motCle) {
    for (final m in majorations) {
      if (m is! Map) continue;
      final memeId = '${m['id'] ?? ''}' == id;
      final memeNom = '${m['label'] ?? ''}'.toLowerCase().contains(motCle);
      if (!memeId && !memeNom) continue;
      return m['calculationBase'] == baseCumul || m['cumulative'] == true;
    }
    return false;
  }

  return (
    coord: cumul('sc-coord', 'coordination'),
    aleas: cumul('sc-alea', 'aléas'),
    decennale: cumul('sc-assur', 'décennale'),
  );
}

/// Montants des trois frais et total HT, au centime, comme le site.
({double sousTotal, double coord, double aleas, double decennale, double totalHt}) calculerFrais(
  double sousTotalLignes, {
  required double coordPct,
  required double aleasPct,
  required double decennalePct,
  BasesFrais bases = basesParDefaut,
}) {
  final sousTotal = _centime(sousTotalLignes);
  var cumul = sousTotal;
  double frais(double pct, bool surCumul) {
    final montant = _centime((surCumul ? cumul : sousTotal) * pct / 100);
    cumul = _centime(cumul + montant);
    return montant;
  }

  final coord = frais(coordPct, bases.coord);
  final aleas = frais(aleasPct, bases.aleas);
  final decennale = frais(decennalePct, bases.decennale);
  return (sousTotal: sousTotal, coord: coord, aleas: aleas, decennale: decennale, totalHt: cumul);
}
