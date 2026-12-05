import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_secure_storage_platform_interface/flutter_secure_storage_platform_interface.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/lien_compte_site.dart';

/// Stockage sécurisé en mémoire (jamais le vrai trousseau du téléphone).
class _FauxStockage extends FlutterSecureStoragePlatform {
  final Map<String, String> donnees = {};

  @override
  Future<void> write({required String key, required String? value, required Map<String, String> options}) async {
    if (value == null) {
      donnees.remove(key);
    } else {
      donnees[key] = value;
    }
  }

  @override
  Future<String?> read({required String key, required Map<String, String> options}) async => donnees[key];

  @override
  Future<void> delete({required String key, required Map<String, String> options}) async => donnees.remove(key);

  @override
  Future<bool> containsKey({required String key, required Map<String, String> options}) async =>
      donnees.containsKey(key);

  @override
  Future<void> deleteAll({required Map<String, String> options}) async => donnees.clear();

  @override
  Future<Map<String, String>> readAll({required Map<String, String> options}) async => Map.of(donnees);
}

/// Jeton de session du site, au format de lib/portal-session.js.
String jetonSite(String compte, DateTime echeance) =>
    base64Url.encode(utf8.encode('$compte.${echeance.millisecondsSinceEpoch}.signature')).replaceAll('=', '');

http.Response sessionOuverte(String jeton) => http.Response(
      jsonEncode({'kind': 'client', 'account': {'id': 'client-1', 'name': 'Sophie Martin'}}),
      200,
      headers: {'set-cookie': 'koji_portal_session=$jeton; Path=/; HttpOnly'},
    );

