import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/features/auth/conditions_site.dart';

// Un seul compte pour Koji (T-55, 30 nov. 2026). L'app se connecte avec
// Supabase ; les projets, messages, devis et notifications sont dans
// l'espace Koji du site (session koji_portal_session). Après chaque
// connexion, et au démarrage si besoin, l'app ouvre l'espace du site qui
// correspond à son compte (route /api/auth/particulier-depuis-app). Les
// écrans lisent la session du site quand ils s'affichent : le lien se fait
// AVANT d'aller sur l'accueil.

/// La session du site dure 30 jours sans prolongation (lib/portal-session.js) :
/// une session de l'app est renouvelée quand il lui reste moins que ça.
const margeRenouvellementSite = Duration(days: 7);

/// Que faire de la session du site, selon le moment et à qui elle appartient.
/// [proprietaire] = compte de l'app qui l'a ouverte (null si elle vient de
/// « Retrouver mon projet » ou d'une connexion par mot de passe).
/// [echeance] = fin de validité lue dans le jeton (null : inconnue).
({bool oublier, bool relier}) decisionLienSite({
  required bool apresConnexion,
  required bool sessionSite,
  required String? proprietaire,
  required String compteApp,
  DateTime? echeance,
  DateTime? maintenant,
}) {
  // Juste après une connexion : on repart de zéro, la session présente
  // appartenait peut-être à la personne précédente sur ce téléphone.
  if (apresConnexion) return (oublier: sessionSite, relier: true);
  if (!sessionSite) return (oublier: false, relier: true);
  // Session ouverte par un autre compte de l'app : jamais héritée.
  if (proprietaire != null && proprietaire != compteApp) return (oublier: true, relier: true);
  // Audit du 1er déc. 2026 (n° 31) : avant, une session expirée restait
  // gardée et l'accueil affichait en boucle « Impossible de charger vos
  // projets » à partir du 31e jour.
  final t = (maintenant ?? DateTime.now()).toUtc();
  if (echeance != null && !echeance.isAfter(t)) return (oublier: true, relier: true);
  // Bientôt expirée et ouverte par ce compte : renouvelée à l'avance. Si le
  // réseau manque, l'ancienne reste (encore valable).
  if (echeance != null &&
      proprietaire == compteApp &&
      echeance.difference(t) < margeRenouvellementSite) {
    return (oublier: false, relier: true);
  }
  // Sinon on la garde, y compris un espace retrouvé par code.
  return (oublier: false, relier: false);
}

/// Session de l'app à présenter au site : celle de Supabase, rafraîchie si
/// son jeton d'accès (1 heure) a expiré, par exemple après une longue pause
/// en arrière-plan. Null sans session.
typedef SessionApp = ({String accessToken, String userId});

Future<SessionApp?> sessionAppValide() async {
  final auth = Supabase.instance.client.auth;
  var session = auth.currentSession;
  if (session == null) return null;
  if (session.isExpired) {
    try {
      session = (await auth.refreshSession()).session;
    } catch (e) {
      debugPrint("Session de l'app non rafraîchie : $e");
      return null;
    }
  }
  if (session == null) return null;
  return (accessToken: session.accessToken, userId: session.user.id);
}

/// Message du site quand le compte est suspendu par l'équipe (403 de
/// /api/auth/particulier-depuis-app, MESSAGE_SUSPENDU de lib/moderation.js),
/// sinon nul (audit du 1er déc. 2026, n° 34).
/// Renvoyé par [relierCompteSite] quand l'espace du site reste à créer et
/// attend l'accord aux conditions (après Google ou Apple, lot E).
const lienConsentementRequis = 'consentement_requis';

String? messageSuspension(Object erreur) {
  if (erreur is! KojiWebApiException || erreur.statusCode != 403) return null;
  return erreur.message.toLowerCase().contains('suspendu') ? erreur.message : null;
}

/// Ouvre l'espace Koji du site pour le compte connecté dans l'app. Ne lève
/// jamais : sans réseau, l'app s'ouvre et l'écran « Retrouver mon projet »
/// reste disponible. Renvoie le message de suspension si le compte est
/// suspendu (l'appelant l'affiche et ferme la session), sinon nul.
Future<String?> relierCompteSite(
  KojiWebApiClient web, {
  required bool apresConnexion,
  bool consentement = false,
  Future<SessionApp?> Function() sessionApp = sessionAppValide,
}) async {
  final session = await sessionApp();
  if (session == null) return null;
  final d = decisionLienSite(
    apresConnexion: apresConnexion,
    sessionSite: web.isLoggedIn,
    proprietaire: web.compteAppRelie,
    compteApp: session.userId,
    echeance: web.echeanceSession,
  );
  if (d.oublier) await web.logout();
  if (!d.relier) return null;
  try {
    await web
        .sessionDepuisApp(
            accessToken: session.accessToken,
            appUserId: session.userId,
            consentement: consentement,
            // Version des conditions que l'app a montrées.
            versionConditions:
                consentement ? ConditionsSite.courantes.version : null)
        .timeout(const Duration(seconds: 10));
  } catch (e) {
    debugPrint('Espace Koji non ouvert : $e');
    if (e is KojiWebApiException && e.code == lienConsentementRequis) {
      return lienConsentementRequis;
    }
    return messageSuspension(e);
  }
  return null;
}

/// Le site a répondu 401 en cours d'usage : sa session a expiré (ou a été
/// refusée). Si l'app est connectée, on oublie le cookie et on rouvre
/// l'espace du site avec la session de l'app, sans rien demander. Renvoie
/// true si une nouvelle session est ouverte (l'appel est alors rejoué une
/// fois par [KojiWebApiClient]). Sans session de l'app, la session du site
/// reste telle quelle : elle a pu être ouverte par « Retrouver mon projet ».
Future<bool> renouvelerSessionSite(
  KojiWebApiClient web, {
  Future<SessionApp?> Function() sessionApp = sessionAppValide,
}) async {
  final session = await sessionApp();
  if (session == null) return false;
  await web.logout(serveur: false);
  try {
    await web
        .sessionDepuisApp(accessToken: session.accessToken, appUserId: session.userId)
        .timeout(const Duration(seconds: 10));
    return true;
  } catch (e) {
    debugPrint('Espace Koji non rouvert : $e');
    return false;
  }
}

/// Branché une fois au démarrage de l'app Koji.
void brancherRenouvellementSite(KojiWebApiClient web) {
  web.renouvelerSession = () => renouvelerSessionSite(web);
}

/// À la déconnexion de l'app, la session du site se ferme aussi : la
/// personne suivante sur ce téléphone ne voit jamais les projets de la
/// précédente.
StreamSubscription<AuthState> fermerSiteALaDeconnexion(KojiWebApiClient web) =>
    Supabase.instance.client.auth.onAuthStateChange.listen((e) {
      if (e.event == AuthChangeEvent.signedOut) unawaited(web.logout());
    });
