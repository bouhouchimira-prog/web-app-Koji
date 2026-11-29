import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:koji/app/koji_pro_api.dart';

import 'calendar_event_model.dart';

// Compagnons d'un événement du calendrier (T-54, 30 nov. 2026) : ceux de la
// page Équipe, lus et enregistrés par l'API du site (/api/equipe,
// /api/calendar-events), comme sur le site. L'ancienne liaison
// `calendar_event_workers` pointe vers une autre liste d'ouvriers : elle n'est
// plus utilisée pour les nouveaux choix, seulement affichée pour les anciens
// événements qui n'ont qu'elle.

final compagnonsEvenementProvider =
    Provider<CompagnonsEvenementRepository>((ref) => CompagnonsEvenementRepository(ref.watch(kojiProApiProvider)));

/// Un compagnon de la page Équipe, au format attendu par le choix du
/// formulaire (`id`, `first_name`, `last_name`, `profession`).
Map<String, dynamic> compagnonPourChoix(Map<dynamic, dynamic> c) => {
      'id': '${c['id'] ?? ''}',
      'first_name': '${c['nom'] ?? 'Compagnon'}',
      'last_name': '',
      'profession': '${c['metier'] ?? ''}',
    };

/// Les compagnons d'un événement renvoyés par /api/calendar-events.
List<CalendarEventWorker> compagnonsDeLEvenement(Map<dynamic, dynamic>? evenement) {
  if (evenement == null) return const [];
  final id = '${evenement['id'] ?? ''}';
  final liste = evenement['workers'];
  if (liste is! List) return const [];
  return [
    for (final w in liste.whereType<Map>())
      CalendarEventWorker(
        id: '$id-${w['id']}',
        eventId: id,
        workerId: '${w['id'] ?? ''}',
        isChef: w['chef'] == true,
        firstName: '${w['nom'] ?? 'Compagnon'}',
        profession: '${w['metier'] ?? ''}',
      ),
  ];
}

class CompagnonsEvenementRepository {
  CompagnonsEvenementRepository(this._api);
  final KojiProApi _api;

  /// Les compagnons actifs de la page Équipe.
  Future<List<Map<String, dynamic>>> equipe() async {
    final r = await _api.get('/api/equipe');
    final liste = r['equipe'];
    if (liste is! List) return const [];
    return [for (final c in liste.whereType<Map>()) compagnonPourChoix(c)];
  }

  /// Les compagnons enregistrés pour cet événement.
  Future<List<CalendarEventWorker>> duEvenement(String eventId) async {
    final r = await _api.get('/api/calendar-events');
    final liste = r['calendarEvents'];
    if (liste is! List) return const [];
    final e = liste.whereType<Map>().where((x) => '${x['id']}' == eventId).firstOrNull;
    return compagnonsDeLEvenement(e);
  }

  /// Remplace les compagnons de l'événement (liste vide : aucun).
  Future<void> enregistrer(String eventId, List<String> workerIds, {String? chefId}) =>
      _api.patch('/api/calendar-events', {'id': eventId, 'workerIds': workerIds, 'chefWorkerId': chefId ?? ''});
}
