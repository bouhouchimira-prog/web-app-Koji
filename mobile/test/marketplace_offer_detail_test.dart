import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/marketplace/marketplace_offer_detail_screen.dart';
import 'package:koji/features/marketplace/providers/marketplace_providers.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

import 'client_charte_support.dart';

// Fiche d'une demande côté client (app Koji) : mention « traduit du … » sous
// un message traduit, et adresse exacte demandée quand le particulier
// propose une visite sur une demande publiée avec la ville seule. Dépôt du
// site simulé, rien ne part sur le réseau.

Map<String, dynamic> _offre({String adresse = ''}) => {
      'id': 'radar-17',
      'status': 'Publiee',
      'metier': 'Salle de bain',
      'description': 'Salle de bain, Paris 10e',
      'address': adresse,
      'city': 'Paris',
      'postalCode': '75010',
    };

final _messages = <Map<String, dynamic>>[
  {
    'id': 'm1',
    'entrepriseUserId': 'ent-abl',
    'entrepriseSnapshot': {'raisonSociale': 'ABL Expert Renov'},
    'senderType': 'entreprise',
    'kind': 'text',
    'message': 'Je peux passer mardi.',
    'traduction': {'langue': 'portugais', 'original': 'Posso passar terça.', 'sens': 'ltr'},
    'createdAt': '2026-11-30T09:00:00',
  },
];

Widget _ecran(DepotSimule depot, {String adresse = ''}) => ProviderScope(
      overrides: [
        kojiWebApiClientProvider.overrideWithValue(ApiConnectee()),
        marketplaceRepositoryProvider.overrideWithValue(depot),
        marketplaceOfferDetailProvider('radar-17')
            .overrideWith((ref) async => _offre(adresse: adresse)),
        marketplaceOfferPositionsProvider('radar-17')
            .overrideWith((ref) async => const []),
        marketplaceOfferMessagesProvider('radar-17')
            .overrideWith((ref) async => _messages),
        marketplaceOfferPaiementsProvider('radar-17')
            .overrideWith((ref) async => const []),
      ],
      child: MaterialApp(
        theme: KojiTheme.light(),
        home: const MarketplaceOfferDetailScreen(offerId: 'radar-17'),
      ),
    );

Future<void> _choisirCreneau(WidgetTester tester) async {
  await tester.tap(find.text('Proposer un rendez-vous'));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Choisir une date'));
  await tester.pumpAndSettle();
  await tester.tap(find.text('OK'));
  await tester.pumpAndSettle();
  await tester.tap(find.text('OK'));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Proposer'));
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(chargerPolicesClient);

  testWidgets('message traduit : « traduit du portugais · voir l\'original »',
      (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_ecran(DepotSimule()));
    await tester.pumpAndSettle();
    await tester.tap(find.text('ABL Expert Renov'));
    await tester.pumpAndSettle();

    expect(find.text('Je peux passer mardi.'), findsOneWidget);
    expect(find.text('Original : Posso passar terça.'), findsNothing);
    await tester.tap(find.textContaining("voir l'original"));
    await tester.pumpAndSettle();
    expect(find.text('Original : Posso passar terça.'), findsOneWidget);
  });

  testWidgets(
      'proposer une visite sur une demande publiée avec la ville seule : '
      "l'adresse exacte d'abord, annuler n'envoie rien", (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule();
    await tester.pumpWidget(_ecran(depot));
    await tester.pumpAndSettle();
    await tester.tap(find.text('ABL Expert Renov'));
    await tester.pumpAndSettle();

    await _choisirCreneau(tester);
    expect(find.text('Adresse exacte du chantier'), findsOneWidget);
    expect(find.widgetWithText(ClBouton, 'Proposer la visite'), findsOneWidget);
    await tester.tap(find.widgetWithText(ClBouton, 'Annuler'));
    await tester.pumpAndSettle();
    expect(depot.appels, isEmpty);

    await tester.tap(find.text('Proposer'));
    await tester.pumpAndSettle();
    await tester.enterText(
        find.descendant(
            of: find.byType(Dialog), matching: find.byType(TextField)),
        '12 rue des Vinaigriers, 75010 Paris');
    await tester.tap(find.widgetWithText(ClBouton, 'Proposer la visite'));
    await tester.pumpAndSettle();
    expect(depot.appels,
        ['proposition:radar-17:ent-abl:12 rue des Vinaigriers, 75010 Paris']);
  });

  testWidgets(
      "adresse que l'app croit connue mais réclamée par le site "
      '(« adresse_requise ») : son message dans la fenêtre, puis la '
      'proposition part', (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule()..adresseExigee = true;
    await tester.pumpWidget(
        _ecran(depot, adresse: '12 rue des Vinaigriers, 75010 Paris'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('ABL Expert Renov'));
    await tester.pumpAndSettle();

    await _choisirCreneau(tester);
    expect(depot.appels, ['proposition-refusée']);
    expect(find.textContaining('elle est donnée à cette entreprise'),
        findsOneWidget);
    await tester.enterText(
        find.descendant(
            of: find.byType(Dialog), matching: find.byType(TextField)),
        '3 passage Brady, 75010 Paris');
    await tester.tap(find.widgetWithText(ClBouton, 'Proposer la visite'));
    await tester.pumpAndSettle();
    expect(depot.appels.last,
        'proposition:radar-17:ent-abl:3 passage Brady, 75010 Paris');
  });
}
