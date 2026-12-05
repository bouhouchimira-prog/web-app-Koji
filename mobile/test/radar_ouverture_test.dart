import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:koji/app/koji_app_config.dart';
import 'package:koji/apps/entreprise/pro_home/pro_home_data.dart' show RadarOffre, proKojiWebProvider, proRadarProvider;
import 'package:koji/apps/entreprise/radar/pro_radar_liste.dart';
import 'package:koji/design/koji_theme.dart';

// Accès au Radar avant l'ouverture publique (lib/radar-ouverture.js côté
// site) : bandeau « accès pionnier », ou « le Radar ouvre le … » sans lien
// d'achat. Rien ne part sur le réseau.

RadarOffre _offre(String id) => RadarOffre(data: {
      'id': id,
      'description': 'Rénovation de la salle de bain',
      'metier': 'Plomberie',
      'address': '75010 Paris',
      'jetons': 3,
      'places': {'prises': 1, 'max': 3},
      'createdAt': '2026-12-01T08:00:00Z',
    });

Future<void> _pump(WidgetTester tester, Map<String, dynamic> ouverture, List<RadarOffre> offres) async {
  tester.view.physicalSize = const Size(430, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ProviderScope(
    overrides: [
      proRadarProvider.overrideWith((ref) async {
        ref.read(proKojiWebProvider).ouverture = ouverture;
        return offres;
      }),
    ],
    child: MaterialApp(theme: KojiTheme.light(KojiAppKind.entreprise), home: const ProRadarListeScreen()),
  ));
  await tester.pumpAndSettle();
}

void main() {
  setUp(() {
    KojiAppConfig.use(KojiAppKind.entreprise);
    SharedPreferences.setMockInitialValues({});
  });

  test('date d\'ouverture : le jour de Paris, quel que soit le fuseau', () {
    expect(jourOuvertureRadar('2027-01-14T23:00:00.000Z'), '15 janvier 2027');
    expect(jourOuvertureRadar('2027-06-30T22:00:00.000Z'), '1 juillet 2027');
    expect(jourOuvertureRadar(''), '');
  });

  testWidgets('pionnier avant l\'ouverture : bandeau et chantiers', (tester) async {
    await _pump(tester, {'ouvert': false, 'acces': true, 'anticipe': true, 'le': '2027-01-14T23:00:00.000Z'}, [_offre('a')]);
    expect(find.textContaining('Accès pionnier'), findsOneWidget);
    expect(find.textContaining('15 janvier 2027'), findsOneWidget);
    expect(find.text('Rénovation de la salle de bain'), findsOneWidget);
  });

  testWidgets('entreprise non pionnière avant l\'ouverture : date, sans lien d\'achat', (tester) async {
    await _pump(tester, {'ouvert': false, 'acces': false, 'anticipe': false, 'le': '2027-01-14T23:00:00.000Z'}, []);
    expect(find.text('Le Radar ouvre le 15 janvier 2027'), findsOneWidget);
    expect(find.textContaining('réservés aux pionniers'), findsOneWidget);
    expect(find.text('Aucun chantier dans votre zone'), findsNothing);
    expect(find.textContaining('€'), findsNothing);
    expect(find.textContaining('abonn'), findsNothing);
  });

  testWidgets('Radar ouvert : aucun bandeau', (tester) async {
    await _pump(tester, {'ouvert': true, 'acces': true, 'anticipe': false, 'le': ''}, [_offre('a')]);
    expect(find.textContaining('Accès pionnier'), findsNothing);
    expect(find.textContaining('Le Radar ouvre'), findsNothing);
  });
}
