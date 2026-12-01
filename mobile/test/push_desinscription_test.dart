import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:koji/app/koji_app_config.dart';
import 'package:koji/features/notifications/push_service.dart';

// Audit du 1er déc. 2026 : déconnexion de l'app (n° 28) et carte « Utilisez
// Koji Pro » (n° 25).
void main() {
  group('retirerJetonPush', () {
    test('retire le jeton du compte connecté, avec sa session', () async {
      late http.Request vue;
      final ok = await retirerJetonPush(
        client: MockClient((r) async {
          vue = r;
          return http.Response(jsonEncode({'success': true}), 200);
        }),
        baseUrl: 'https://getkoji.io',
        deviceToken: 'fcm-123',
        accessToken: 'jeton-app',
      );
      expect(ok, isTrue);
      expect(vue.method, 'DELETE');
      expect(vue.url.toString(), 'https://getkoji.io/api/push/register');
      expect(vue.headers['Authorization'], 'Bearer jeton-app');
      expect(jsonDecode(vue.body), {'deviceToken': 'fcm-123'});
    });

    test("sans jeton ou sans session : aucun appel", () async {
      var appels = 0;
      final client = MockClient((_) async {
        appels++;
        return http.Response('{}', 200);
      });
      expect(await retirerJetonPush(client: client, baseUrl: 'x', deviceToken: null, accessToken: 'a'), isFalse);
      expect(await retirerJetonPush(client: client, baseUrl: 'x', deviceToken: 't', accessToken: null), isFalse);
      expect(await retirerJetonPush(client: client, baseUrl: 'x', deviceToken: '', accessToken: 'a'), isFalse);
      expect(appels, 0);
    });

    test("refus, panne ou réseau trop lent : la déconnexion continue (jamais d'erreur)", () async {
      expect(
        await retirerJetonPush(
          client: MockClient((_) async => http.Response('{"error":"Session expirée."}', 401)),
          baseUrl: 'https://getkoji.io',
          deviceToken: 't',
          accessToken: 'a',
        ),
        isFalse,
      );
      expect(
        await retirerJetonPush(
          client: MockClient((_) async => throw http.ClientException('hors ligne')),
          baseUrl: 'https://getkoji.io',
          deviceToken: 't',
          accessToken: 'a',
        ),
        isFalse,
      );
      expect(
        await retirerJetonPush(
          client: MockClient((_) async {
            await Future<void>.delayed(const Duration(milliseconds: 200));
            return http.Response('{}', 200);
          }),
          baseUrl: 'https://getkoji.io',
          deviceToken: 't',
          accessToken: 'a',
          delai: const Duration(milliseconds: 20),
        ),
        isFalse,
      );
    });
  });

  test("« Utilisez Koji Pro » mène au site par défaut (avant : aucun lien au build)", () {
    KojiAppConfig.use(KojiAppKind.client);
    expect(KojiAppConfig.otherAppUrl, 'https://getkoji.io/entreprise');
    KojiAppConfig.use(KojiAppKind.entreprise);
    expect(KojiAppConfig.otherAppUrl, 'https://getkoji.io/particulier');
  });
}
