import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/marketplace/marketplace_login_screen.dart';

// « Se connecter » (/client/connexion) : « Mot de passe oublié ? » comme la
// page /forgot-password?type=particulier du site. Le site est simulé.

const _neutre = "Si ce compte existe, un e-mail de réinitialisation vient d'être envoyé.";

Widget _app(KojiWebApiClient api) {
  final router = GoRouter(
    initialLocation: '/client/connexion',
    routes: [
      GoRoute(path: '/client/connexion', builder: (_, __) => const MarketplaceLoginScreen()),
      GoRoute(path: '/client-home', builder: (_, __) => const Scaffold(body: Text('accueil'))),
    ],
  );
  return ProviderScope(
    overrides: [kojiWebApiClientProvider.overrideWithValue(api)],
    child: MaterialApp.router(theme: KojiTheme.light(), routerConfig: router),
  );
}

void main() {
  testWidgets('mot de passe oublié : même appel que le site, message neutre, retour',
      (tester) async {
    final envois = <Map<String, dynamic>>[];
    final api = KojiWebApiClient(httpClient: MockClient((r) async {
      expect(r.url.path, '/api/auth/forgot-password');
      expect(r.headers['cookie'], isNull);
      envois.add(jsonDecode(r.body) as Map<String, dynamic>);
      return http.Response(jsonEncode({'message': _neutre}), 200,
          headers: {'content-type': 'application/json; charset=utf-8'});
    }));
    await tester.pumpWidget(_app(api));
    await tester.pumpAndSettle();

    // L'e-mail tapé pour se connecter est repris.
    await tester.enterText(find.byType(TextField).first, 'karine@exemple.fr');
    await tester.tap(find.text('Mot de passe oublié ?'));
    await tester.pumpAndSettle();
    expect(find.text('Mot de passe oublié'), findsWidgets);
    expect(find.text('Entrez votre email pour recevoir un lien de réinitialisation.'), findsOneWidget);
    expect(find.text('karine@exemple.fr'), findsOneWidget);

    await tester.tap(find.text('Envoyer le lien'));
    await tester.pumpAndSettle();
    expect(envois, [
      {'email': 'karine@exemple.fr', 'accountType': 'particulier'},
    ]);
    expect(find.text(_neutre), findsOneWidget);
    expect(find.textContaining('nouveau mot de passe sur le site Koji'), findsOneWidget);

    await tester.tap(find.text('Retour à la connexion'));
    await tester.pumpAndSettle();
    expect(find.text('Se connecter'), findsWidgets);
    expect(find.text('Mot de passe oublié ?'), findsOneWidget);
  });

  testWidgets('identifiant non e-mail non repris ; bouton inactif sans e-mail ; panne affichée',
      (tester) async {
    final api = KojiWebApiClient(httpClient: MockClient((r) async => http.Response('', 500)));
    await tester.pumpWidget(_app(api));
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField).first, 'KJ-4821');
    await tester.tap(find.text('Mot de passe oublié ?'));
    await tester.pumpAndSettle();
    expect(find.text('KJ-4821'), findsNothing);
    var bouton = tester.widget<InkWell>(find.ancestor(of: find.text('Envoyer le lien'), matching: find.byType(InkWell)).first);
    expect(bouton.onTap, isNull);

    await tester.enterText(find.byType(TextField).first, 'karine@exemple.fr');
    await tester.pumpAndSettle();
    await tester.tap(find.text('Envoyer le lien'));
    await tester.pumpAndSettle();
    expect(find.text('Une erreur est survenue. Réessayez.'), findsOneWidget);
    expect(find.text(_neutre), findsNothing);
  });
}
