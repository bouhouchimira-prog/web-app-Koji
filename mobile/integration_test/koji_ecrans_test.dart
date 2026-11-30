import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' show ImageByteFormat;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'package:koji/app/account_provider.dart';
import 'package:koji/app/koji_app_config.dart';
import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_shell.dart';
import 'package:koji/apps/client/screens/client_notifications_screen.dart';
import 'package:koji/apps/client/screens/client_parametres_screen.dart';
import 'package:koji/apps/client/signature_lien/client_signature_lien_screen.dart';
import 'package:koji/apps/client/signature_lien/signature_lien_api.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/marketplace/marketplace_new_screen.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

import '../test/client_charte_support.dart';

// Écrans du lot 5 et des écrans ajoutés le 30 nov. (Paramètres
// Notifications / Langue, détail d'une notification, « Recevoir un nouveau
// lien », Publier un chantier) sur un vrai appareil, avec des données
// simulées : rien ne part vers le site ni vers Supabase.
//   flutter test integration_test/koji_ecrans_test.dart --flavor client \
//     --dart-define=KOJI_APP=client -d emulator-5554
// Les captures sont rangées dans le dossier de l'app
// (/sdcard/Android/data/com.koji.client/files/captures), à récupérer avec
// « adb pull ».

final _cle = GlobalKey();

Future<void> _capture(WidgetTester tester, String nom) async {
  await tester.pump(const Duration(milliseconds: 300));
  final rendu = _cle.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  final image = await rendu.toImage(pixelRatio: 2);
  final octets = await image.toByteData(format: ImageByteFormat.png);
  final dossier = Directory('${(await getExternalStorageDirectory())!.path}/captures');
  dossier.createSync(recursive: true);
  File('${dossier.path}/$nom.png').writeAsBytesSync(Uint8List.view(octets!.buffer));
  debugPrint('CAPTURE $nom');
}

Widget _app(Widget ecran, List<Override> overrides) => ProviderScope(
      overrides: overrides,
      child: RepaintBoundary(
        key: _cle,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: KojiTheme.light(KojiAppKind.client),
          home: ecran,
        ),
      ),
    );

const _compte = KojiAccount(id: 'u1', email: 'sophie.lefevre@exemple.fr', fullName: 'Sophie Lefèvre');

class _ApiLien extends SignatureLienApi {
  final appels = <String>[];

  @override
  Future<String> connexion({required String identifiant, required String motDePasse}) async => 'sig-1';

  @override
  Future<Map<String, dynamic>> lire(String jeton) async =>
      throw const LienSignatureInvalide({'nom': 'ABL Expert Renov', 'email': 'contact@abl.fr'});

