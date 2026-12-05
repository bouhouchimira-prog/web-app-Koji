import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'package:koji/apps/client/client_router.dart';
import 'package:koji/design/hors_ligne.dart';

import 'client_charte_support.dart';

// Lot F (audit du 1er déc. 2026, outils du particulier) : bandeau hors
// ligne de Koji Client (n° 66) et page introuvable (n° 65).

class _SansReseau implements Connectivity {
  @override
  Future<List<ConnectivityResult>> checkConnectivity() async =>
      [ConnectivityResult.none];

  @override
  Stream<List<ConnectivityResult>> get onConnectivityChanged =>
      const Stream.empty();

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  setUpAll(chargerPolicesClient);

  testWidgets('hors ligne : le bandeau de Koji Client, saisies gardées',
      (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(MaterialApp(
      home: BandeauHorsLigne(
        connectivity: _SansReseau(),
        texte: texteHorsLigneClient,
        child: const Scaffold(body: Text('Mes projets')),
      ),
    ));
    await tester.pumpAndSettle();
    expect(find.text(texteHorsLigneClient), findsOneWidget);
    expect(find.text('Mes projets'), findsOneWidget);
    expect(texteHorsLigneClient, contains('reste à'));
  });

  testWidgets('route inconnue : « Cette page n’existe plus », retour aux projets',
      (tester) async {
    cadreTelephone(tester);
    final router = GoRouter(
      initialLocation: '/client/inconnue',
      errorBuilder: (_, __) => const ClientPageIntrouvable(),
      routes: [
        GoRoute(
            path: '/client-home',
            builder: (_, __) => const Scaffold(body: Text('→ accueil'))),
      ],
    );
    await tester.pumpWidget(MaterialApp.router(routerConfig: router));
    await tester.pumpAndSettle();
    expect(find.text("Cette page n'existe plus."), findsOneWidget);
    await tester.tap(find.text('Retour à mes projets'));
    await tester.pumpAndSettle();
    expect(find.text('→ accueil'), findsOneWidget);
  });
}
