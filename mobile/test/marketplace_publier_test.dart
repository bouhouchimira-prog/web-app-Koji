import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:image_picker/image_picker.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/marketplace/marketplace_address.dart';
import 'package:koji/features/marketplace/marketplace_new_screen.dart';
import 'package:koji/features/marketplace/marketplace_recap.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

import 'client_charte_support.dart';

// « Publier un chantier » (maquette PRO-13.5) : la ville et le code postal
// seulement, l'adresse exacte à la confirmation d'une visite ; budget
// facultatif. Dépôt et recherche de ville simulés, rien ne part.

class _DepotPublication extends DepotSimule {
  _DepotPublication(
      {this.brouillon = const {}, this.tours, this.historique = const []});

  /// Conversation déjà tenue, rendue avec le brouillon (reprise, audit E2).
  final List<Map<String, dynamic>> historique;
  final List<String?> remplacees = [];

  /// `data` du brouillon rendu par l'assistant (terminer_collecte).
  final Map<String, dynamic> brouillon;

  /// Évènements rendus à chaque tour du chat (par défaut : collecte finie).
  final List<List<SseEvent>>? tours;
  final List<Map<String, dynamic>> envois = [];
  Map<String, dynamic>? publie;
  Map<String, dynamic>? publieDetails;
  String? publieDraftId;
  List<String> publiePhotos = const [];
  Map<String, dynamic>? analyse;
  List<String> analysePhotos = const [];
  int expertises = 0;

  @override
  Stream<SseEvent> sendChatTurn({
    required List<Map<String, dynamic>> turns,
    required String conversationId,
    String? draftId,
    List<String> photos = const [],
    String prenom = '',
  }) {
    envois.add({'turns': turns, 'draftId': draftId, 'photos': photos});
    if (tours != null && tours!.isNotEmpty) {
      return Stream.fromIterable(tours!.removeAt(0));
    }
    return Stream.value(const SseEvent(
        'done', {'draftId': 'brouillon-1', 'finished': true, 'message': ''}));
  }

  @override
  Future<Map<String, dynamic>> getChatDraft(String draftId) async =>
      {'data': brouillon, 'historique': historique};