  @override
  Future<String> nouveauLien(String email) async {
    appels.add(email);
    return 'Si un devis vous attend à cette adresse, un nouveau lien vient de partir par e-mail. '
        'Pensez à regarder les indésirables.';
  }
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() async {
    KojiAppConfig.use(KojiAppKind.client);
    SharedPreferences.setMockInitialValues({});
    // Adresse injoignable : aucun écran ne parle à la vraie base.
    await Supabase.initialize(url: 'http://127.0.0.1:9', anonKey: 'test');
  });

  testWidgets('Paramètres : notifications, langue, données', (tester) async {
    await tester.pumpWidget(_app(
      const ClientShell(location: '/client/parametres', child: ClientParametresScreen()),
      [
        kojiWebApiClientProvider.overrideWithValue(ApiConnectee()),
        marketplaceRepositoryProvider.overrideWithValue(DepotSimule()),
        currentAccountProvider.overrideWith((ref) async => _compte),
      ],
    ));
    await tester.pumpAndSettle();
    expect(find.text('Notifications'), findsOneWidget);
    expect(find.text('Sur ce téléphone'), findsOneWidget);
    expect(find.text('Langue'), findsOneWidget);
    await _capture(tester, '1-parametres');
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -700));
    await tester.pumpAndSettle();
    await _capture(tester, '2-parametres-bas');
  });

  testWidgets('Notification : liste puis détail', (tester) async {
    final depot = DepotSimule(notifications: [
      {
        'id': 'n1',
        'type': 'devis.nouvelle_version',
        'accountType': 'particulier',
        'title': 'Nouvelle version du devis : version 2',
        'message': 'ABL Expert Renov · salle de bain · 5 798,54 € TTC · version 2',
        'texte': 'ABL Expert Renov a mis à jour le devis : version 2, 5 798,54 € TTC. '
            'Vous pouvez comparer avec la version 1 avant de signer.',
        'entrepriseName': 'ABL Expert Renov',
        'quoteId': 'q1',
        'objet': {'titre': 'Devis 2026-041 · version 2', 'detail': '5 798,54 € TTC · TVA 10 % · acompte 30 %'},
        'ecart': {'titre': 'Ce qui change depuis la version 1', 'detail': '− 236,28 € · meuble vasque remplacé'},
        'rappel': "Signer en ligne : vous gardez 14 jours pour changer d'avis.",
        'actionUrl': '/client/chantier/q1?onglet=devis',
        'actionLabel': 'Lire et signer',
        'read': false,
        'createdAt': DateTime.now().toIso8601String(),
      },
      {
        'id': 'n2',
        'type': 'autre',
        'title': 'Bienvenue sur Koji',
        'message': '',
        'read': true,
        'createdAt': '2026-10-28T09:00:00',
      },
    ]);
    await tester.pumpWidget(_app(const ClientNotificationsScreen(), [
      kojiWebApiClientProvider.overrideWithValue(ApiConnectee()),
      marketplaceRepositoryProvider.overrideWithValue(depot),
    ]));
    await tester.pumpAndSettle();
    await _capture(tester, '3-notifications');
    await tester.tap(find.text('Nouvelle version du devis : version 2'));
    await tester.pumpAndSettle();
    expect(find.text('Lire et signer'), findsOneWidget);
    await _capture(tester, '4-notification-detail');
  });

  testWidgets('Lien de signature non valide : recevoir un nouveau lien', (tester) async {
    final api = _ApiLien();
    await tester.pumpWidget(_app(const ClientSignatureLienScreen(lien: 'Koji-AB12CD'), [
      kojiWebApiClientProvider.overrideWithValue(ApiDeconnectee()),
      signatureLienApiProvider.overrideWithValue(api),
    ]));
    await tester.pumpAndSettle();
    await _capture(tester, '5-lien-connexion');
    await tester.enterText(find.byType(TextField).at(2), 'bon');
    await tester.pumpAndSettle();
    await tester.tap(find.text('Ouvrir le devis'));
    await tester.pumpAndSettle();
    expect(find.text("Ce lien n'ouvre plus de devis"), findsOneWidget);
    await _capture(tester, '6-lien-non-valide');
    final champ = find.byType(TextField).last;
    await tester.ensureVisible(champ);
    await tester.enterText(champ, 'marie@exemple.fr');
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Recevoir le lien'));
    await tester.tap(find.text('Recevoir le lien'));
    await tester.pumpAndSettle();
    expect(api.appels, ['marie@exemple.fr']);
    expect(find.textContaining('un nouveau lien vient de partir'), findsOneWidget);
    await _capture(tester, '7-lien-envoye');
  });

  testWidgets('Publier un chantier : accueil et saisie libre', (tester) async {
    await tester.pumpWidget(_app(const MarketplaceNewScreen(), [
      kojiWebApiClientProvider.overrideWithValue(ApiConnectee()),
      marketplaceRepositoryProvider.overrideWithValue(DepotSimule()),
    ]));
    await tester.pumpAndSettle();
    expect(find.text('Démarrer mon projet'), findsOneWidget);
    await _capture(tester, '8-publier');
    await tester.tap(find.text('Je remplis moi-même'));
    await tester.pumpAndSettle();
    await _capture(tester, '9-publier-saisie-libre');
  });
}
