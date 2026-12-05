import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'package:koji/app/koji_app_config.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/features/auth/koji_auth_screen.dart';
import 'package:koji/features/auth/provider/auth_provider.dart';

import 'client_charte_support.dart';

// Lot G1 (audit authentification n° 26 et 35) : la connexion de l'app Koji
// dans la charte Client (riz, marine, sable, coins carrés, ni dégradé, ni
// ombre, ni jaune), et « Mot de passe oublié » dans la même charte.
class _AucuneSession extends StateNotifier<AsyncValue<User?>> implements AuthNotifier {
  _AucuneSession() : super(const AsyncValue.data(null));

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

Future<void> _ouvrir(WidgetTester tester, KojiAuthTab onglet) async {
  cadreTelephone(tester);
  await tester.pumpWidget(ProviderScope(
    overrides: [authProvider.overrideWith((ref) => _AucuneSession())],
    child: MaterialApp(debugShowCheckedModeBanner: false, home: KojiAuthScreen(initialTab: onglet)),
  ));
  await tester.pumpAndSettle();
}

/// Ni dégradé, ni ombre, ni coins arrondis dans l'écran.
void _sansDecorations(WidgetTester tester) {
  for (final b in tester.widgetList<DecoratedBox>(find.byType(DecoratedBox))) {
    final d = b.decoration;
    if (d is BoxDecoration) {
      expect(d.gradient, isNull, reason: 'dégradé');
      expect(d.boxShadow ?? const [], isEmpty, reason: 'ombre');
      final r = d.borderRadius;
      expect(r == null || r == BorderRadius.zero, isTrue, reason: 'coins arrondis : $r');
    }
  }
}

void main() {
  setUpAll(chargerPolicesClient);
  setUp(() => KojiAppConfig.use(KojiAppKind.client));
  tearDown(() => KojiAppConfig.use(KojiAppKind.entreprise));

  testWidgets('connexion dans la charte Client', (tester) async {
    await _ouvrir(tester, KojiAuthTab.login);
    expect(find.byType(Scaffold), findsOneWidget);
    expect(tester.widget<Scaffold>(find.byType(Scaffold)).backgroundColor, ClCharte.riz);
    expect(find.widgetWithText(ClBouton, 'Se connecter'), findsOneWidget);
    expect(find.widgetWithText(ClLien, 'Mot de passe oublié ?'), findsOneWidget);
    expect(find.text("J'ai reçu un lien de signature"), findsOneWidget);
    expect(find.text('Vous êtes une entreprise ?'), findsOneWidget);
    // Plus de pastille « Espace particulier » ambre.
    expect(find.text('Espace particulier'), findsNothing);
    _sansDecorations(tester);
    await expectLater(find.byType(KojiAuthScreen), matchesGoldenFile('goldens/cli00_connexion.png'));
  });

  testWidgets('inscription : règles du mot de passe, case jamais cochée, information RGPD', (tester) async {
    await _ouvrir(tester, KojiAuthTab.signup);
    expect(find.widgetWithText(ClBouton, 'Créer mon compte'), findsOneWidget);
    // Les trois règles du site (audit n° 15), cochées en direct.
    expect(find.text('8 caractères au moins'), findsOneWidget);
    expect(find.text('Une lettre et un chiffre'), findsOneWidget);
    expect(find.text('Pas votre e-mail ni « koji »'), findsOneWidget);
    expect(find.byKey(const ValueKey('regle-longueur-non')), findsOneWidget);
    await tester.enterText(find.byType(TextField).at(0), 'moi@exemple.fr');
    await tester.enterText(find.byType(TextField).at(1), 'koji2026');
    await tester.pump();
    expect(find.byKey(const ValueKey('regle-longueur-ok')), findsOneWidget);
    expect(find.byKey(const ValueKey('regle-lettreChiffre-ok')), findsOneWidget);
    expect(find.byKey(const ValueKey('regle-pasEmail-non')), findsOneWidget);
    await tester.enterText(find.byType(TextField).at(1), 'Maison2026');
    await tester.pump();
    expect(find.byKey(const ValueKey('regle-pasEmail-ok')), findsOneWidget);
    await tester.enterText(find.byType(TextField).at(0), '');
    await tester.enterText(find.byType(TextField).at(1), '');
    await tester.pump();
    expect(find.textContaining("J'accepte les", findRichText: true), findsOneWidget);
    expect(find.textContaining('politique de confidentialité', findRichText: true), findsOneWidget);
    _sansDecorations(tester);
    // Bouton inactif tant que les champs sont vides.
    expect(tester.widget<ClBouton>(find.widgetWithText(ClBouton, 'Créer mon compte')).onPressed, isNull);
    await tester.tap(find.text('Connexion').first);
    await tester.pumpAndSettle();
    expect(find.widgetWithText(ClBouton, 'Se connecter'), findsOneWidget);
  });

  testWidgets('« Mot de passe oublié » : fenêtre de la charte, adresse reprise', (tester) async {
    await _ouvrir(tester, KojiAuthTab.login);
    await tester.enterText(find.byType(TextField).first, 'moi@exemple.fr');
    await tester.tap(find.text('Mot de passe oublié ?'));
    await tester.pumpAndSettle();
    final fenetre = find.byType(Dialog);
    expect(fenetre, findsOneWidget);
    expect(tester.widget<Dialog>(fenetre).backgroundColor, ClCharte.riz);
    expect(tester.widget<Dialog>(fenetre).shape, const RoundedRectangleBorder());
    expect(find.descendant(of: fenetre, matching: find.text('moi@exemple.fr')), findsOneWidget);
    expect(find.widgetWithText(ClBouton, 'Recevoir le lien'), findsOneWidget);
    expect(find.byType(AlertDialog), findsNothing);
    await tester.tap(find.widgetWithText(ClBouton, 'Annuler'));
    await tester.pumpAndSettle();
    expect(find.byType(Dialog), findsNothing);
  });
}
