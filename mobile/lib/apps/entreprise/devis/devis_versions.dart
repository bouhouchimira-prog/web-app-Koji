import 'package:intl/intl.dart';

import 'package:koji/apps/entreprise/devis/devis_guide.dart' show euros, montant;
import 'package:koji/apps/entreprise/devis/devis_suivi.dart' show quandParis;

// Versions du devis (maquette PRO-03.6) : port de lib/devis-versions.js,
// mêmes exemples dans test/devis_versions_test.dart.

double _arrondi(num n) => (n * 100).round() / 100;
String _s(dynamic v) => v == null ? '' : '$v';
double _n(dynamic v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;
String _cle(Map l) => _s(l['id']).isNotEmpty ? _s(l['id']) : '${_s(l['room'])}|${_s(l['label'])}';

class EcartLigne {
  const EcartLigne({
    required this.kind,
    required this.label,
    this.labelAvant = '',
    this.lot = '',
    this.avant,
    this.apres,
    required this.ecart,
    required this.ecartTtc,
  });

  /// del, mod, add.
  final String kind;
  final String label;
  final String labelAvant;
  final String lot;
  final double? avant;
  final double? apres;
  final double ecart;
  final double ecartTtc;
}

class EcartsVersions {
  const EcartsVersions({required this.lignes, required this.identiques, required this.totalHt, required this.totalTtc});
  final List<EcartLigne> lignes;
  final int identiques;

  /// (avant, après, écart).
  final (double, double, double) totalHt;
  final (double, double, double) totalTtc;
}

EcartsVersions ecartsVersions(Map avant, Map apres, {num tauxTva = 0}) {
  List<Map> lignesDe(Map v) => ((v['lines'] as List?) ?? const []).whereType<Map>().toList();
  final lAvant = {for (final l in lignesDe(avant)) _cle(l): l};
  final lApres = {for (final l in lignesDe(apres)) _cle(l): l};
  final retirees = <EcartLigne>[];
  final modifiees = <EcartLigne>[];
  final ajoutees = <EcartLigne>[];
  var identiques = 0;
  double ttc(double e) => _arrondi(e * (1 + tauxTva / 100));
  lApres.forEach((k, l) {
    final old = lAvant[k];
    final ht = _arrondi(_n(l['totalHt']));
    if (old == null) {
      ajoutees.add(EcartLigne(kind: 'add', label: _s(l['label']), lot: _s(l['room']), apres: ht, ecart: ht, ecartTtc: ttc(ht)));
    } else if (_s(old['label']) != _s(l['label']) ||
        (_n(old['quantity']) - _n(l['quantity'])).abs() > 0.005 ||
        (_n(old['totalHt']) - _n(l['totalHt'])).abs() > 0.005) {
      final e = _arrondi(_n(l['totalHt']) - _n(old['totalHt']));
      modifiees.add(EcartLigne(
        kind: 'mod',
        label: _s(l['label']),
        labelAvant: _s(old['label']) != _s(l['label']) ? _s(old['label']) : '',
        lot: _s(l['room']),
        avant: _arrondi(_n(old['totalHt'])),
        apres: ht,
        ecart: e,
        ecartTtc: ttc(e),
      ));
    } else {
      identiques++;
    }
  });
  lAvant.forEach((k, l) {
    if (!lApres.containsKey(k)) {
      final e = _arrondi(-_n(l['totalHt']));
      retirees.add(EcartLigne(kind: 'del', label: _s(l['label']), lot: _s(l['room']), avant: _arrondi(_n(l['totalHt'])), ecart: e, ecartTtc: ttc(e)));
    }
  });
  (double, double, double) tot(String k) =>
      (_arrondi(_n(avant[k])), _arrondi(_n(apres[k])), _arrondi(_n(apres[k]) - _n(avant[k])));
  return EcartsVersions(lignes: [...retirees, ...modifiees, ...ajoutees], identiques: identiques, totalHt: tot('totalHt'), totalTtc: tot('totalTtc'));
}

String resumeEcarts(EcartsVersions e) {
  final n = e.lignes.length;
  if (n == 0) return e.identiques > 0 ? 'Aucune ligne modifiée · les ${e.identiques} lignes sont identiques' : 'Aucune ligne modifiée';
  final concernees = '$n ligne${n > 1 ? 's' : ''} concernée${n > 1 ? 's' : ''}';
  if (e.identiques == 0) return concernees;
  return '$concernees · ${e.identiques > 1 ? 'les ${e.identiques} autres sont identiques' : "l'autre est identique"}';
}

String libelleEcart(String kind) => switch (kind) { 'del' => 'Retiré', 'mod' => 'Modifié', 'add' => 'Ajouté', _ => '' };

/// « + 181,20 », « − 396,00 », « — ».
String signe(num? n) {
  if (n == null) return '—';
  final v = _arrondi(n);
  if (v == 0) return '0,00';
  return '${v > 0 ? '+' : '−'} ${montant(v.abs())}';
}

String _court(String jour) {
  final d = DateTime.tryParse(jour.length >= 10 ? jour.substring(0, 10) : jour);
  return d == null ? '' : DateFormat('d MMM', 'fr_FR').format(d);
}

/// Numéro d'une version (« 002 » → 2), 1 par défaut.
int numeroVersion(Map? v) => int.tryParse(_s(v?['number'])) ?? 1;

/// Message proposé au client avec la nouvelle version.
String messageVersion({String client = '', int numero = 2, EcartsVersions? ecarts, num totalTtc = 0}) {
  final changes = (ecarts?.lignes ?? const <EcartLigne>[])
      .map((l) => '« ${l.label} » ${l.kind == 'del' ? 'retiré' : l.kind == 'add' ? 'ajouté' : 'modifié'}')
      .toList();
  final reste = changes.length - 3;
  final liste = changes.length > 3
      ? '${changes.take(3).join(', ')} et $reste autre${reste > 1 ? 's' : ''} changement${reste > 1 ? 's' : ''}'
      : changes.length > 1
          ? '${changes.sublist(0, changes.length - 1).join(', ')} et ${changes.last}'
          : changes.isNotEmpty
              ? changes.first
              : '';
  return [
    'Bonjour${client.isNotEmpty ? ' $client' : ''}, voici la version $numero du devis${liste.isNotEmpty ? ' : $liste' : ''}.',
    'Le total passe à ${euros(totalTtc)} TTC.',
    if (numero > 1) 'La version ${numero - 1} reste consultable mais ne peut plus être signée.',
  ].join(' ');
}

/// Ce qui se met à jour seul avec la nouvelle version.
String noteMiseAJour({int numero = 2, String numeroDevis = '', num acompteTtc = 0, String finValidite = ''}) {
  final parts = [
    if (acompteTtc > 0) 'acompte prévu (${euros(acompteTtc)} TTC)',
    'liste des fournitures',
    finValidite.isNotEmpty ? 'validité (${_court(finValidite)})' : 'validité',
  ];
  return 'Mis à jour avec la version $numero : ${parts.join(', ')}.${numeroDevis.isNotEmpty ? ' Numéro $numeroDevis conservé.' : ''}';
}

class EvenementDevis {
  const EvenementDevis(this.le, this.label, this.quand);
  final String le;
  final String label;

  /// « 26 oct., 18 h 10 » (heure de Paris).
  final String quand;
}

/// Historique : versions envoyées, vue, relances, messages du client,
/// signature, dans l'ordre.
List<EvenementDevis> historiqueDevis(Map q, {List<Map> messages = const []}) {
  final ev = <(String, String)>[];
  final versions = ((q['versions'] as List?) ?? const []).whereType<Map>().toList();
  for (final v in versions) {
    ev.add((_s(v['sentAt']), 'Version ${numeroVersion(v)} envoyée'));
  }
  if (versions.isEmpty && _s(q['sentAt']).isNotEmpty) {
    ev.add((_s(q['sentAt']), 'Version ${int.tryParse(_s(q['versionNumber'])) ?? 1} envoyée'));
  }
  if (_s(q['viewedAt']).isNotEmpty) ev.add((_s(q['viewedAt']), 'Vue par le client'));
  for (final r in ((q['relances'] as List?) ?? const []).whereType<Map>()) {
    ev.add((_s(r['le']), 'Relancé'));
  }
  for (final m in messages.where((m) => m['entreprise'] != true)) {
    final auteur = _s(m['auteur']).isNotEmpty ? _s(m['auteur']) : _s(q['client']).isNotEmpty ? _s(q['client']) : 'la cliente';
    ev.add((_s(m['le']), 'Message de $auteur'));
  }
  if (_s(q['signedAt']).isNotEmpty) ev.add((_s(q['signedAt']), 'Signé'));
  final tries = ev.where((e) => e.$1.isNotEmpty).toList()..sort((a, b) => a.$1.compareTo(b.$1));
  return [for (final e in tries) EvenementDevis(e.$1, e.$2, quandParis(e.$1))];
}
