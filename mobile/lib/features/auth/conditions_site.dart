import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:koji/app/koji_web_api_client.dart';

// Conditions du particulier : l'app applique celles du site (décision du
// 5 déc. 2026). Le site est la seule source (lib/consentement-inscription.js,
// servie par /api/conditions-particulier) : version des textes, liens des
// deux pages et information RGPD. L'app les lit au démarrage et les affiche
// partout où elle demande l'accord ; la copie intégrée ci-dessous ne sert
// que sans réseau, et l'app dit alors au site quelle version elle a montrée.

/// Information RGPD courte, sous la case : copie intégrée du texte du site
/// (INFORMATION_RGPD de lib/consentement-inscription.js).
const informationRgpd =
    'Koji utilise votre nom et votre adresse e-mail pour créer votre espace, '
    'transmettre vos demandes aux entreprises que vous choisissez et suivre '
    'vos projets. Vos données sont gardées tant que votre compte existe et '
    'effacées sous 30 jours après une demande de suppression ; les devis '
    "signés et les factures restent chez l'entreprise pendant la durée "
    'légale. Vous pouvez les consulter, les corriger, les télécharger ou les '
    'supprimer depuis Paramètres › Mes données, ou en écrivant à '
    'contact@getkoji.io.';

class ConditionsSite {
  const ConditionsSite({
    required this.version,
    required this.lienConditions,
    required this.lienConfidentialite,
    required this.information,
  });

  /// Date de la version des textes (VERSION_CONDITIONS du site).
  final String version;

  /// Chemins des pages sur le site (« /legal/… »).
  final String lienConditions;
  final String lienConfidentialite;
  final String information;

  /// Copie intégrée à l'app, utilisée tant que le site n'a pas répondu.
  static const integrees = ConditionsSite(
    version: '2026-12-02',
    lienConditions: '/legal/conditions-particuliers',
    lienConfidentialite: '/legal/confidentialite',
    information: informationRgpd,
  );

  /// Conditions à afficher : celles du site dès qu'elles sont lues.
  static ConditionsSite courantes = integrees;

  /// Réponse de /api/conditions-particulier (ou `conditions` de
  /// /api/client/consentement). Nul si elle est incomplète : on garde alors
  /// les conditions déjà connues. Seuls des chemins « /legal/… » du site
  /// sont acceptés comme liens.
  static ConditionsSite? depuisJson(dynamic json) {
    if (json is! Map) return null;
    String texte(String cle) => json[cle] is String ? (json[cle] as String).trim() : '';
    bool pageLegale(String chemin) =>
        chemin.startsWith('/legal/') && !chemin.contains('//') && !chemin.contains('..');
    final version = texte('version');
    final conditions = texte('lienConditions');
    final confidentialite = texte('lienConfidentialite');
    final information = texte('information');
    if (!RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(version) ||
        !pageLegale(conditions) ||
        !pageLegale(confidentialite) ||
        information.isEmpty) {
      return null;
    }
    return ConditionsSite(
      version: version,
      lienConditions: conditions,
      lienConfidentialite: confidentialite,
      information: information,
    );
  }
}

const _delai = Duration(seconds: 3);

/// Lit les conditions du site (au démarrage de l'app Koji). Ne lève jamais :
/// sans réseau, la copie intégrée reste.
Future<void> chargerConditionsSite(KojiWebApiClient web) async {
  try {
    final lues = ConditionsSite.depuisJson(
        await web.get('/api/conditions-particulier').timeout(_delai));
    if (lues != null) ConditionsSite.courantes = lues;
  } catch (e) {
    debugPrint('Conditions du site non lues : $e');
  }
}

/// Le compte de l'espace ouvert doit-il encore accepter les conditions ?
/// (compte sans accord enregistré : /api/client/consentement). Met à jour
/// les conditions affichées. Faux sans session, sans réseau ou en cas
/// d'erreur : la question reviendra à la prochaine ouverture, l'app ne se
/// bloque pas.
Future<bool> accordRequis(KojiWebApiClient web) async {
  if (!web.isLoggedIn) return false;
  try {
    final r = await web.get('/api/client/consentement').timeout(_delai);
    if (r is! Map) return false;
    final lues = ConditionsSite.depuisJson(r['conditions']);
    if (lues != null) ConditionsSite.courantes = lues;
    return r['requis'] == true;
  } catch (e) {
    debugPrint('Accord aux conditions non vérifié : $e');
    return false;
  }
}

/// Enregistre l'accord donné dans l'app, avec la version montrée.
Future<void> enregistrerAccord(KojiWebApiClient web) async {
  await web.postJson('/api/client/consentement', {
    'consentement': true,
    'version': ConditionsSite.courantes.version,
    'depuis': 'app',
  });
}
