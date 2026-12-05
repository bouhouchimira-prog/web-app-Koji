import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:koji/app/account_provider.dart';
import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_shell.dart';
import 'package:koji/apps/client/screens/client_parametres_screen.dart';
import 'package:koji/core/theme_provider.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

import 'client_charte_support.dart';

// « Paramètres » et « Supprimer mon compte » (maquette CLI-06), avec ce qui
// existe réellement. Aucun appel ne part : demande de suppression et
// réglages des notifications simulés.

const _lefevre = KojiAccount(
    id: 'u1', email: 'sophie.lefevre@exemple.fr', fullName: 'Sophie Lefèvre');

/// Réglages des notifications simulés (/api/client/notifications/preferences).
class _DepotReglages extends DepotSimule {
  _DepotReglages({Map<String, bool>? lus, this.erreurReglage})
      : reglages = {...clientPreferencesNotificationsDefaut, ...?lus};

  Map<String, bool> reglages;
  Object? erreurReglage;
  final envoyes = <Map<String, bool>>[];

  @override
  Future<Map<String, bool>> getNotificationPreferences() async => reglages;

  @override
  Future<Map<String, bool>> updateNotificationPreferences(
      Map<String, bool> changements) async {
    envoyes.add(changements);
    if (erreurReglage != null) throw erreurReglage!;
    reglages = {...reglages, ...changements};
    return reglages;
  }
}

/// Session du site absente : rien ne peut être lu ni enregistré.
class _ApiDeconnectee extends ApiConnectee {
  @override
  bool get isLoggedIn => false;
}

Widget _ecran({
  List<String>? demandes,
  bool coquille = false,
  _DepotReglages? depot,
  bool connecte = true,
}) {
  const ecran = ClientParametresScreen();
  return ProviderScope(
    overrides: [
      kojiWebApiClientProvider
          .overrideWithValue(connecte ? ApiConnectee() : _ApiDeconnectee()),
      marketplaceRepositoryProvider
          .overrideWithValue(depot ?? _DepotReglages()),
      currentAccountProvider.overrideWith((ref) async => _lefevre),
      clientDemandeSuppressionProvider.overrideWithValue(() async {
        demandes?.add('suppression');
        return true;
      }),
      clientTelechargerDocumentsProvider.overrideWithValue(() async {
        demandes?.add('documents');
      }),
    ],
    child: MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: KojiTheme.light(),
      home: coquille
          ? const ClientShell(location: '/client/parametres', child: ecran)
          : ecran,
    ),
  );
}

List<bool> _etats(WidgetTester tester) => tester
    .widgetList<ClientInterrupteur>(find.byType(ClientInterrupteur))
    .map((i) => i.actif)
    .toList();

/// L'interrupteur de la ligne [titre] (la ligne doit être affichée).
bool _etat(WidgetTester tester, String titre) => tester
    .widget<ClientInterrupteur>(find.descendant(
        of: find.ancestor(of: find.text(titre), matching: find.byType(ClRangee)),
        matching: find.byType(ClientInterrupteur)))
    .actif;

Future<void> _voir(WidgetTester tester, String texte) =>
    tester.scrollUntilVisible(find.text(texte), 120,
        scrollable: find.byType(Scrollable).first);

