import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_secure_storage_platform_interface/flutter_secure_storage_platform_interface.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_chantier_widgets.dart';
import 'package:koji/apps/client/client_fin_chantier.dart';
import 'package:koji/apps/client/screens/client_devis_chantier_screen.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

import 'client_charte_support.dart';

// Koji Client après la réception (components/ClientFinChantier.jsx du
// site) : « Signaler un problème » (réserve pendant la garantie de parfait
// achèvement) et « Donner votre avis ». Réponses du site simulées, rien ne
// part sur le réseau.

/// Photo PNG de 1 × 1 px.
final _png = base64Decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==');

/// Le dépôt simulé, avec les deux envois de la fin de chantier.
class _Depot extends DepotSimule {
  _Depot({super.chantier, super.erreurEnvoi});

  Map<String, dynamic>? reserve;
  Map<String, dynamic>? avis;

  @override
  Future<Map<String, dynamic>> signalerReserveClient({
    required String quoteId,
    required String texte,
    String lieu = '',
    String type = '',
    List<String> taskIds = const [],
    Uint8List? photo,
    String typePhoto = 'image/jpeg',
  }) async {
    appels.add('reserve:$quoteId');
    if (erreurEnvoi != null) throw erreurEnvoi!;
    reserve = {'texte': texte, 'lieu': lieu, 'photo': photo?.length, 'type': typePhoto};
    return {'reserve': {'numero': 'R3', 'titre': texte, 'creeLe': '2026-12-10T09:00:00.000Z'}};
  }

  @override
  Future<Map<String, dynamic>> donnerAvisClient({
    required String quoteId,
    required int note,
    Map<String, int> criteres = const {},
    String texte = '',
    bool accordPhotos = false,
  }) async {
    appels.add('avis:$quoteId');
    if (erreurEnvoi != null) throw erreurEnvoi!;
    avis = {'note': note, 'criteres': criteres, 'texte': texte, 'accordPhotos': accordPhotos};
    return {'avis': {'note': note, 'creeLe': '2026-12-10T09:00:00.000Z'}};
  }
}

Map<String, dynamic> _vue({
  String parfaitJusqua = '2099-12-04',
  String avisLe = '',
  bool avisPossible = true,
  String receptionLe = '2026-12-04T15:20:00.000Z',
}) {
  final apresGarantie = parfaitJusqua.compareTo('2026-11-30') < 0;
  return {
    'id': 'q_41',
    'titre': 'Salle de bain, Paris 10e',
    'entreprise': 'ABL Expert Renov',
    'surTitre': 'Salle de bain, Paris 10e · ABL Expert Renov',
    'etat': 'signe',
    'ongletParDefaut': 'chantier',
    'projectId': 'p_7',
    'finChantier': {
      'receptionLe': receptionLe,
      'parfaitJusqua': receptionLe.isEmpty ? '' : parfaitJusqua,
      'fonctionnementJusqua': receptionLe.isEmpty ? '' : '2028-12-04',
      'decennaleJusqua': receptionLe.isEmpty ? '' : '2036-12-04',
      'dossierFinLe': receptionLe.isEmpty ? '' : '2026-12-05T10:00:00.000Z',
      'avisLe': avisLe,
      'avisPossible': avisPossible,
    },
    'devis': {'etat': 'signe', 'titreEcran': 'Devis signé', 'version': 1, 'titre': 'Devis 2026-041', 'lignes': [], 'totaux': [], 'totalTtc': '5 798,54 €', 'pdf': ''},
    'chantier': {
      'titre': 'Votre chantier · terminé',
      'etat': 'termine',
      'avancement': {'pourcent': 100, 'texte': 'Chantier terminé · réceptionné le 4 décembre'},
      'etapes': [
        {'titre': 'Réception', 'etat': 'fait', 'detail': 'procès-verbal signé le 4 déc.'},
      ],
      'prochaine': null,
      'photo': null,
      'taches': [],
      'signaler': receptionLe.isEmpty
          ? {'mode': 'alerte', 'sousTitre': "photo et message · l'entreprise vous répond, cela devient une réserve si besoin"}
          : apresGarantie
              ? null
              : {'mode': 'reserve', 'sousTitre': "photo et message · l'entreprise le reçoit comme une réserve et vous répond"},
      'note': '',
    },
    'paiements': {'lignes': [], 'aPayer': null, 'retenue': '', 'vide': '', 'note': ''},
    'documents': {'liste': [], 'note': ''},
    'contact': null,
  };
}

class _Fichiers {
  final ouverts = <String>[];
}

