import 'dart:convert';
import 'dart:io';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

// « Ajouter à mon agenda » (audit du 1er déc., messagerie ligne 28) : la
// visite confirmée au format iCalendar (RFC 5545), comme lib/agenda-ics.js
// du site (mêmes règles). Le fichier est proposé au partage : le téléphone
// l'ouvre dans son agenda.

String _deux(int n) => n.toString().padLeft(2, '0');

/// Date UTC au format iCalendar : 20261204T130000Z ; '' si illisible.
String dateIcs(String iso) {
  final d = DateTime.tryParse(iso)?.toUtc();
  if (d == null) return '';
  return '${d.year}${_deux(d.month)}${_deux(d.day)}T${_deux(d.hour)}${_deux(d.minute)}${_deux(d.second)}Z';
}

/// Texte échappé (antislash, point-virgule, virgule, retours à la ligne).
String texteIcs(String s) => s
    .replaceAll(r'\', r'\\')
    .replaceAll(';', r'\;')
    .replaceAll(',', r'\,')
    .replaceAll(RegExp(r'\r?\n'), r'\n');

// Lignes de 75 octets au plus, suite précédée d'une espace.
String _plier(String ligne) {
  final morceaux = <String>[];
  var courant = '';
  for (final c in ligne.runes.map(String.fromCharCode)) {
    if (utf8.encode(courant + c).length > (morceaux.isEmpty ? 75 : 74)) {
      morceaux.add(courant);
      courant = c;
    } else {
      courant += c;
    }
  }
  morceaux.add(courant);
  return morceaux.join('\r\n ');
}

/// Fichier .ics d'une visite ; '' si la date est illisible.
String visiteIcs({
  required String debut,
  String uid = '',
  int dureeMin = 60,
  String titre = 'Visite',
  String lieu = '',
  String description = '',
  DateTime? maintenant,
}) {
  final d = dateIcs(debut);
  if (d.isEmpty) return '';
  final fin = dateIcs(DateTime.parse(debut).toUtc().add(Duration(minutes: dureeMin < 15 ? 60 : dureeMin)).toIso8601String());
  final lignes = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Koji//Visite//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:${texteIcs(uid.isEmpty ? 'visite-$d' : uid)}@getkoji.io',
    'DTSTAMP:${dateIcs((maintenant ?? DateTime.now()).toUtc().toIso8601String())}',
    'DTSTART:$d',
    'DTEND:$fin',
    'SUMMARY:${texteIcs(titre)}',
    if (lieu.isNotEmpty) 'LOCATION:${texteIcs(lieu)}',
    if (description.isNotEmpty) 'DESCRIPTION:${texteIcs(description)}',
    'BEGIN:VALARM',
    'TRIGGER:-PT1H',
    'ACTION:DISPLAY',
    'DESCRIPTION:${texteIcs(titre)}',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return '${lignes.map(_plier).join('\r\n')}\r\n';
}

/// « visite-2026-12-04.ics ».
String nomFichierIcs(String debut) {
  final d = DateTime.tryParse(debut)?.toUtc();
  return d == null ? 'visite.ics' : 'visite-${d.year}-${_deux(d.month)}-${_deux(d.day)}.ics';
}

/// Visites confirmées et à venir d'un fil : la proposition dont la réponse
/// est « accepted ». [{ id, rdvDate }]
List<Map<String, String>> visitesConfirmees(List<Map<String, dynamic>> messages, DateTime maintenant) {
  final acceptees = {
    for (final m in messages)
      if (m['kind'] == 'rdv_response' && m['rdvStatus'] == 'accepted') '${m['respondsToId']}',
  };
  return [
    for (final m in messages)
      if (m['kind'] == 'rdv_proposal' && acceptees.contains('${m['id']}'))
        if (DateTime.tryParse('${m['rdvDate'] ?? ''}') case final d? when d.isAfter(maintenant)) {'id': '${m['id']}', 'rdvDate': '${m['rdvDate']}'},
  ];
}

/// Propose le fichier .ics au partage (l'agenda du téléphone l'ouvre).
/// Remplacé dans les tests.
final ajouterAgendaProvider = Provider<Future<void> Function(String contenu, String nom)>(
  (ref) => (contenu, nom) async {
    final dossier = await getTemporaryDirectory();
    final fichier = File('${dossier.path}/$nom');
    await fichier.writeAsString(contenu);
    await Share.shareXFiles([XFile(fichier.path, mimeType: 'text/calendar')]);
  },
);
