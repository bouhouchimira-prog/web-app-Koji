// Récapitulatif de l'assistant Koji, côté app (lot D, 2 déc. 2026) : mêmes
// champs, dans le même ordre, que le site (CHAMPS_PROJET de
// lib/radar-details.js), et lecture tolérante des valeurs enregistrées par
// l'IA (une liste ou un nombre ne fait plus planter l'écran, audit A4).

/// Un champ du récapitulatif : clé du brouillon, libellé, lignes du champ.
typedef ChampProjet = ({String cle, String libelle, int lignes});

const List<ChampProjet> champsProjet = [
  (cle: 'intro', libelle: 'Description', lignes: 4),
  (cle: 'cadragePrecisions', libelle: 'Précisions sur les travaux', lignes: 3),
  (cle: 'travauxDetail', libelle: 'Travaux', lignes: 3),
  (cle: 'travauxPrecisions', libelle: 'Mesures et quantités', lignes: 2),
  (cle: 'cotes', libelle: 'Dimensions', lignes: 1),
  (cle: 'disposition', libelle: 'Disposition', lignes: 1),
  (cle: 'etat', libelle: 'État actuel de la pièce', lignes: 2),
  (cle: 'etatGeneral', libelle: 'État général', lignes: 2),
  (cle: 'equipements', libelle: 'Équipements souhaités', lignes: 2),
  (cle: 'style', libelle: 'Style / gamme', lignes: 1),
  (cle: 'fournitures', libelle: 'Fournitures', lignes: 1),
  (cle: 'photoPropositions', libelle: "Travaux choisis d'après les photos", lignes: 2),
  (cle: 'etage', libelle: 'Étage', lignes: 1),
  (cle: 'ascenseur', libelle: 'Ascenseur', lignes: 1),
  (cle: 'acces', libelle: 'Accès', lignes: 1),
  (cle: 'stationnement', libelle: 'Stationnement', lignes: 1),
  (cle: 'logementOccupe', libelle: 'Logement pendant les travaux', lignes: 1),
  (cle: 'nettoyage', libelle: 'Nettoyage de fin de chantier', lignes: 1),
];

/// Une valeur quelconque en texte : une liste devient « a ; b ».
String texteChamp(dynamic v) {
  if (v == null) return '';
  if (v is String) return v.trim();
  if (v is num || v is bool) return '$v';
  if (v is List) return v.map(texteChamp).where((x) => x.isNotEmpty).join(' ; ');
  if (v is Map) return v.values.map(texteChamp).where((x) => x.isNotEmpty).join(', ');
  return '';
}

/// Pièces du brouillon, quelle que soit leur forme (texte ou objet).
List<Map<String, dynamic>> piecesDuBrouillon(dynamic rooms) {
  final liste = rooms is List ? rooms : (rooms == null ? const [] : [rooms]);
  return [
    for (final r in liste)
      if (r is String && r.trim().isNotEmpty)
        {'label': r.trim(), 'summary': '', 'metiers': const <String>[]}
      else if (r is Map)
        {
          'label': texteChamp(r['label'] ?? r['name'] ?? r['nom']),
          'summary': texteChamp(r['summary'] ?? r['resume']),
          'metiers': [
            for (final m in (r['metiers'] is List ? r['metiers'] as List : const [])) texteChamp(m)
          ].where((x) => x.isNotEmpty).toList(),
        },
  ];
}

/// Photos du brouillon (data URL), sans doublon avec [autres].
List<String> photosFusionnees(dynamic brouillon, List<String> autres) {
  final sortie = <String>[
    for (final p in (brouillon is List ? brouillon : const [])) if (p is String && p.isNotEmpty) p,
  ];
  for (final p in autres) {
    if (!sortie.contains(p)) sortie.add(p);
  }
  return sortie.take(8).toList();
}

/// Réponses envoyées à l'analyse et publiées : sans les photos (envoyées
/// une seule fois à part, audit A6).
Map<String, dynamic> reponsesSansPhotos(Map<String, dynamic> reponses) => {
      for (final e in reponses.entries)
        if (e.key != 'photos' && !e.key.startsWith('_')) e.key: e.value,
    };

