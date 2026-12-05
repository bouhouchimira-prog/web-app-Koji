import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_secure_storage_platform_interface/flutter_secure_storage_platform_interface.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/features/auth/conditions_site.dart';
import 'package:koji/features/auth/regles_connexion.dart';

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

const _duSite = {
  'version': '2027-01-15',
  'lienConditions': '/legal/conditions-particuliers-v2',
  'lienConfidentialite': '/legal/confidentialite',
  'libelle': "J'accepte les conditions.",
  'information': 'Texte du site, version de janvier.',
};

// Décision du 5 déc. 2026 : l'app applique les conditions du site, et tout
// compte sans accord enregistré le donne à l'ouverture.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late _FauxStockage stockage;

  setUp(() {
    stockage = _FauxStockage();
    FlutterSecureStoragePlatform.instance = stockage;
    ConditionsSite.courantes = ConditionsSite.integrees;
  });
  tearDown(() => ConditionsSite.courantes = ConditionsSite.integrees);

  /// Client du site avec une session déjà ouverte.
  Future<KojiWebApiClient> connecte(MockClientHandler site) async {
    stockage.donnees['koji_web_portal_cookie'] = 'jeton';
    final web = KojiWebApiClient(
        httpClient: MockClient(site), storage: const FlutterSecureStorage());
    await web.restoreSession();
    return web;
  }

  group('conditions lues sur le site', () {
    test('la réponse du site remplace la copie intégrée', () async {
      final web = KojiWebApiClient(
        httpClient: MockClient((r) async {
          expect(r.url.path, '/api/conditions-particulier');
          return http.Response(jsonEncode(_duSite), 200,
              headers: {'content-type': 'application/json; charset=utf-8'});
        }),
        storage: const FlutterSecureStorage(),
      );
      await chargerConditionsSite(web);
      expect(ConditionsSite.courantes.version, '2027-01-15');
      expect(ConditionsSite.courantes.lienConditions,
          '/legal/conditions-particuliers-v2');
      expect(ConditionsSite.courantes.information,
          'Texte du site, version de janvier.');
    });

    test('sans réseau ou réponse incomplète : la copie intégrée reste', () async {
      final panne = KojiWebApiClient(
        httpClient: MockClient((r) async => throw http.ClientException('hors ligne')),
        storage: const FlutterSecureStorage(),
      );
      await chargerConditionsSite(panne);
      expect(ConditionsSite.courantes, same(ConditionsSite.integrees));

      expect(ConditionsSite.depuisJson({..._duSite, 'information': ''}), isNull);
      expect(ConditionsSite.depuisJson({..._duSite, 'version': 'v2'}), isNull);
      expect(ConditionsSite.depuisJson('texte'), isNull);
    });

    test('un lien qui ne mène pas à une page légale du site est refusé', () {
      for (final lien in [
        'https://ailleurs.example/legal/x',
        '//ailleurs.example/legal/x',
        '/client/profil',
        '/legal/../api/x',
      ]) {
        expect(ConditionsSite.depuisJson({..._duSite, 'lienConditions': lien}),
            isNull,
            reason: lien);
      }
    });
  });

  group('accord d\'un compte déjà ouvert', () {
    test('compte sans accord : requis, et les conditions affichées sont celles du site', () async {
      final web = await connecte((r) async {
        expect(r.url.path, '/api/client/consentement');
        expect(r.headers['Cookie'], 'koji_portal_session=jeton');
        return http.Response(
            jsonEncode({'requis': true, 'conditions': _duSite}), 200,
            headers: {'content-type': 'application/json; charset=utf-8'});
      });
      expect(await accordRequis(web), isTrue);
      expect(ConditionsSite.courantes.version, '2027-01-15');
    });

    test('accord déjà donné, pas de session ou site en panne : rien à demander', () async {
      final ok = await connecte((r) async =>
          http.Response(jsonEncode({'requis': false, 'conditions': _duSite}), 200));
      expect(await accordRequis(ok), isFalse);

      final panne = await connecte((r) async => http.Response('{"error":"Erreur serveur."}', 500));
      expect(await accordRequis(panne), isFalse);

      var appels = 0;
      final sansSession = KojiWebApiClient(
        httpClient: MockClient((r) async {
          appels++;
          return http.Response('{}', 200);
        }),
        storage: const FlutterSecureStorage(),
      );
      expect(await accordRequis(sansSession), isFalse);
      expect(appels, 0);
    });

    test("l'accord part au site avec la version montrée", () async {
      ConditionsSite.courantes = ConditionsSite.depuisJson(_duSite)!;
      final corps = <dynamic>[];
      final web = await connecte((r) async {
        corps.add(jsonDecode(r.body));
        return http.Response('{"requis":false}', 200);
      });
      await enregistrerAccord(web);
      expect(corps, [
        {'consentement': true, 'version': '2027-01-15', 'depuis': 'app'},
      ]);
    });

    Future<({bool? resultat, List<String> appels})> ouvrir(
      WidgetTester tester, {
      required bool requis,
      required String bouton,
      bool cocher = false,
    }) async {
      final appels = <String>[];
      final web = await connecte((r) async {
        appels.add('${r.method} ${r.url.path}');
        return r.method == 'GET'
            ? http.Response(jsonEncode({'requis': requis, 'conditions': _duSite}), 200,
                headers: {'content-type': 'application/json; charset=utf-8'})
            : http.Response('{"requis":false}', 200);
      });
      bool? resultat;
      await tester.pumpWidget(MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () async => resultat = await exigerAccord(context, web),
            child: const Text('ouvrir'),
          ),
        ),
      ));
      await tester.tap(find.text('ouvrir'));
      await tester.pumpAndSettle();
      if (requis) {
        expect(find.text('Conditions de Koji'), findsOneWidget);
        expect(find.text('Texte du site, version de janvier.'), findsOneWidget);
        if (cocher) {
          await tester.tap(find.byType(Checkbox));
          await tester.pump();
        }
        await tester.tap(find.text(bouton));
        await tester.pumpAndSettle();
      }
      return (resultat: resultat, appels: appels);
    }

    testWidgets('accepté : enregistré, on continue', (tester) async {
      final r = await tester.runAsync(() => ouvrir(tester,
          requis: true, bouton: 'Accepter et continuer', cocher: true));
      expect(r!.resultat, isTrue);
      expect(r.appels, ['GET /api/client/consentement', 'POST /api/client/consentement']);
    });

    testWidgets('la case n\'est jamais pré-cochée : sans elle, le bouton ne fait rien', (tester) async {
      final r = await tester.runAsync(() => ouvrir(tester,
          requis: true, bouton: 'Accepter et continuer'));
      expect(r!.resultat, isNull);
      expect(find.text('Conditions de Koji'), findsOneWidget);
      expect(r.appels, ['GET /api/client/consentement']);
    });

    testWidgets('refusé : rien n\'est enregistré, l\'appelant ferme la session', (tester) async {
      final r = await tester.runAsync(
          () => ouvrir(tester, requis: true, bouton: 'Me déconnecter'));
      expect(r!.resultat, isFalse);
      expect(r.appels, ['GET /api/client/consentement']);
    });

    testWidgets('rien à demander : aucune fenêtre', (tester) async {
      final r = await tester.runAsync(
          () => ouvrir(tester, requis: false, bouton: ''));
      expect(r!.resultat, isTrue);
      expect(find.text('Conditions de Koji'), findsNothing);
    });
  });
}