Widget _app(_Depot depot, {_Fichiers? fichiers, Uint8List? photo}) {
  final router = GoRouter(
    initialLocation: '/client/devis/q_41',
    routes: [
      GoRoute(
        path: '/client/devis/:quoteId',
        builder: (_, s) => ClientDevisChantierScreen(quoteId: s.pathParameters['quoteId']!),
      ),
    ],
  );
  return ProviderScope(
    overrides: [
      kojiWebApiClientProvider.overrideWithValue(ApiConnectee()),
      marketplaceRepositoryProvider.overrideWithValue(depot),
      clientOuvrirFichierProvider.overrideWithValue((chemin, titre) async {
        fichiers?.ouverts.add('$chemin|$titre');
      }),
      clientChoisirPhotoProvider.overrideWithValue((_) async => photo),
    ],
    child: MaterialApp.router(
      debugShowCheckedModeBanner: false,
      theme: KojiTheme.light(),
      routerConfig: router,
    ),
  );
}

ClBouton _bouton(WidgetTester tester, String texte) =>
    tester.widget<ClBouton>(find.widgetWithText(ClBouton, texte));

Future<void> _toucher(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await tester.pumpAndSettle();
}

class _FausseMemoire extends FlutterSecureStoragePlatform {
  final Map<String, String> _m = {};
  @override
  Future<void> write({required String key, required String? value, required Map<String, String> options}) async =>
      value == null ? _m.remove(key) : _m[key] = value;
  @override
  Future<String?> read({required String key, required Map<String, String> options}) async => _m[key];
  @override
  Future<void> delete({required String key, required Map<String, String> options}) async => _m.remove(key);
  @override
  Future<bool> containsKey({required String key, required Map<String, String> options}) async => _m.containsKey(key);
  @override
  Future<void> deleteAll({required Map<String, String> options}) async => _m.clear();
  @override
  Future<Map<String, String>> readAll({required Map<String, String> options}) async => Map.of(_m);
}

