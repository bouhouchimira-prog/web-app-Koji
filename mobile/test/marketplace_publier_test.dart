import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/marketplace/marketplace_address.dart';
import 'package:koji/features/marketplace/marketplace_new_screen.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

import 'client_charte_support.dart';

// « Publier un chantier » (maquette PRO-13.5) : la ville et le code postal
// seulement, l'adresse exacte à la confirmation d'une visite ; budget
// facultatif. Dépôt et recherche de ville simulés, rien ne part.

class _DepotPublication extends DepotSimule {
  _DepotPublication({this.brouillon = const {}});

  /// `data` du brouillon rendu par l'assistant (terminer_collecte).
  final Map<String, dynamic> brouillon;
  Map<String, dynamic>? publie;
  int expertises = 0;

  @override
  Stream<SseEvent> sendChatTurn({
    required List<Map<String, dynamic>> turns,
    required String conversationId,
    String? draftId,
    List<String> photos = const [],
    String prenom = '',
  }) =>
      Stream.value(const SseEvent(
          'done', {'draftId': 'brouillon-1', 'finished': true, 'message': ''}));

  @override
  Future<Map<String, dynamic>> getChatDraft(String draftId) async =>
      {'data': brouillon};

  @override
  Future<Map<String, dynamic>> launchExpertise({
    required Map<String, dynamic> answers,
    List<String> photos = const [],
  }) async {
    expertises++;
    return {
      'expertiseId': 'exp-1',
      'metier': 'Plomberie',
      'description': 'Remplacement du chauffe-eau.',
      'delaiEstimeJours': 2,
      'conseils': const [],
    };
  }

  @override
  Future<Map<String, dynamic>> publishOffer({
    required String expertiseId,
    required List<String> conseilsSelectionnes,
    required String description,
    required String metier,
    String address = '',
    String city = '',
    String postalCode = '',
    double? lat,
    double? lon,
    String budget = '',
    List<String> photos = const [],
    String? conversationId,
    bool consentement = false,
  }) async {
    publie = {
      'address': address,
      'city': city,
      'postalCode': postalCode,
      'lat': lat,
      'lon': lon,
      'budget': budget,
      'consentement': consentement,
    };
    return {'id': 'radar-1'};
  }
}

/// Recherche de ville simulée : « Lyon » seul n'a pas de code postal.
Future<MarketplaceAddress> _villeSimulee(String texte) async =>
    texte.contains('69003')
        ? const MarketplaceAddress(
            address: '',
            city: 'Lyon 3e Arrondissement',
            postalCode: '69003',
            lat: 45.75,
            lon: 4.87)
        : texte.contains('75011')
            ? const MarketplaceAddress(
                address: '',
                city: 'Paris 11e Arrondissement',
                postalCode: '75011',
                lat: 48.86,
                lon: 2.38)
            : MarketplaceAddress(address: '', city: texte.trim());

Widget _app(_DepotPublication depot, {String? draftId}) {
  final router = GoRouter(
    initialLocation: '/publier',
    routes: [
      GoRoute(
        path: '/publier',
        builder: (context, state) => MarketplaceNewScreen(draftId: draftId),
      ),
      GoRoute(
        path: '/client-home',
        builder: (context, state) => const Scaffold(body: Text('Vos projets')),
      ),
    ],
  );
  return ProviderScope(
    overrides: [
      kojiWebApiClientProvider.overrideWithValue(ApiConnectee()),
      marketplaceRepositoryProvider.overrideWithValue(depot),
      villeChantierGeocodeurProvider.overrideWithValue(_villeSimulee),
    ],
    child: MaterialApp.router(
      debugShowCheckedModeBanner: false,
      theme: KojiTheme.light(),
      routerConfig: router,
    ),
  );
}

Finder _champ(String label) => find.descendant(
    of: find.widgetWithText(ClChamp, label), matching: find.byType(TextField));

String _texte(WidgetTester tester, String label) =>
    tester.widget<TextField>(_champ(label)).controller!.text;

const _note = "L'adresse exacte n'est demandée qu'au moment où vous confirmez "
    'une visite avec une entreprise.';

