import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'package:koji/app/koji_web_api_config.dart';
import 'package:koji/core/firebase_options.dart';
import 'package:koji/core/notification_service.dart';
import 'package:koji/core/supabase_config.dart';

/// Background message handler — must be a top-level function.
@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  await Firebase.initializeApp(options: KojiFirebaseOptions.currentPlatform);
  debugPrint('Background message: ${message.messageId}');
}

/// DELETE /api/push/register : retire [deviceToken] du compte de
/// [accessToken]. Renvoie true si le site l'a fait. Ne lève jamais.
Future<bool> retirerJetonPush({
  required http.Client client,
  required String baseUrl,
  required String? deviceToken,
  required String? accessToken,
  Duration delai = const Duration(seconds: 5),
}) async {
  if (deviceToken == null || deviceToken.isEmpty || accessToken == null || accessToken.isEmpty) {
    return false;
  }
  try {
    final response = await client
        .delete(
          Uri.parse('$baseUrl/api/push/register'),
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer $accessToken',
          },
          body: jsonEncode({'deviceToken': deviceToken}),
        )
        .timeout(delai);
    if (response.statusCode >= 300) {
      debugPrint('Push unregister failed: ${response.statusCode} ${response.body}');
      return false;
    }
    return true;
  } catch (e) {
    debugPrint('Push unregister error: $e');
    return false;
  }
}

/// Service for remote push notifications (FCM).
///
/// Setup required before use:
/// 1. Add `google-services.json` (Android) and `GoogleService-Info.plist` (iOS)
///    to the project.
/// 2. Configure APNs key/certificate in Firebase Console.
/// 3. Call [PushNotificationService.initialize] at app startup (after
///    Firebase.initializeApp()).
class PushNotificationService {
  PushNotificationService._();
  static final PushNotificationService instance = PushNotificationService._();

  String? _token;
  bool _started = false;
  final _ouvertes = StreamController<Map<String, dynamic>>.broadcast();
  Map<String, dynamic>? _auDemarrage;

  String? get token => _token;

  /// Données (`{type, lien}`) d'une notification touchée pendant que l'app
  /// tournait (en arrière-plan ou ouverte) : l'app ouvre l'écran voulu.
  Stream<Map<String, dynamic>> get notificationsOuvertes => _ouvertes.stream;

  /// Données de la notification qui a lancé l'app, une seule fois (lues
  /// par l'écran de démarrage).
  Map<String, dynamic>? prendreNotificationDeDemarrage() {
    final d = _auDemarrage;
    _auDemarrage = null;
    return d;
  }

  void _ouvrir(Map<String, dynamic> data) {
    if (data.isNotEmpty) _ouvertes.add(data);
  }

  /// Initialize FCM, request permission, listen to foreground messages and
  /// register the device token with the backend once the user is signed in.
  Future<String?> initialize() async {
    if (_started) return _token;
    _started = true;
    try {
      await Firebase.initializeApp(options: KojiFirebaseOptions.currentPlatform);
      FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);

      // Notification touchée : app lancée par elle, ou ramenée au premier
      // plan. Lu avant la demande d'autorisation (l'écran de démarrage le
      // consulte).
      final initiale = await FirebaseMessaging.instance.getInitialMessage();
      if (initiale != null && initiale.data.isNotEmpty) {
        _auDemarrage = Map<String, dynamic>.from(initiale.data);
      }
      FirebaseMessaging.onMessageOpenedApp
          .listen((message) => _ouvrir(Map<String, dynamic>.from(message.data)));
      // Notification locale affichée app ouverte (ci-dessous), touchée.
      NotificationService.instance.surToucheNotificationPush = (payload) {
        try {
          final data = jsonDecode(payload);
          if (data is Map) _ouvrir(Map<String, dynamic>.from(data));
        } catch (_) {}
      };

      final settings = await FirebaseMessaging.instance.requestPermission(
        alert: true,
        badge: true,
        sound: true,
      );

      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        debugPrint('Push permission denied');
        return null;
      }

      _token = await FirebaseMessaging.instance.getToken();
      debugPrint('FCM token: $_token');

      // Refresh du token : on re-enregistre cote backend.
      FirebaseMessaging.instance.onTokenRefresh.listen((newToken) {
        _token = newToken;
        registerToken();
      });

      // Message recu pendant que l'app est ouverte : notification locale.
      FirebaseMessaging.onMessage.listen((message) {
        final notification = message.notification;
        if (notification != null) {
          NotificationService.instance.notifyPush(
            title: notification.title ?? 'Koji',
            body: notification.body ?? '',
            payload: message.data.isEmpty ? null : jsonEncode(message.data),
          );
        }
      });

      // Enregistre le token des qu'une session existe (login inclus).
      SupabaseConfig.client.auth.onAuthStateChange.listen((event) {
        if (event.session != null) registerToken();
      });
      if (SupabaseConfig.client.auth.currentSession != null) {
        await registerToken();
      }

      return _token;
    } catch (e) {
      debugPrint('Push init error: $e');
      return null;
    }
  }

  /// Déconnexion (audit du 1er déc. 2026, n° 28) : ce téléphone ne reçoit
  /// plus les notifications du compte qui se déconnecte. À appeler AVANT de
  /// fermer la session Supabase (le site la vérifie). Ne lève jamais et
  /// n'attend pas plus de quelques secondes : sans réseau, la déconnexion
  /// se fait quand même, et le site retire ce jeton de l'ancien compte dès
  /// que quelqu'un d'autre se connecte sur le téléphone.
  Future<void> desinscrireToken() async {
    final token = _token;
    if (token == null) return;
    try {
      final auth = SupabaseConfig.client.auth;
      var session = auth.currentSession;
      if (session != null && session.isExpired) {
        session = (await auth.refreshSession().timeout(const Duration(seconds: 5))).session;
      }
      if (session == null) return;
      final client = http.Client();
      try {
        await retirerJetonPush(
          client: client,
          baseUrl: KojiWebApiConfig.baseUrl,
          deviceToken: token,
          accessToken: session.accessToken,
        );
      } finally {
        client.close();
      }
    } catch (e) {
      debugPrint('Push unregister error: $e');
    }
  }

  /// Enregistre le token courant aupres de /api/push/register (session
  /// Supabase de l'utilisateur connecte). Sans effet si pas de session.
  Future<void> registerToken() async {
    final token = _token;
    final session = SupabaseConfig.client.auth.currentSession;
    if (token == null || session == null) return;
    try {
      final platform = Platform.isAndroid
          ? 'android'
          : Platform.isIOS
              ? 'ios'
              : 'web';
      final response = await http.post(
        Uri.parse('${KojiWebApiConfig.baseUrl}/api/push/register'),
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ${session.accessToken}',
        },
        body: jsonEncode({'deviceToken': token, 'platform': platform}),
      );
      if (response.statusCode >= 300) {
        debugPrint('Push register failed: ${response.statusCode} ${response.body}');
      }
    } catch (e) {
      debugPrint('Push register error: $e');
    }
  }
}