  @override
  Future<Map<String, dynamic>> launchExpertise({
    required Map<String, dynamic> answers,
    List<String> photos = const [],
    String? remplace,
  }) async {
    expertises++;
    remplacees.add(remplace);
    analyse = answers;
    analysePhotos = photos;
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
    Map<String, dynamic>? details,
    String? draftId,
  }) async {
    publieDetails = details;
    publieDraftId = draftId;
    publiePhotos = photos;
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

Widget _app(_DepotPublication depot,
    {String? draftId, ChoisirPhoto? choisirPhoto}) {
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
      if (choisirPhoto != null)
        choisirPhotoProvider.overrideWithValue(choisirPhoto),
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

/// Fait défiler jusqu'à [cible] (liste paresseuse), puis la touche.
Future<void> _toucher(WidgetTester tester, Finder cible) async {
  await tester.scrollUntilVisible(cible, 200,
      scrollable: find.byType(Scrollable).first);
  await tester.pumpAndSettle();
  await tester.tap(cible);
  await tester.pumpAndSettle();
}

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

    // Pas de code postal : la demande ne part pas en analyse.
    await tester.enterText(_champ('Ville du chantier'), 'Lyon');
    await tester.enterText(_champ('Budget (facultatif)'), '1 500 €');
    await tester.tap(find.widgetWithText(ClBouton, 'Continuer'));
    await tester.pumpAndSettle();
    expect(find.text(messageLieuChantier), findsOneWidget);
    expect(depot.expertises, 0);

    // Comme le site (audit D8) : le formulaire part directement à l'analyse.
    await tester.enterText(_champ('Ville du chantier'), '69003 Lyon');
    await tester.tap(find.widgetWithText(ClBouton, 'Continuer'));
    await tester.pumpAndSettle();
    expect(depot.expertises, 1);
    expect(find.text('Votre projet est prêt'), findsOneWidget);
    // Le budget donné est rappelé (F6) ; aucun prix ni durée estimés.
    expect(find.text('Budget indiqué'), findsOneWidget);
    expect(find.textContaining('estim'), findsNothing);

    await _toucher(tester, find.textContaining("J'accepte les conditions"));
    await _toucher(tester, find.widgetWithText(ClBouton, 'Publier mon projet'));

    expect(depot.publie, {
      'address': '',
      'city': 'Lyon 3e Arrondissement',
      'postalCode': '69003',
      'lat': 45.75,
      'lon': 4.87,
      'budget': '1 500 €',
      'consentement': true,
    });
    // Confirmation avant « Vos projets » (audit D7).
    expect(find.text('Votre demande est publiée'), findsOneWidget);
    await tester.tap(find.widgetWithText(ClBouton, 'Voir mes projets'));
    await tester.pumpAndSettle();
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

  // ── Lot D (2 déc.) : assistant IA, conformité ──────────────────────────

  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

  testWidgets(
      'assistant : récapitulatif modifiable, photos du brouillon gardées, '
      'détails et brouillon envoyés à la publication (A1, A3, A7, D1)',
      (tester) async {
    cadreTelephone(tester);
    final depot = _DepotPublication(brouillon: {
      'metier': 'Plomberie',
      'intro': 'Remplacer la baignoire par une douche.',
      // Valeurs non texte enregistrées par l'IA : lues sans planter (A4).
      'etage': 3,
      'fournitures': ['carrelage par le client', "colle par l'entreprise"],
      'rooms': ['Salle de bain'],
      'adresse': '75011 Paris',
      'photos': [png],
    });
    await tester.pumpWidget(_app(depot, draftId: 'brouillon-1'));
    await tester.pumpAndSettle();

    expect(find.text('Votre projet'), findsOneWidget);
    expect(_texte(tester, 'Étage'), '3');
    expect(_texte(tester, 'Fournitures'),
        "carrelage par le client ; colle par l'entreprise");
    expect(_texte(tester, 'Pièce 1'), 'Salle de bain');
    expect(find.text('1 photo ajoutée'), findsOneWidget);
    // Champ non rempli par l'assistant : pas affiché.
    expect(find.text('Disposition'), findsNothing);

    await tester.enterText(_champ('Étage'), '3e sans ascenseur');
    await _toucher(tester, find.widgetWithText(ClBouton, 'Continuer'));
    await tester.pumpAndSettle();
    // Photos du brouillon, une seule fois, hors des réponses (A6, A7).
    expect(depot.analysePhotos, [png]);
    expect(depot.analyse!.containsKey('photos'), isFalse);

    // Pas de durée estimée au particulier (D4) ; liens vers les deux pages (D6).
    expect(find.textContaining('jours estimés'), findsNothing);
    await tester.scrollUntilVisible(find.text('Lire les conditions'), 200,
        scrollable: find.byType(Scrollable).first);
    expect(find.text('Lire les conditions'), findsOneWidget);
    expect(find.text('Lire la politique de confidentialité'), findsOneWidget);

    // « Modifier ma demande » ramène au récapitulatif sans rien effacer (A8).
    await _toucher(tester, find.text('Modifier ma demande'));
    await tester.pumpAndSettle();
    expect(_texte(tester, 'Étage'), '3e sans ascenseur');
    await _toucher(tester, find.widgetWithText(ClBouton, 'Continuer'));
    await tester.pumpAndSettle();

    await _toucher(tester, find.textContaining("J'accepte les conditions"));
    await tester.pumpAndSettle();
    await _toucher(tester, find.widgetWithText(ClBouton, 'Publier mon projet'));
    await tester.pumpAndSettle();
    expect(depot.publieDraftId, 'brouillon-1');
    expect(depot.publieDetails!['etage'], '3e sans ascenseur');
    expect(depot.publieDetails!['intro'], 'Remplacer la baignoire par une douche.');
    expect(depot.publieDetails!.containsKey('photos'), isFalse);
    expect(depot.publiePhotos, [png]);
  });

  testWidgets(
      'chat : mention IA, identifiant du brouillon gardé après une erreur, '
      'panneau du projet (A5, F1, F2)', (tester) async {
    cadreTelephone(tester);
    final depot = _DepotPublication(tours: [
      [
        const SseEvent('draft', {'draftId': 'brouillon-9'}),
        const SseEvent('delta', {'text': 'Bonjour, quels travaux ?'}),
        const SseEvent('done', {
          'draftId': 'brouillon-9',
          'finished': false,
          'message': 'Bonjour, quels travaux ?',
          'projet': {'piece': 'Cuisine', 'travaux': [], 'budget': '', 'photos': 0, 'acces': '', 'ville': ''},
        }),
      ],
      [
        const SseEvent('draft', {'draftId': 'brouillon-9'}),
        const SseEvent('error', {'message': "L'assistant est momentanément indisponible. Réessayez dans un instant.", 'draftId': 'brouillon-9'}),
      ],
      [
        const SseEvent('done', {'draftId': 'brouillon-9', 'finished': false, 'message': 'Quelle surface ?'}),
      ],
    ]);
    await tester.pumpWidget(_app(depot));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ClBouton, 'Démarrer mon projet'));
    await tester.pumpAndSettle();

    expect(find.text('Assistant Koji'), findsOneWidget);
    expect(
        find.text(
            'Assistant IA · peut se tromper, vous relisez tout avant de publier'),
        findsOneWidget);
    expect(find.text('Votre projet se remplit au fil de vos réponses'),
        findsOneWidget);
    await tester.tap(find.text('Votre projet se remplit au fil de vos réponses'));
    await tester.pumpAndSettle();
    expect(find.text('Cuisine'), findsOneWidget);

    await tester.enterText(find.byType(TextField).last, 'Refaire la cuisine');
    await tester.tap(find.byTooltip('Envoyer'));
    await tester.pumpAndSettle();
    expect(find.textContaining('momentanément indisponible'), findsOneWidget);

    await tester.enterText(find.byType(TextField).last, 'Je réessaie');
    await tester.tap(find.byTooltip('Envoyer'));
    await tester.pumpAndSettle();
    expect(depot.envois.map((e) => e['draftId']),
        [null, 'brouillon-9', 'brouillon-9']);
  });

  testWidgets(
      'chat : trombone (appareil photo ou galerie), vignette retirable, '
      'photo seule envoyée et montrée dans la bulle (A2, C5)', (tester) async {
    cadreTelephone(tester);
    final depot = _DepotPublication(tours: [
      [const SseEvent('done', {'draftId': 'b', 'finished': false, 'message': 'Avez-vous une photo ?'})],
      [const SseEvent('done', {'draftId': 'b', 'finished': false, 'message': 'Merci. Quelle surface ?'})],
    ]);
    ImageSource? demandee;
    await tester.pumpWidget(_app(depot, choisirPhoto: (source) async {
      demandee = source;
      return XFile.fromData(UriData.parse(png).contentAsBytes(),
          path: 'photo.png');
    }));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ClBouton, 'Démarrer mon projet'));
    await tester.pumpAndSettle();

    await tester.tap(find.byTooltip('Ajouter une photo'));
    await tester.pumpAndSettle();
    expect(find.text('Prendre une photo'), findsOneWidget);
    await tester.tap(find.text('Depuis la galerie'));
    await tester.pumpAndSettle();
    expect(demandee, ImageSource.gallery);
    expect(find.bySemanticsLabel('Retirer la photo 1'), findsOneWidget);

    await tester.tap(find.byTooltip('Envoyer'));
    await tester.pumpAndSettle();
    expect(depot.envois.last['photos'], hasLength(1));
    expect((depot.envois.last['turns'] as List).last['text'], '');
    expect(find.byType(Image), findsWidgets);
    expect(find.bySemanticsLabel('Retirer la photo 1'), findsNothing);
  });

  // ── Lot G2 (2 déc.) : finitions de l'assistant ─────────────────────────

  testWidgets(
      'chat : « Étape N sur 6 », projet gardé si on quitte, choix '
      'multiple annoncé (C1, E1, F3)', (tester) async {
    cadreTelephone(tester);
    final depot = _DepotPublication(tours: [
      [
        const SseEvent('choice', {
          'question': 'Quels travaux ?',
          'options': ['Peinture', 'Sol'],
          'multiple': true,
        }),
        const SseEvent('done', {
          'draftId': 'b',
          'finished': false,
          'message': '',
          'projet': {
            'piece': 'Cuisine',
            'etape': {'numero': 2, 'total': 6, 'libelle': 'les détails'},
          },
        }),
      ],
    ]);
    await tester.pumpWidget(_app(depot));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ClBouton, 'Démarrer mon projet'));
    await tester.pumpAndSettle();
    expect(find.text('Étape 2 sur 6 · les détails'), findsOneWidget);
    expect(find.text('Votre projet est gardé si vous quittez.'), findsOneWidget);
    // Choix multiple annoncé (C1).
    expect(find.text('Quels travaux ?'), findsOneWidget);
    expect(find.text('Plusieurs choix possibles.'), findsOneWidget);
  });

  testWidgets(
      'reprise : la conversation déjà tenue est réaffichée et renvoyée (E2)',
      (tester) async {
    cadreTelephone(tester);
    final depot = _DepotPublication(
      historique: const [
        {'role': 'assistant', 'text': 'Quels travaux souhaitez-vous ?'},
        {'role': 'user', 'text': 'Refaire la salle de bain'},
      ],
      tours: [
        [
          const SseEvent('done', {
            'draftId': 'brouillon-1',
            'finished': false,
            'message': 'Quelle surface fait la pièce ?',
          }),
        ],
      ],
    );
    await tester.pumpWidget(_app(depot, draftId: 'brouillon-1'));
    await tester.pumpAndSettle();
    expect(find.text('Refaire la salle de bain'), findsOneWidget);
    expect(find.text('Quelle surface fait la pièce ?'), findsOneWidget);
    final envoyes = depot.envois.single['turns'] as List;
    expect(envoyes.map((t) => t['text']), [
      'Quels travaux souhaitez-vous ?',
      'Refaire la salle de bain',
      "Bonjour, je reprends ma demande là où je l'avais laissée.",
    ]);
    expect(depot.envois.single['draftId'], 'brouillon-1');
  });

  testWidgets(
      'récapitulatif : photo retirée ni analysée ni publiée ; relancer '
      "l'analyse remplace la précédente (C6, D5, F6)", (tester) async {
    cadreTelephone(tester);
    final depot = _DepotPublication(brouillon: {
      'intro': 'Repeindre le séjour.',
      'adresse': '75011 Paris',
      'photos': [png],
    });
    await tester.pumpWidget(_app(depot, draftId: 'brouillon-1'));
    await tester.pumpAndSettle();
    expect(find.text('1 photo ajoutée'), findsOneWidget);
    await _toucher(
        tester,
        find.byWidgetPredicate((w) =>
            w is Semantics && w.properties.label == 'Retirer la photo 1 du projet'));
    expect(find.text('Aucune'), findsOneWidget);

    await _toucher(tester, find.widgetWithText(ClBouton, 'Continuer'));
    expect(depot.analysePhotos, isEmpty);
    expect(depot.remplacees, [null]);

    await _toucher(tester, find.text("Relancer l'analyse"));
    expect(depot.expertises, 2);
    expect(depot.remplacees, [null, 'exp-1']);

    await _toucher(tester, find.textContaining("J'accepte les conditions"));
    await _toucher(tester, find.widgetWithText(ClBouton, 'Publier mon projet'));
    expect(depot.publiePhotos, isEmpty);
    expect(find.text('Votre demande est publiée'), findsOneWidget);
  });

  test('récapitulatif : lecture tolérante et panneau sans prix', () {
    expect(etapeProjet(null), (numero: 1, total: 6, libelle: 'vos travaux'));
    expect(
        etapeProjet({
          'etape': {'numero': 9, 'total': 6, 'libelle': 'la ville'}
        }),
        (numero: 6, total: 6, libelle: 'la ville'));
    expect(
        toursHistorique([
          {'role': 'user', 'text': ' Bonjour '},
          {'role': 'system', 'text': 'x'},
          {'role': 'assistant', 'text': ''},
          'texte',
        ]),
        [('user', 'Bonjour')]);
    expect(texteChamp(['a', 'b']), 'a ; b');
    expect(texteChamp(4), '4');
    expect(piecesDuBrouillon('Cuisine'), [
      {'label': 'Cuisine', 'summary': '', 'metiers': const <String>[]}
    ]);
    expect(photosFusionnees(['x', 3], ['x', 'y']), ['x', 'y']);
    expect(reponsesSansPhotos({'intro': 'a', 'photos': ['x'], '_interne': 1}),
        {'intro': 'a'});
    final lignes = lignesProjet({'piece': 'Salle de bain', 'photos': 2});
    expect(lignes.first, ('Pièce', 'Salle de bain'));
    expect(lignes.firstWhere((l) => l.$1 == 'Photos').$2, '2 ajoutées');
    expect(lignes.firstWhere((l) => l.$1 == 'Ville').$2, 'à préciser');
    expect(
        redondantAvecQuestion('Quelle est la surface de la pièce ?',
            'Quelle surface fait la pièce ?'),
        isTrue);
    expect(
        redondantAvecQuestion("Merci, c'est noté.", 'Quelle surface fait la pièce ?'),
        isFalse);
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