void main() {
  setUpAll(chargerPolicesClient);

  testWidgets(
      '« Je remplis moi-même » : ville et budget, validation, publication '
      'sans adresse exacte', (tester) async {
    cadreTelephone(tester);
    final depot = _DepotPublication();
    await tester.pumpWidget(_app(depot));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Je remplis moi-même'));
    await tester.pumpAndSettle();
    expect(find.text('Adresse du chantier'), findsNothing);
    expect(find.text('Ville du chantier'), findsOneWidget);
    expect(find.text(_note), findsOneWidget);
    expect(find.text('Budget (facultatif)'), findsOneWidget);
    expect(find.text('ex. 5 000 à 10 000 €'), findsOneWidget);

    await tester.enterText(
        _champ('Description des travaux'), 'Remplacer le chauffe-eau');
    await tester.tap(find.widgetWithText(ClBouton, 'Continuer'));
    await tester.pumpAndSettle();
    expect(find.text(messageLieuChantier), findsOneWidget);

    await tester.enterText(_champ('Ville du chantier'), 'Lyon');
    await tester.enterText(_champ('Budget (facultatif)'), '1 500 €');
    await tester.tap(find.widgetWithText(ClBouton, 'Continuer'));
    await tester.pumpAndSettle();

    // Récapitulatif : ville et budget repris, même note.
    expect(find.text('Votre projet'), findsOneWidget);
    expect(_texte(tester, 'Ville du chantier'), 'Lyon');
    expect(_texte(tester, 'Budget (facultatif)'), '1 500 €');
    expect(find.text(_note), findsOneWidget);

    // Pas de code postal : la demande ne part pas en analyse.
    await tester.tap(find.widgetWithText(ClBouton, 'Continuer'));
    await tester.pumpAndSettle();
    expect(find.text(messageLieuChantier), findsOneWidget);
    expect(depot.expertises, 0);

    await tester.enterText(_champ('Ville du chantier'), '69003 Lyon');
    await tester.tap(find.widgetWithText(ClBouton, 'Continuer'));
    await tester.pumpAndSettle();
    expect(depot.expertises, 1);
    expect(find.text('Votre projet est prêt'), findsOneWidget);
    // Aucun prix Koji montré au particulier.
    expect(find.textContaining('€'), findsNothing);

    await tester.tap(find.textContaining("J'accepte les conditions"));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ClBouton, 'Publier mon projet'));
    await tester.pumpAndSettle();

    expect(depot.publie, {
      'address': '',
      'city': 'Lyon 3e Arrondissement',
      'postalCode': '69003',
      'lat': 45.75,
      'lon': 4.87,
      'budget': '1 500 €',
      'consentement': true,
    });
    expect(find.text('Vos projets'), findsOneWidget);
  });

  testWidgets(
      "assistant : la ville et le budget donnés à l'assistant préremplissent "
      'le récapitulatif', (tester) async {
    cadreTelephone(tester);
    final depot = _DepotPublication(brouillon: {
      'metier': 'Plomberie',
      'adresse': '75011 Paris',
      'budget': '5 000 à 10 000 €',
    });
    await tester.pumpWidget(_app(depot, draftId: 'brouillon-1'));
    await tester.pumpAndSettle();

    expect(find.text('Votre projet'), findsOneWidget);
    expect(_texte(tester, 'Ville du chantier'), '75011 Paris');
    expect(_texte(tester, 'Budget (facultatif)'), '5 000 à 10 000 €');
    expect(find.text(_note), findsOneWidget);

    await tester.tap(find.widgetWithText(ClBouton, 'Continuer'));
    await tester.pumpAndSettle();
    await tester.tap(find.textContaining("J'accepte les conditions"));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ClBouton, 'Publier mon projet'));
    await tester.pumpAndSettle();
    expect(depot.publie!['city'], 'Paris 11e Arrondissement');
    expect(depot.publie!['postalCode'], '75011');
    expect(depot.publie!['address'], '');
    expect(depot.publie!['budget'], '5 000 à 10 000 €');
  });

  testWidgets("assistant : « je préfère ne pas le dire » ne devient pas un "
      'budget', (tester) async {
    cadreTelephone(tester);
    final depot = _DepotPublication(brouillon: {
      'adresse': '69003 Lyon',
      'budget': 'Je préfère ne pas le dire',
    });
    await tester.pumpWidget(_app(depot, draftId: 'brouillon-1'));
    await tester.pumpAndSettle();
    expect(_texte(tester, 'Budget (facultatif)'), '');
  });

  group('recherche de la ville (api-adresse, type=municipality)', () {
    http.Response reponse(List<Map<String, dynamic>> communes) => http.Response(
        '{"features":[${communes.map((c) => '{"properties":{"city":"${c['city']}","postcode":"${c['cp']}"},'
            '"geometry":{"coordinates":[${c['lon']},${c['lat']}]}}').join(',')}]}',
        200,
        headers: {'content-type': 'application/json; charset=utf-8'});

    test('le code postal tapé fait foi, commune et centre gardés', () async {
      Uri? demande;
      final client = MockClient((r) async {
        demande = r.url;
        return reponse([
          {'city': 'Paris', 'cp': '75001', 'lat': 48.85, 'lon': 2.34},
          {'city': 'Paris 11e Arrondissement', 'cp': '75011', 'lat': 48.86, 'lon': 2.38},
        ]);
      });
      final a = await geocodeFrenchCity('Paris 75011', client: client);
      expect(demande!.queryParameters['type'], 'municipality');
      expect(demande!.queryParameters['q'], '75011 Paris');
      expect(a.address, '');
      expect(a.city, 'Paris 11e Arrondissement');
      expect(a.postalCode, '75011');
      expect(a.lat, 48.86);
      expect(a.lieuValide, isTrue);
    });

    test('sans réseau : ce qui est tapé est gardé ; sans code postal, refusé',
        () async {
      final horsLigne = MockClient((_) async => throw Exception('hors ligne'));
      final a = await geocodeFrenchCity('69003 Lyon', client: horsLigne);
      expect([a.city, a.postalCode, a.lat], ['Lyon', '69003', null]);
      expect(a.lieuValide, isTrue);
      final b = await geocodeFrenchCity('Lyon', client: horsLigne);
      expect(b.lieuValide, isFalse);
    });

    test("budget et adresse exacte : mêmes règles que le site", () {
      expect(budgetDonne(' 5 000  à 10 000 € '), '5 000 à 10 000 €');
      expect(budgetDonne('Je ne sais pas'), '');
      expect(budgetDonne(null), '');
      expect(adresseExacteManquante({'address': ''}), isTrue);
      expect(
          adresseExacteManquante(
              {'address': '69003 Lyon', 'city': 'Lyon', 'postalCode': '69003'}),
          isTrue);
      expect(
          adresseExacteManquante({
            'address': '4 rue Paul Bert, 69003 Lyon',
            'city': 'Lyon',
            'postalCode': '69003'
          }),
          isFalse);
    });
  });
}
