import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'package:koji/app/koji_web_api_client.dart';

// Un seul compte pour Koji (T-55, 30 nov. 2026). L'app se connecte avec
// Supabase ; les projets, messages, devis et notifications sont dans
// l'espace Koji du site (session koji_portal_session). Après chaque
// connexion, et au démarrage si besoin, l'app ouvre l'espace du site qui
// correspond à son compte (route /api/auth/particulier-depuis-app). Les
// écrans lisent la session du site quand ils s'affichent : le lien se fait
// AVANT d'aller sur l'accueil.

/// Que faire de la session du site, selon le moment et à qui elle appartient.
/// [proprietaire] = compte de l'app qui l'a ouverte (null si elle vient de
/// « Retrouver mon projet » ou d'une connexion par mot de passe).
({bool oublier, bool relier}) decisionLienSite({
  required bool apresConnexion,
  required bool sessionSite,
  required String? proprietaire,
  required String compteApp,
}) {
  // Juste après une connexion : on repart de zéro, la session présente
  // appartenait peut-être à la personne précédente sur ce téléphone.
  if (apresConnexion) return (oublier: sessionSite, relier: true);
  if (!sessionSite) return (oublier: false, relier: true);
  // Session ouverte par un autre compte de l'app : jamais héritée.
  if (proprietaire != null && proprietaire != compteApp) return (oublier: true, relier: true);
  // Sinon on la garde, y compris un espace retrouvé par code.
  return (oublier: false, relier: false);
}

/// Ouvre l'espace Koji du site pour le compte connecté dans l'app. Ne lève
/// jamais : sans réseau, l'app s'ouvre et l'écran « Retrouver mon projet »
/// reste disponible.
Future<void> relierCompteSite(KojiWebApiClient web, {required bool apresConnexion}) async {
  final session = Supabase.instance.client.auth.currentSession;
  if (session == null) return;
  final d = decisionLienSite(
    apresConnexion: apresConnexion,
    sessionSite: web.isLoggedIn,
    proprietaire: web.compteAppRelie,
    compteApp: session.user.id,
  );
  if (d.oublier) await web.logout();
  if (!d.relier) return;
  try {
    await web
        .sessionDepuisApp(accessToken: session.accessToken, appUserId: session.user.id)
        .timeout(const Duration(seconds: 10));
  } catch (e) {
    debugPrint('Espace Koji non ouvert : $e');
  }
}

/// À la déconnexion de l'app, la session du site se ferme aussi : la
/// personne suivante sur ce téléphone ne voit jamais les projets de la
/// précédente.
StreamSubscription<AuthState> fermerSiteALaDeconnexion(KojiWebApiClient web) =>
    Supabase.instance.client.auth.onAuthStateChange.listen((e) {
      if (e.event == AuthChangeEvent.signedOut) unawaited(web.logout());
    });
