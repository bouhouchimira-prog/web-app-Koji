// Frais d'un devis (« majorations » du site) : mêmes règles dans l'app que
// sur le site (décisions D-5 et D-7 du 28 nov. 2026). Port de
// computeSurchargeBreakdown et libelleMajoration (lib/quote-calculations.js),
// de accountSurchargesFrom (app/devis/DevisEditor.jsx) et de l'enregistrement
// de « Mes prix » (app/bibliotheque-ouvrages/mes-prix/page.jsx), à garder
// synchronisés :
// - trois sortes de frais : un pourcentage, un forfait (« fixe », par exemple
//   le déplacement) et une intervention minimum (complète le devis jusqu'au
//   montant) ;
// - trois prises en compte : « client » (compté et montré sur le devis),
//   « internal » (compté mais pas montré) et « excluded » (pas compté) ;
// - un pourcentage porte sur le sous-total des lignes, ou, « sur le cumul »
//   (chiffrage_cumule), sur le sous-total plus les frais comptés avant lui ;
// - les frais se calculent dans l'ordre de la liste, chaque montant arrondi
//   au centime ;
// - aucun frais par défaut : chaque entreprise règle les siens dans
//   « Mes prix ».

const String baseCumul = 'chiffrage_cumule';
const String baseLignes = 'total_lots';
const Set<String> modesMajoration = {'excluded', 'internal', 'client'};

double centime(double v) => ((v + 2.220446049250313e-16) * 100).round() / 100;

double _nombre(Object? v) {
  if (v is num) return v.toDouble();
  if (v is String) return double.tryParse(v.replaceAll(RegExp(r'\s'), '').replaceAll(',', '.')) ?? 0;
  return 0;
}

/// Un frais du devis, au format du site (`surcharges` d'un devis,
/// `business.defaultSurcharges` d'un compte).
class Majoration {
  const Majoration({
    required this.id,
    required this.label,
    this.kind = '',
    this.percent = 0,
    this.montant = 0,
    this.mode = 'excluded',
    this.base = baseLignes,
  });

  final String id;
  final String label;

  /// '' (pourcentage), 'fixe' (forfait) ou 'minimum' (intervention minimum).
  final String kind;
  final double percent;
  final double montant;

  /// 'client', 'internal' ou 'excluded'.
  final String mode;

  /// 'total_lots' ou 'chiffrage_cumule'.
  final String base;

  bool get comptee => mode == 'client' || mode == 'internal';
  bool get visibleClient => mode == 'client';
  bool get auMontant => kind == 'fixe' || kind == 'minimum';
  bool get surLeCumul => base == baseCumul;

  Majoration copyWith({String? label, double? percent, double? montant, String? mode, String? base}) => Majoration(
        id: id,
        label: label ?? this.label,
        kind: kind,
        percent: percent ?? this.percent,
        montant: montant ?? this.montant,
        mode: mode ?? this.mode,
        base: base ?? this.base,
      );

  /// Lecture tolérante, comme accountSurchargesFrom : un mode inconnu vaut
  /// « non compté », l'ancien booléen `cumulative` vaut « sur le cumul ».
  /// Null si le frais n'a pas de nom.
  static Majoration? depuis(Object? v, [int index = 0]) {
    if (v is! Map) return null;
    final label = '${v['label'] ?? ''}'.trim();
    if (label.isEmpty) return null;
    final kind = v['kind'] == 'fixe' || v['kind'] == 'minimum' ? '${v['kind']}' : '';
    final id = '${v['id'] ?? ''}';
    return Majoration(
      id: id.isEmpty ? 'sc-compte-$index' : id,
      label: label,
      kind: kind,
      percent: _nombre(v['percent']).clamp(0, double.infinity).toDouble(),
      montant: kind.isEmpty ? 0 : _nombre(v['montant']).clamp(0, double.infinity).toDouble(),
      mode: modesMajoration.contains(v['mode']) ? '${v['mode']}' : 'excluded',
      base: v['calculationBase'] == baseCumul || v['cumulative'] == true ? baseCumul : baseLignes,
    );
  }

  Map<String, dynamic> enJson() => {
        'id': id,
        'label': label,
        'percent': auMontant ? 0 : percent,
        'mode': mode,
        'calculationBase': base,
        if (auMontant) 'kind': kind,
        if (auMontant) 'montant': montant,
      };