void main() {
  setUpAll(chargerPolicesClient);
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('sections réelles : notifications, langue, affichage, données, compte',
      (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_ecran());
    await tester.pumpAndSettle();

    expect(find.text('Paramètres'), findsOneWidget);
    expect(find.text('Sophie Lefèvre'), findsOneWidget);
    // Six interrupteurs : les quatre familles (actives par défaut), puis
    // l'e-mail et le contenu masqué (coupés : rien sans le dire).
    await _voir(tester, "Masquer le contenu sur l'écran verrouillé");
    expect(_etats(tester), [true, true, true, true, false, false]);
    expect(
        find.text('les familles activées, aussi à sophie.lefevre@exemple.fr'),
        findsOneWidget);
    for (final texte in [
      'Notifications',
      'Dans Koji',
      'Sur ce téléphone',
      'Devis et propositions',
      'Chantier',
      'Messages',
      'Paiements',
      'Par e-mail aussi',
      "Masquer le contenu sur l'écran verrouillé",
      'Langue',
      'Français',
      'Affichage',
      'Mes données',
      'Télécharger mes données',
      'Supprimer mon compte',
      "sous 30 jours ; les factures restent chez l'entreprise",
      'Compte',
      'Se déconnecter',
      // Trois liens comme le site (audit outils n° 54).
      'Conditions particuliers',
      'confidentialité',
      'cookies',
    ]) {
      // La page dépasse l'écran : on fait défiler jusqu'à chaque ligne.
      await _voir(tester, texte);
      expect(find.text(texte), findsOneWidget, reason: texte);
    }
    // Plus de phrase disant que rien ne part sur le téléphone.
    expect(find.textContaining('ne partent pas encore'), findsNothing);
    expect(pagesLegalesUrl, 'https://getkoji.io/legal/confidentialite');
    expect(pagesLegalesConditionsUrl,
        'https://getkoji.io/legal/conditions-particuliers');
    expect(pagesLegalesCookiesUrl, 'https://getkoji.io/legal/cookies');
    expect(tester.takeException(), isNull);
  });

  testWidgets('notifications : les réglages enregistrés sont lus',
      (tester) async {
    cadreTelephone(tester);
    final depot = _DepotReglages(
        lus: {'messages': false, 'email': true, 'masquerContenu': true});
    await tester.pumpWidget(_ecran(depot: depot));
    await tester.pumpAndSettle();
    await _voir(tester, "Masquer le contenu sur l'écran verrouillé");
    expect(_etats(tester), [true, true, false, true, true, true]);
  });

  testWidgets('« Par e-mail aussi » : touché, envoyé au site, allumé',
      (tester) async {
    cadreTelephone(tester);
    final depot = _DepotReglages();
    await tester.pumpWidget(_ecran(depot: depot));
    await tester.pumpAndSettle();
    // Une famille se coupe : envoyée au site, éteinte.
    await _voir(tester, 'Messages');
    await tester.tap(find.text('Messages'));
    await tester.pumpAndSettle();
    expect(depot.envoyes, [
      {'messages': false}
    ]);
    expect(_etat(tester, 'Messages'), isFalse);

    await _voir(tester, 'Par e-mail aussi');
    await tester.tap(find.text('Par e-mail aussi'));
    await tester.pumpAndSettle();
    expect(depot.envoyes.last, {'email': true});
    expect(_etat(tester, 'Par e-mail aussi'), isTrue);
    expect(depot.reglages['email'], isTrue);
  });

  testWidgets("échec de l'enregistrement : l'interrupteur revient et le dit",
      (tester) async {
    cadreTelephone(tester);
    final depot = _DepotReglages(
        erreurReglage: KojiWebApiException(500, 'Serveur indisponible.'));
    await tester.pumpWidget(_ecran(depot: depot));
    await tester.pumpAndSettle();
    await _voir(tester, 'Devis et propositions');
    await tester.tap(find.text('Devis et propositions'));
    await tester.pumpAndSettle();
    expect(depot.envoyes, [
      {'devis': false}
    ]);
    expect(_etat(tester, 'Devis et propositions'), isTrue);
    await _voir(tester, 'Serveur indisponible.');
    expect(find.text('Serveur indisponible.'), findsOneWidget);
  });

  testWidgets("sans session du site : interrupteurs inactifs, rien n'est appelé",
      (tester) async {
    cadreTelephone(tester);
    final depot = _DepotReglages();
    await tester.pumpWidget(_ecran(depot: depot, connecte: false));
    await tester.pumpAndSettle();
    const message =
        'Connectez-vous à votre espace Koji pour régler les notifications.';
    await _voir(tester, message);
    expect(find.text(message), findsOneWidget);
    await _voir(tester, 'Messages');
    await tester.tap(find.text('Messages'));
    await tester.pumpAndSettle();
    expect(depot.envoyes, isEmpty);
  });

  testWidgets('thème : la ligne touchée devient le thème de l\'app',
      (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_ecran());
    await tester.pumpAndSettle();
    await _voir(tester, 'Sombre');
    // Ligne construite mais parfois sous le bord de l'écran : on l'y amène.
    await tester.ensureVisible(find.text('Sombre'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Sombre'));
    await tester.pumpAndSettle();
    final conteneur = ProviderScope.containerOf(
        tester.element(find.byType(ClientParametresScreen)));
    expect(conteneur.read(themeProvider), ThemeMode.dark);
  });

  testWidgets('supprimer : case non cochée, bouton en contour, puis demande',
      (tester) async {
    cadreTelephone(tester);
    final demandes = <String>[];
    await tester.pumpWidget(_ecran(demandes: demandes));
    await tester.pumpAndSettle();

    await _voir(tester, 'Supprimer mon compte');
    await tester.ensureVisible(find.text('Supprimer mon compte'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Supprimer mon compte'));
    await tester.pumpAndSettle();

    expect(
        find.text(
            'Je comprends que mon compte et mes projets seront supprimés'),
        findsOneWidget);
    expect(tester.widget<ClCase>(find.byType(ClCase)).cochee, isFalse);
    final supprimer = find.widgetWithText(ClBouton, 'Supprimer mon compte');
    expect(tester.widget<ClBouton>(supprimer).contour, isTrue);
    expect(tester.widget<ClBouton>(supprimer).onPressed, isNull);
    expect(
        tester
            .widget<ClBouton>(
                find.widgetWithText(ClBouton, 'Garder mon compte'))
            .secondaire,
        isTrue);
    // Une destruction n'est jamais en marine plein.
    expect(
        tester
            .widgetList<ClBouton>(find.byType(ClBouton))
            .where((b) => !b.secondaire && !b.contour),
        isEmpty);

    // Audit n° 56 : les PDF (devis signés, factures) avant de supprimer.
    expect(find.text('devis signés et factures en PDF'), findsOneWidget);
    await tester.tap(find.text('Télécharger mes documents'));
    await tester.pumpAndSettle();
    expect(demandes, ['documents']);

    await tester.tap(find.byType(ClCase));
    await tester.pumpAndSettle();
    await tester.tap(supprimer);
    await tester.pumpAndSettle();
    expect(demandes, ['documents', 'suppression']);
    expect(find.text('Votre demande est envoyée.'), findsOneWidget);
  });

  testWidgets('« Garder mon compte » revient aux paramètres', (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_ecran());
    await tester.pumpAndSettle();
    await _voir(tester, 'Supprimer mon compte');
    await tester.ensureVisible(find.text('Supprimer mon compte'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Supprimer mon compte'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Garder mon compte'));
    await tester.pumpAndSettle();
    expect(find.text('Notifications'), findsOneWidget);
  });

  testWidgets('image de référence : Paramètres, cadre téléphone',
      (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_ecran(coquille: true));
    await tester.pumpAndSettle();
    expect(find.byType(ClientBottomBar), findsOneWidget);
    await expectLater(find.byType(ClientShell),
        matchesGoldenFile('goldens/cli06_parametres.png'));
    expect(tester.takeException(), isNull);
  });
}
