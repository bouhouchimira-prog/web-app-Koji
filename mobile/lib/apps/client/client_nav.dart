import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/features/auth/provider/auth_provider.dart';

const _routes = {
  'accueil': '/client-home',
  'messages': '/client/messages',
  'paiements': '/client/paiements',
  'profil': '/client/profil',
  'parametres': '/client/parametres',
  'aide': '/client/aide',
};

/// « Paiements » (maquette CLI-02) : l'onglet de la barre du bas, route
/// '/client/paiements' (ClientPaiementsScreen). Faux : onglet masqué.
const paiementsPret = true;

/// Onglets du téléphone, dans l'ordre de la barre du bas (maquette `.cl-tb`) ;
/// seules ces pages l'affichent. Le « + » central n'est pas un onglet : il
/// ouvre un nouveau projet. La tablette a la même barre (revue du 30 nov.).
const clientTabPaths = [
  '/client-home',
  '/client/messages',
  if (paiementsPret) '/client/paiements',
  '/client/profil',
];

/// Onglet allumé dans la barre du bas pour [location] : l'onglet lui-même,
/// ou celui d'où l'on vient (Paramètres et Aide depuis Profil, Notifications
/// depuis Projets, maquettes CLI-04 et CLI-06). Nul : page plein écran.
String? clientOngletDe(String location) {
  if (clientTabPaths.contains(location)) return location;
  return switch (location) {
    '/client/parametres' || '/client/aide' => '/client/profil',
    '/client/notifications' => '/client-home',
    _ => null,
  };
}

/// Client pages are reached with `go`: each one is a top-level destination.
Future<void> openClientNav(
    BuildContext context, WidgetRef ref, String id) async {
  final router = GoRouter.of(context);
  if (id == 'deconnexion') {
    // Les deux sessions se ferment (T-55) : celle du site d'abord.
    await ref.read(kojiWebApiClientProvider).logout();
    await ref.read(authProvider.notifier).signOut();
    router.go('/login');
    return;
  }
  final route = _routes[id];
  if (route != null) router.go(route);
}

/// « + » et « Nouveau projet » : la demande se publie sur le site, il faut y
/// être connecté.
void ouvrirNouveauProjet(BuildContext context, WidgetRef ref) {
  final connecte = ref.read(kojiWebApiClientProvider).isLoggedIn;
  context.push(
      connecte ? '/client/marketplace/new' : '/client/marketplace/login');
}