  @override
  bool operator ==(Object other) =>
      other is Majoration &&
      other.id == id &&
      other.label == label &&
      other.kind == kind &&
      other.percent == percent &&
      other.montant == montant &&
      other.mode == mode &&
      other.base == base;

  @override
  int get hashCode => Object.hash(id, label, kind, percent, montant, mode, base);

  @override
  String toString() => 'Majoration($id, $label, $kind, $percent, $montant, $mode, $base)';
}

/// « 10 % », « 5,5 % ».
String pourcentFr(double p) {
  final r = (p * 100).round() / 100;
  final s = r == r.truncateToDouble() ? r.toInt().toString() : r.toString().replaceAll('.', ',');
  return '$s %';
}

/// Libellé d'un frais sur un document, comme libelleMajoration du site :
/// « Aléas 5 % », « Déplacement », « Intervention minimum (complément) ».
String libelleMajoration(Majoration m) {
  if (m.kind == 'fixe') return m.label;
  if (m.kind == 'minimum') return '${m.label.isEmpty ? 'Intervention minimum' : m.label} (complément)';
  return '${m.label} ${pourcentFr(m.percent)}';
}

/// Un frais calculé : son montant et la base sur laquelle il porte. Le
/// montant d'un frais non compté est calculé (pour l'affichage) mais
/// n'entre pas dans le total.
class LigneMajoration {
  const LigneMajoration(this.majoration, this.montant, this.base);
  final Majoration majoration;
  final double montant;
  final double base;
}

/// computeSurchargeBreakdown du site : les frais dans l'ordre, sur le
/// sous-total des lignes `itemsHt` (arrondi au centime).
({List<LigneMajoration> lignes, double total, double totalHt}) calculerMajorations(
    double itemsHt, List<Majoration> majorations) {
  final lignesHt = centime(itemsHt);
  var cumul = lignesHt;
  final lignes = <LigneMajoration>[];
  for (final m in majorations) {
    final base = m.surLeCumul ? cumul : lignesHt;
    final montant = m.kind == 'fixe'
        ? centime(m.montant < 0 ? 0 : m.montant)
        : m.kind == 'minimum'
            ? centime((m.montant - lignesHt) < 0 ? 0 : m.montant - lignesHt)
            : centime(base * m.percent / 100);
    if (m.comptee) cumul = centime(cumul + montant);
    lignes.add(LigneMajoration(m, montant, base));
  }
  return (lignes: lignes, total: centime(cumul - lignesHt), totalHt: cumul);
}

/// Les frais réglés par l'entreprise dans « Mes prix »
/// (business.defaultSurcharges), comme accountSurchargesFrom. Null si rien
/// n'est réglé.
List<Majoration>? majorationsDuCompte(Object? defaultSurcharges) {
  if (defaultSurcharges is! List) return null;
  final out = <Majoration>[];
  for (var i = 0; i < defaultSurcharges.length; i++) {
    final m = Majoration.depuis(defaultSurcharges[i], i);
    if (m != null) out.add(m);
  }
  return out;
}

/// Devis neuf d'une entreprise qui n'a rien réglé dans « Mes prix »
/// (décision D-7) : les frais habituels sont proposés mais pas comptés,
/// comme dans l'éditeur du site.
const List<Majoration> majorationsProposees = [
  Majoration(id: 'sc-coord', label: 'Coordination de chantier', percent: 10),
  Majoration(id: 'sc-alea', label: 'Provision aléas de chantier', percent: 5),
  Majoration(id: 'sc-assur', label: 'Assurance décennale', percent: 8, base: baseCumul),
];

const _anciensFrais = [
  ('sc-coord', 'Coordination de chantier', 'coordPct'),
  ('sc-alea', 'Provision aléas de chantier', 'aleasPct'),
  ('sc-assur', 'Assurance décennale', 'decennalePct'),
];

/// Les frais d'un devis enregistré (metadata.recap). Depuis le 28 nov. 2026
/// la liste complète est dans `surcharges` ; un devis plus ancien n'a que
/// trois pourcentages, tous sur les lignes seules : son total ne change pas.
/// Null si le recap ne dit rien des frais.
List<Majoration>? majorationsDuRecap(Map<dynamic, dynamic>? recap) {
  if (recap == null) return null;
  final liste = recap['surcharges'];
  if (liste is List) return majorationsDuCompte(liste);
  if (!_anciensFrais.any((f) => recap.containsKey(f.$3))) return null;
  return [
    for (final (id, label, cle) in _anciensFrais)
      if (_nombre(recap[cle]) > 0) Majoration(id: id, label: label, percent: _nombre(recap[cle]), mode: 'client'),
  ];
}

