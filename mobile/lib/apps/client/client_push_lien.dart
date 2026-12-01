import 'package:koji/apps/client/client_chantier_widgets.dart';

/// Écran de l'app Koji qu'ouvre une notification du téléphone touchée.
///
/// Le site joint à chaque push `{type, lien}` : `lien` est l'adresse de
/// l'espace Koji Client (lib/notifications-particulier-envoi.js,
/// `donneesPush`), la même que le bouton du détail de la notification.
/// Les adresses qui existent telles quelles dans l'app sont gardées ; un
/// devis ou chantier du site (`/client/chantier/{id}?onglet=…`) devient
/// `/client/devis/{id}` ; sinon la liste des notifications.
String routeClientDuPush(Map<String, dynamic> data) {
  final lien = (data['lien'] is String ? data['lien'] as String : '').trim();
  final uri = Uri.tryParse(lien);
  // Lien interne seulement, jamais une adresse venue d'ailleurs.
  if (uri == null || uri.hasScheme || !lien.startsWith('/client')) {
    return '/client/notifications';
  }
  final morceaux = uri.pathSegments.where((m) => m.isNotEmpty).toList();
  if (morceaux.length == 1) return '/client-home';
  final rubrique = morceaux[1];
  if (rubrique == 'messages' && morceaux.length == 2) return lien;
  if (rubrique == 'paiements' && morceaux.length == 2) {
    return '/client/paiements';
  }
  if ((rubrique == 'projet' || rubrique == 'urgence') &&
      morceaux.length == 3) {
    return '/client/$rubrique/${Uri.encodeComponent(morceaux[2])}';
  }
  return routeAppDuLienSite(lien) ?? '/client/notifications';
}