void main() {
  setUpAll(chargerPolicesClient);

  testWidgets('chantier réceptionné : dossier, garanties, signaler, avis (textes du site)',
      (tester) async {
    cadreTelephone(tester);
    final fichiers = _Fichiers();
    await tester.pumpWidget(_app(_Depot(chantier: _vue()), fichiers: fichiers));
    await tester.pumpAndSettle();

    final fin = find.byType(ClFinChantier);
    await tester.ensureVisible(fin);
    await tester.pumpAndSettle();
    expect(find.text('Votre chantier, terminé le 4 décembre 2026'), findsOneWidget);
    expect(find.text('PV, factures, photos, notices, garanties'), findsOneWidget);
    // Les trois garanties datées (audit outils n° 24).
    expect(find.text("parfait achèvement jusqu'au 4 décembre 2099 · bon fonctionnement jusqu'au 4 décembre 2028 · décennale jusqu'au 4 décembre 2036"), findsOneWidget);
    expect(find.text('avec une photo · ABL Expert Renov est prévenu'), findsOneWidget);
    expect(find.text('Donner votre avis'), findsOneWidget);

    await _toucher(tester, find.text('Dossier de fin de chantier'));
    expect(fichiers.ouverts, ['/api/client/quotes/q_41/dossier|Dossier de fin de chantier']);
    expect(tester.takeException(), isNull);
  });

  testWidgets('« Signaler quelque chose » ouvre le problème ; envoyé avec la photo comme une réserve',
      (tester) async {
    cadreTelephone(tester);
    final depot = _Depot(chantier: _vue());
    await tester.pumpWidget(_app(depot, photo: _png));
    await tester.pumpAndSettle();

    await _toucher(tester, find.text('Signaler quelque chose'));
    expect(find.text('Ce qui ne va pas'), findsOneWidget);
    expect(find.text('ABL Expert Renov le reçoit comme une réserve et vous répond dans Koji Client.'), findsOneWidget);
    expect(_bouton(tester, 'Envoyer').onPressed, isNull);

    final champs = find.descendant(of: find.byType(ClFinChantier), matching: find.byType(TextField));
    await tester.enterText(champs.at(0), 'Le joint se décolle');
    await tester.enterText(champs.at(1), 'Douche');
    await tester.pumpAndSettle();
    await _toucher(tester, find.text('Ajouter une photo'));
    expect(find.text('Changer la photo'), findsOneWidget);
    await _toucher(tester, find.widgetWithText(ClBouton, 'Envoyer'));

    expect(depot.appels, contains('reserve:q_41'));
    expect(depot.reserve, {'texte': 'Le joint se décolle', 'lieu': 'Douche', 'photo': _png.length, 'type': 'image/png'});
    // Formulaire refermé, message du site.
    expect(find.text('Ce qui ne va pas'), findsNothing);
    expect(find.text('ABL Expert Renov le reçoit comme une réserve et vous répond dans Koji Client.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('refus du site (garantie, photo…) affiché tel quel', (tester) async {
    cadreTelephone(tester);
    final depot = _Depot(
      chantier: _vue(),
      erreurEnvoi: KojiWebApiException(400, "La garantie de parfait achèvement est terminée : contactez directement l'entreprise."),
    );
    await tester.pumpWidget(_app(depot));
    await tester.pumpAndSettle();
    await _toucher(tester, find.text('Signaler un problème'));
    await tester.enterText(find.descendant(of: find.byType(ClFinChantier), matching: find.byType(TextField)).first, 'Fissure');
    await tester.pumpAndSettle();
    await _toucher(tester, find.widgetWithText(ClBouton, 'Envoyer'));
    expect(find.text("La garantie de parfait achèvement est terminée : contactez directement l'entreprise."), findsOneWidget);
    // Le formulaire reste ouvert, le texte aussi.
    expect(find.text('Fissure'), findsOneWidget);
  });

  testWidgets('avis : note obligatoire, critères, texte, accord photos ; puis « publié depuis le »',
      (tester) async {
    cadreTelephone(tester);
    final depot = _Depot(chantier: _vue());
    await tester.pumpWidget(_app(depot));
    await tester.pumpAndSettle();

    await _toucher(tester, find.text('Donner votre avis'));
    expect(find.text("Comment s'est passé votre chantier ?"), findsOneWidget);
    for (final c in ['Ponctualité', 'Propreté', 'Communication', 'Respect du prix']) {
      expect(find.text(c), findsOneWidget, reason: c);
    }
    expect(find.textContaining('Aucune contrepartie'), findsOneWidget);
    // Accord photos jamais coché d'avance.
    expect(tester.widget<ClCase>(find.byType(ClCase)).cochee, isFalse);
    expect(_bouton(tester, 'Publier mon avis').onPressed, isNull);

    await _toucher(tester, find.byKey(const ValueKey('etoile-Note globale-4')));
    await _toucher(tester, find.byKey(const ValueKey('etoile-Propreté-5')));
    await tester.enterText(find.descendant(of: find.byType(ClFinChantier), matching: find.byType(TextField)), 'Équipe soigneuse');
    await _toucher(tester, find.byType(ClCase));
    await _toucher(tester, find.widgetWithText(ClBouton, 'Publier mon avis'));

    expect(depot.avis, {
      'note': 4,
      'criteres': {'proprete': 5},
      'texte': 'Équipe soigneuse',
      'accordPhotos': true,
    });
    expect(find.text('Donner votre avis'), findsNothing);
    expect(find.text("Merci : votre avis est publié sur la page de l'entreprise."), findsOneWidget);
    expect(find.text('Votre avis est publié depuis le 10 décembre 2026. Merci !'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('avis déjà donné : plus de bouton, la date de publication', (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_app(_Depot(chantier: _vue(avisLe: '2026-12-08T08:00:00.000Z'))));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byType(ClFinChantier));
    await tester.pumpAndSettle();
    expect(find.text('Donner votre avis'), findsNothing);
    expect(find.text('Votre avis est publié depuis le 8 décembre 2026. Merci !'), findsOneWidget);
  });

  testWidgets('garantie terminée : ni « Signaler un problème » ni réserve', (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_app(_Depot(chantier: _vue(parfaitJusqua: '2025-12-04'))));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byType(ClFinChantier));
    await tester.pumpAndSettle();
    expect(find.text('Vos garanties'), findsOneWidget);
    expect(find.text('Signaler un problème'), findsNothing);
    expect(find.text('Signaler quelque chose'), findsNothing);
    expect(find.text('Donner votre avis'), findsOneWidget);
  });

  testWidgets('avant la réception : rien, sauf avis possible (facture de solde)', (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_app(_Depot(chantier: _vue(receptionLe: '', avisPossible: false))));
    await tester.pumpAndSettle();
    expect(find.byType(ClFinChantier), findsNothing);

    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(_app(_Depot(chantier: _vue(receptionLe: ''))));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byType(ClFinChantier));
    await tester.pumpAndSettle();
    expect(find.text('Votre chantier est terminé'), findsOneWidget);
    expect(find.text('Vos garanties'), findsNothing);
    expect(find.text('Signaler un problème'), findsNothing);
    expect(find.text('Donner votre avis'), findsOneWidget);
  });

  testWidgets('image de référence : chantier terminé, avis ouvert', (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_app(_Depot(chantier: _vue())));
    await tester.pumpAndSettle();
    await _toucher(tester, find.text('Donner votre avis'));
    await _toucher(tester, find.byKey(const ValueKey('etoile-Note globale-4')));
    await tester.ensureVisible(find.text("Comment s'est passé votre chantier ?"));
    await tester.pumpAndSettle();
    await expectLater(find.byType(ClientDevisChantierScreen), matchesGoldenFile('goldens/cli02_fin_chantier_avis.png'));
    expect(tester.takeException(), isNull);
  });

  test('dates longues et types de photo acceptés par le site', () {
    expect(dateLongueFin('2026-12-04T15:20:00.000Z'), '4 décembre 2026');
    expect(dateLongueFin('2027-08-01'), '1 août 2027');
    expect(dateLongueFin(''), '');
    expect(typePhotoReserve(Uint8List.fromList([0xFF, 0xD8, 0xFF, 0xE0])), 'image/jpeg');
    expect(typePhotoReserve(_png), 'image/png');
    expect(typePhotoReserve(Uint8List.fromList([...'RIFF'.codeUnits, 0, 0, 0, 0, ...'WEBP'.codeUnits])), 'image/webp');
    expect(typePhotoReserve(Uint8List.fromList([0, 0, 0, 0x18, ...'ftypheic'.codeUnits])), '');
  });

  group('appels au site', () {
    TestWidgetsFlutterBinding.ensureInitialized();
    FlutterSecureStoragePlatform.instance = _FausseMemoire();

    test('réserve : formulaire multipart vers /api/client/reserves, photo typée', () async {
      late http.Request envoyee;
      final repo = MarketplaceRepository(KojiWebApiClient(
        httpClient: MockClient((r) async {
          envoyee = r;
          return http.Response(jsonEncode({'reserve': {'numero': 'R3'}}), 201);
        }),
        storage: const FlutterSecureStorage(),
      ));
      final r = await repo.signalerReserveClient(quoteId: 'q_41', texte: 'Joint', lieu: 'Douche', photo: _png, typePhoto: 'image/png');
      expect(r['reserve'], {'numero': 'R3'});
      expect(envoyee.method, 'POST');
      expect(envoyee.url.path, '/api/client/reserves');
      expect(envoyee.headers['content-type'], startsWith('multipart/form-data'));
      final corps = latin1.decode(envoyee.bodyBytes);
      expect(corps, contains('name="quoteId"\r\n\r\nq_41'));
      expect(corps, contains('name="texte"\r\n\r\nJoint'));
      expect(corps, contains('name="lieu"\r\n\r\nDouche'));
      expect(corps, contains('name="file"; filename="photo.png"'));
      expect(corps, contains('content-type: image/png'));
    });

    test('réserve sans photo : pas de fichier ; refus du site en exception', () async {
      late http.Request envoyee;
      final repo = MarketplaceRepository(KojiWebApiClient(
        httpClient: MockClient((r) async {
          envoyee = r;
          return http.Response(jsonEncode({'error': 'Décrivez le problème.'}), 400);
        }),
        storage: const FlutterSecureStorage(),
      ));
      await expectLater(
        repo.signalerReserveClient(quoteId: 'q_41', texte: ' '),
        throwsA(isA<KojiWebApiException>().having((e) => e.message, 'message', 'Décrivez le problème.')),
      );
      expect(latin1.decode(envoyee.bodyBytes), isNot(contains('name="file"')));
    });

    test('avis : JSON vers /api/client/avis', () async {
      late http.Request envoyee;
      final repo = MarketplaceRepository(KojiWebApiClient(
        httpClient: MockClient((r) async {
          envoyee = r;
          return http.Response(jsonEncode({'avis': {'note': 5}}), 201);
        }),
        storage: const FlutterSecureStorage(),
      ));
      await repo.donnerAvisClient(quoteId: 'q_41', note: 5, criteres: {'prix': 4}, texte: 'Top', accordPhotos: true);
      expect(envoyee.url.path, '/api/client/avis');
      expect(jsonDecode(envoyee.body), {
        'quoteId': 'q_41',
        'note': 5,
        'criteres': {'prix': 4},
        'texte': 'Top',
        'accordPhotos': true,
      });
    });
  });
}