/// Champs écrits en plus dans metadata.recap pour les versions de l'app
/// d'avant le 28 nov. 2026, qui ne lisent que ces trois pourcentages.
Map<String, double> anciensPourcentages(List<Majoration> majorations) => {
      for (final (id, _, cle) in _anciensFrais)
        cle: majorations
            .where((m) => m.id == id && m.comptee && !m.auMontant)
            .fold<double>(0, (s, m) => s + m.percent),
    };

/// Les frais montrés au client, pour le PDF : libellé et montant.
List<Map<String, dynamic>> majorationsPourPdf(List<LigneMajoration> lignes) => [
      for (final l in lignes)
        if (l.majoration.visibleClient && l.montant != 0) {'label': libelleMajoration(l.majoration), 'montant': l.montant},
    ];

// ─── « Mes prix » ───────────────────────────────────────────────────────────

/// Les frais que « Mes prix » propose de régler, dans l'ordre du calcul :
/// la décennale en dernier, pour qu'elle porte sur toute l'affaire quand
/// elle est « sur le cumul ».
const List<Majoration> majorationsMesPrix = [
  Majoration(id: 'sc-coord', label: 'Coordination de chantier', percent: 10),
  Majoration(id: 'sc-alea', label: 'Provision aléas de chantier', percent: 5),
  Majoration(id: 'sc-dep', label: 'Déplacement', kind: 'fixe', montant: 40),
  Majoration(id: 'sc-min', label: 'Intervention minimum', kind: 'minimum', montant: 150),
  Majoration(id: 'sc-assur', label: 'Assurance décennale', percent: 8, base: baseCumul),
];

/// Un frais de « Mes prix » tel que l'écran le montre : coché ou non, son
/// taux ou son montant, et « sur le cumul » pour un pourcentage.
typedef ReglageMajoration = ({bool coche, double valeur, bool cumul, String label});

/// Réglages actuels du compte, frais par frais (non coché si absent ou non
/// compté), et « afficher sur le devis ».
({Map<String, ReglageMajoration> reglages, bool afficher, List<Majoration> autres}) lireMesPrix(Object? defaultSurcharges) {
  final compte = majorationsDuCompte(defaultSurcharges) ?? const <Majoration>[];
  final connus = {for (final m in majorationsMesPrix) m.id};
  final reglages = <String, ReglageMajoration>{};
  for (final p in majorationsMesPrix) {
    final m = compte.where((x) => x.id == p.id).firstOrNull;
    final ref = m ?? p;
    reglages[p.id] = (
      coche: m != null && m.comptee,
      valeur: p.auMontant ? ref.montant : ref.percent,
      cumul: ref.surLeCumul,
      label: ref.label,
    );
  }
  return (
    reglages: reglages,
    afficher: compte.isEmpty || compte.any((m) => m.mode == 'client'),
    autres: compte.where((m) => !connus.contains(m.id)).toList(),
  );
}

/// La liste à enregistrer dans business.defaultSurcharges, comme le bouton
/// « Enregistrer mes prix » du site.
List<Majoration> ecrireMesPrix(Map<String, ReglageMajoration> reglages, {required bool afficher, List<Majoration> autres = const []}) {
  String mode(bool coche) => coche ? (afficher ? 'client' : 'internal') : 'excluded';
  return [
    for (final p in majorationsMesPrix)
      if (reglages[p.id] case final r?)
        Majoration(
          id: p.id,
          label: r.label.trim().isEmpty ? p.label : r.label.trim(),
          kind: p.kind,
          percent: p.auMontant ? 0 : (r.valeur < 0 ? 0 : r.valeur),
          montant: p.auMontant ? (r.valeur < 0 ? 0 : r.valeur) : 0,
          mode: mode(r.coche),
          base: !p.auMontant && r.cumul ? baseCumul : baseLignes,
        ),
    for (final a in autres) a.copyWith(mode: a.mode == 'excluded' ? 'excluded' : (afficher ? 'client' : 'internal')),
  ];
}
