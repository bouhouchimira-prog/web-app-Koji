import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/auth/regles_connexion.dart' show informationRgpd;
import 'package:koji/features/marketplace/inscription_publication.dart';

import 'client_charte_support.dart';

// « Recevoir les propositions » dans l'app Koji (messagerie n° 3, auth
// n° 12) : prénom, e-mail, accord jamais pré-coché avec l'information RGPD
// du site, puis le code par e-mail. Le site est simulé : rien ne part.

class _ApiInscription extends KojiWebApiClient {
  _ApiInscription()
      : super(
          httpClient: MockClient((request) async {
            fail('Appel réseau inattendu en test : ${request.url}');
          }),
        );
  final appels = <String>[];
  String codeAttendu = '123456';

  @override
  bool get isLoggedIn => false;

  @override
  Future<void> inscriptionParticulier(
      {required String email,
      required String prenom,
      String? versionConditions}) async {
    appels.add('inscription:$email:$prenom');
  }

  @override
  Future<void> demanderCodeParticulier(String email) async {
    appels.add('code:$email');
  }

  @override
  Future<Map<String, dynamic>> connexionParCode(
      {required String email, required String code}) async {
    appels.add('verifier:$email:$code');
    if (code != codeAttendu) {
      throw KojiWebApiException(400, 'Code incorrect ou expiré.');
    }
    return {'account': {'id': 'u1'}};
  }
}

Finder _champ(String label) => find.descendant(
    of: find.widgetWithText(ClChamp, label), matching: find.byType(TextField));

void main() {
  setUpAll(chargerPolicesClient);

  testWidgets(
      'accord non coché par défaut, information RGPD, code par e-mail, puis '
      "l'action reprend", (tester) async {
    cadreTelephone(tester);
    final api = _ApiInscription();
    bool? resultat;
    await tester.pumpWidget(ProviderScope(
      overrides: [kojiWebApiClientProvider.overrideWithValue(api)],
      child: MaterialApp(
        theme: KojiTheme.light(),
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async => resultat = await demanderInscriptionPublication(
                  context,
                  action: "lancer l'analyse de votre projet"),
              child: const Text('Ouvrir'),
            ),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('Ouvrir'));
    await tester.pumpAndSettle();

    expect(find.text('Recevoir les propositions'), findsOneWidget);
    expect(find.textContaining("Pour lancer l'analyse de votre projet"), findsOneWidget);
    expect(find.text(informationRgpd), findsOneWidget);
    expect(tester.widget<ClCase>(find.byType(ClCase)).cochee, isFalse);
    expect(tester.widget<ClBouton>(find.widgetWithText(ClBouton, 'Recevoir mon code')).onPressed, isNull);

    await tester.enterText(_champ('Prénom'), 'Camille');
    await tester.enterText(_champ('Adresse e-mail'), 'camille@exemple.fr');
    await tester.tap(find.byType(ClCase));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ClBouton, 'Recevoir mon code'));
    await tester.pumpAndSettle();
    expect(api.appels, ['inscription:camille@exemple.fr:Camille', 'code:camille@exemple.fr']);
    expect(find.text('Code reçu par e-mail'), findsOneWidget);

    await tester.enterText(_champ('Code'), '000000');
    await tester.pump();
    await tester.tap(find.widgetWithText(ClBouton, 'Continuer'));
    await tester.pumpAndSettle();
    expect(api.appels.last, 'verifier:camille@exemple.fr:000000');
    expect(find.text('Code incorrect ou expiré.'), findsOneWidget);
    expect(resultat, isNull);

    await tester.enterText(_champ('Code'), '123456');
    await tester.pump();
    await tester.tap(find.widgetWithText(ClBouton, 'Continuer'));
    await tester.pumpAndSettle();
    expect(api.appels.last, 'verifier:camille@exemple.fr:123456');
    expect(resultat, isTrue);
    expect(find.text('Ouvrir'), findsOneWidget);
  });

  testWidgets('fermer sans compte : faux, rien ne part', (tester) async {
    cadreTelephone(tester);
    final api = _ApiInscription();
    bool? resultat;
    await tester.pumpWidget(ProviderScope(
      overrides: [kojiWebApiClientProvider.overrideWithValue(api)],
      child: MaterialApp(
        theme: KojiTheme.light(),
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async =>
                  resultat = await demanderInscriptionPublication(context),
              child: const Text('Ouvrir'),
            ),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('Ouvrir'));
    await tester.pumpAndSettle();
    await tester.tap(find.bySemanticsLabel('Retour'));
    await tester.pumpAndSettle();
    expect(resultat, isFalse);
    expect(api.appels, isEmpty);
  });
}
