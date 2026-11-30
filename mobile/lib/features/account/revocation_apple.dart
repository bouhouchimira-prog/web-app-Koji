import 'dart:io' show Platform;

import 'package:flutter/foundation.dart';
import 'package:sign_in_with_apple/sign_in_with_apple.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'package:koji/app/koji_app_config.dart';

// Révocation de « Se connecter avec Apple » à la suppression du compte
// (exigence d'Apple, revue du 30 nov. 2026). Si le compte a été ouvert avec
// Apple, la fenêtre Apple s'affiche une dernière fois pour obtenir un code à
// usage unique ; le site l'échange auprès d'Apple et révoque l'accès
// (lib/apple-revocation.js). Si la personne ferme la fenêtre, la demande de
// suppression part quand même.

/// Le compte connecté a-t-il été ouvert avec Apple ?
bool compteOuvertAvecApple(User? user) {
  if (user == null) return false;
  if (user.appMetadata['provider'] == 'apple') return true;
  final fournisseurs = user.appMetadata['providers'];
  if (fournisseurs is List && fournisseurs.contains('apple')) return true;
  return (user.identities ?? const []).any((i) => i.provider == 'apple');
}

/// Champs à joindre à /api/account/deletion-request ({} si rien à révoquer).
Future<Map<String, String>> champsRevocationApple() async {
  if (kIsWeb || !Platform.isIOS) return const {};
  User? user;
  try {
    user = Supabase.instance.client.auth.currentUser;
  } catch (_) {
    return const {};
  }
  if (!compteOuvertAvecApple(user)) return const {};
  try {
    final c = await SignInWithApple.getAppleIDCredential(scopes: const []);
    return {
      'appleAuthorizationCode': c.authorizationCode,
      'appleClientId': KojiAppConfig.isPro ? 'com.koji.pro' : 'com.koji.client',
    };
  } catch (_) {
    return const {};
  }
}
