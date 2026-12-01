import 'package:koji/features/koji/koji_assistant.dart' show routeApp;

/// Écran de Koji Pro qu'ouvre une notification du téléphone touchée.
///
/// Le site joint à chaque push `{type, lien}` : `lien` est l'adresse du site
/// (`/marketplace/{id}`, `/messages?fil=…`, `/kojipage/demandes?id=…`…).
/// Celles qui existent dans l'app s'ouvrent (même table que les boutons des
/// notifications, [routeApp]) ; sinon le centre des notifications. Lien
/// interne seulement, jamais une adresse venue d'ailleurs.
String routeProDuPush(Map<String, dynamic> data) {
  final lien = (data['lien'] is String ? data['lien'] as String : '').trim();
  final uri = Uri.tryParse(lien);
  if (uri == null || uri.hasScheme || !lien.startsWith('/')) {
    return '/notifications';
  }
  return routeApp(lien) ?? '/notifications';
}