// T-55 : un seul compte pour Koji. Quand l'app ouvre-t-elle (ou ferme-t-elle)
// l'espace Koji du site ?
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late _FauxStockage stockage;
  setUp(() {
    stockage = _FauxStockage();
    FlutterSecureStoragePlatform.instance = stockage;
  });

  ({bool oublier, bool relier}) d({required bool apres, required bool site, String? proprio, DateTime? echeance}) =>
      decisionLienSite(
        apresConnexion: apres,
        sessionSite: site,
        proprietaire: proprio,
        compteApp: 'sb-1',
        echeance: echeance,
        maintenant: DateTime.utc(2026, 12, 1, 10),
      );

  test("juste après une connexion : on repart de zéro et on ouvre l'espace du compte", () {
    expect(d(apres: true, site: true, proprio: 'sb-precedent'), (oublier: true, relier: true));
    expect(d(apres: true, site: true, proprio: null), (oublier: true, relier: true),
        reason: "une session laissée par la personne précédente n'est jamais gardée");
    expect(d(apres: true, site: false), (oublier: false, relier: true));
  });

  test("au démarrage : on ouvre l'espace s'il n'y en a pas", () {
    expect(d(apres: false, site: false), (oublier: false, relier: true));
  });

  test("au démarrage : on garde l'espace du même compte, ou celui retrouvé par code", () {
    expect(d(apres: false, site: true, proprio: 'sb-1'), (oublier: false, relier: false));
    expect(d(apres: false, site: true, proprio: null), (oublier: false, relier: false));
    expect(d(apres: false, site: true, proprio: 'sb-1', echeance: DateTime.utc(2026, 12, 20)),
        (oublier: false, relier: false));
  });

  test("au démarrage : jamais l'espace d'un autre compte de l'app", () {
    expect(d(apres: false, site: true, proprio: 'sb-2'), (oublier: true, relier: true));
  });

  group('session du site au-delà de 30 jours (audit du 1er déc., n° 31)', () {
    test("expirée : oubliée et rouverte, même si elle venait d'un code", () {
      final hier = DateTime.utc(2026, 11, 30);
      expect(d(apres: false, site: true, proprio: 'sb-1', echeance: hier), (oublier: true, relier: true));
      expect(d(apres: false, site: true, proprio: null, echeance: hier), (oublier: true, relier: true));
    });

    test("moins de 7 jours devant elle : renouvelée à l'avance, l'ancienne gardée en attendant", () {
      expect(d(apres: false, site: true, proprio: 'sb-1', echeance: DateTime.utc(2026, 12, 4)),
          (oublier: false, relier: true));
    });

    test("un espace retrouvé par code n'est pas remplacé tant qu'il est valable", () {
      expect(d(apres: false, site: true, proprio: null, echeance: DateTime.utc(2026, 12, 4)),
          (oublier: false, relier: false));
    });

    test("jeton illisible : échéance inconnue, comportement d'avant", () {
      expect(echeanceJetonPortail('pas-un-jeton'), isNull);
      expect(echeanceJetonPortail(null), isNull);
      expect(echeanceJetonPortail(jetonSite('client-1', DateTime.utc(2026, 12, 31))), DateTime.utc(2026, 12, 31));
    });
  });

  group('relierCompteSite et renouvelerSessionSite (faux site, fausse session)', () {
    Future<SessionApp?> connecte() async => (accessToken: 'jeton-app', userId: 'sb-1');
    Future<SessionApp?> deconnecte() async => null;

    test('au démarrage, une session du site expirée est remplacée', () async {
      final ancien = jetonSite('client-1', DateTime.now().toUtc().subtract(const Duration(days: 1)));
      final neuf = jetonSite('client-1', DateTime.now().toUtc().add(const Duration(days: 30)));
      stockage.donnees
        ..['koji_web_portal_cookie'] = ancien
        ..['koji_web_portal_app_user'] = 'sb-1';
      final appels = <String>[];
      final web = KojiWebApiClient(
        httpClient: MockClient((r) async {
          appels.add('${r.method} ${r.url.path} ${r.headers['Authorization'] ?? ''}');
          return sessionOuverte(neuf);
        }),
        storage: const FlutterSecureStorage(),
      );
      await web.restoreSession();
      await relierCompteSite(web, apresConnexion: false, sessionApp: connecte);
      expect(appels, ['POST /api/auth/particulier-depuis-app Bearer jeton-app']);
      expect(stockage.donnees['koji_web_portal_cookie'], neuf);
      expect(web.compteAppRelie, 'sb-1');
    });

    // Panne du 5 déc. 2026 : le site reconnaît une app d'avant le lot E à
    // l'absence du champ ; cette app l'envoie donc toujours.
    test("le champ consentement est toujours envoyé, vrai ou faux", () async {
      final neuf = jetonSite('client-1', DateTime.now().toUtc().add(const Duration(days: 30)));
      final corps = <String>[];
      final web = KojiWebApiClient(
        httpClient: MockClient((r) async {
          if (r.url.path != '/api/auth/particulier-depuis-app') return http.Response('{}', 200);
          corps.add(r.body);
          return sessionOuverte(neuf);
        }),
        storage: const FlutterSecureStorage(),
      );
      await relierCompteSite(web, apresConnexion: true, sessionApp: connecte);
      await relierCompteSite(web, apresConnexion: true, consentement: true, sessionApp: connecte);
      expect(corps.map(jsonDecode), [
        {'consentement': false},
        // Avec l'accord, la version des conditions montrées (celles du site).
        {'consentement': true, 'version': '2026-12-02'},
      ]);
    });

    test("401 en cours d'usage : la session est rouverte sans rien demander et l'appel rejoué", () async {
      final neuf = jetonSite('client-1', DateTime.now().toUtc().add(const Duration(days: 30)));
      stockage.donnees['koji_web_portal_cookie'] = 'perime';
      final cookies = <String?>[];
      final web = KojiWebApiClient(
        httpClient: MockClient((r) async {
          if (r.url.path == '/api/auth/particulier-depuis-app') return sessionOuverte(neuf);
          cookies.add(r.headers['Cookie']);
          return r.headers['Cookie'] == 'koji_portal_session=$neuf'
              ? http.Response(jsonEncode({'projets': []}), 200)
              : http.Response(jsonEncode({'error': 'Session expirée.'}), 401);
        }),
        storage: const FlutterSecureStorage(),
      );
      await web.restoreSession();
      web.renouvelerSession = () => renouvelerSessionSite(web, sessionApp: connecte);
      final r = await web.get('/api/chantier-offres');
      expect(r, {'projets': []});
      expect(cookies, ['koji_portal_session=perime', 'koji_portal_session=$neuf']);
    });

    test("sans session de l'app : rien n'est touché, le 401 remonte", () async {
      stockage.donnees['koji_web_portal_cookie'] = 'trouve-par-code';
      final web = KojiWebApiClient(
        httpClient: MockClient((_) async => http.Response(jsonEncode({'error': 'Session expirée.'}), 401)),
        storage: const FlutterSecureStorage(),
      );
      await web.restoreSession();
      expect(await renouvelerSessionSite(web, sessionApp: deconnecte), isFalse);
      expect(web.isLoggedIn, isTrue);
    });

    test('compte suspendu ou site injoignable : pas de session, pas de boucle', () async {
      stockage.donnees['koji_web_portal_cookie'] = 'perime';
      var liens = 0;
      final web = KojiWebApiClient(
        httpClient: MockClient((r) async {
          if (r.url.path == '/api/auth/particulier-depuis-app') {
            liens++;
            return http.Response(jsonEncode({'error': 'Ce compte est suspendu.'}), 403);
          }
          return http.Response(jsonEncode({'error': 'Session expirée.'}), 401);
        }),
        storage: const FlutterSecureStorage(),
      );
      await web.restoreSession();
      web.renouvelerSession = () => renouvelerSessionSite(web, sessionApp: connecte);
      await expectLater(web.get('/api/chantier-offres'),
          throwsA(isA<KojiWebApiException>().having((e) => e.statusCode, 'statut', 401)));
      expect(liens, 1);
      expect(web.isLoggedIn, isFalse, reason: 'le cookie périmé est oublié');
    });
  });
}