/// Lignes du panneau « Votre projet se remplit » (`projet` de l'évènement
/// done du site) : libellé et valeur, « à préciser » si vide. Jamais de prix.
List<(String, String)> lignesProjet(Map<String, dynamic>? projet) {
  final p = projet ?? const {};
  final photos = (p['photos'] as num?)?.toInt() ?? 0;
  final travaux = texteChamp(p['travaux'] is List ? (p['travaux'] as List).join(' · ') : p['travaux']);
  String ou(String v) => v.isEmpty ? 'à préciser' : v;
  return [
    ('Pièce', ou(texteChamp(p['piece']))),
    ('Travaux', ou(travaux.isNotEmpty ? travaux : texteChamp(p['metier']))),
    ('Votre budget', ou(texteChamp(p['budget']))),
    ('Photos', photos > 0 ? '$photos ajoutée${photos > 1 ? 's' : ''}' : 'à préciser'),
    ('Accès', ou(texteChamp(p['acces']))),
    // Le délai, seulement s'il a été dit (jamais demandé, décision B10).
    ('Quand', ou(texteChamp(p['quand']))),
    ('Ville', ou(texteChamp(p['ville']))),
  ];
}

/// Une proposition de Koji du panneau (une hypothèse, maquette PRO-13.5) :
/// champ, libellé et valeur proposée, à accepter ou retirer.
typedef PropositionKoji = ({String cle, String libelle, String valeur});

/// Propositions de Koji (`projet.propositions` de l'évènement done, F1).
List<PropositionKoji> propositionsProjet(Map<String, dynamic>? projet) => [
      for (final p in (projet?['propositions'] is List
          ? projet!['propositions'] as List
          : const []))
        if (p is Map && texteChamp(p['cle']).isNotEmpty)
          (
            cle: texteChamp(p['cle']),
            libelle: texteChamp(p['libelle']),
            valeur: texteChamp(p['valeur']),
          ),
    ];

/// « Ajouts de dernière minute » du brouillon (`complements`) : élément et
/// précision, quelle que soit leur forme (audit D1).
List<({String item, String precision})> complementsDuBrouillon(dynamic c) {
  final liste = c is List ? c : (c == null ? const [] : [c]);
  return [
    for (final x in liste)
      if (x is String && x.trim().isNotEmpty)
        (item: x.trim(), precision: '')
      else if (x is Map && texteChamp(x['item'] ?? x['element'] ?? x['label']).isNotEmpty)
        (
          item: texteChamp(x['item'] ?? x['element'] ?? x['label']),
          precision: texteChamp(x['precision'] ?? x['detail']),
        ),
  ];
}

/// « Étape N sur 6 » (`projet.etape` de l'évènement done, audit F3) ; au
/// premier tour, étape 1.
({int numero, int total, String libelle}) etapeProjet(
    Map<String, dynamic>? projet) {
  final e = projet?['etape'];
  if (e is Map) {
    final total = (e['total'] as num?)?.toInt() ?? 6;
    final numero = ((e['numero'] as num?)?.toInt() ?? 1).clamp(1, total);
    final libelle = texteChamp(e['libelle']);
    return (
      numero: numero,
      total: total,
      libelle: libelle.isEmpty ? 'vos travaux' : libelle,
    );
  }
  return (numero: 1, total: 6, libelle: 'vos travaux');
}

/// Conversation d'un brouillon repris (`historique` du serveur, audit E2) :
/// (rôle, texte), tours lisibles seulement.
List<(String, String)> toursHistorique(dynamic historique) => [
      for (final t in (historique is List ? historique : const []))
        if (t is Map &&
            (t['role'] == 'user' || t['role'] == 'assistant') &&
            t['text'] is String &&
            (t['text'] as String).trim().isNotEmpty)
          ('${t['role']}', (t['text'] as String).trim()),
    ];
