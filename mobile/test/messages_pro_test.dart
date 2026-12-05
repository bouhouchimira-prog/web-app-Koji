import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:koji/app/koji_app_config.dart';
import 'package:koji/app/koji_pro_api.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/depenses/depenses_logic.dart' show Json;
import 'package:koji/features/messages_pro/messages_pro.dart';

// Maquette PRO-12 (téléphone) : liste des conversations et fil.
final liste = <String, dynamic>{
  'compteurs': {'nonLus': 3, 'filsNonLus': 2},
  'fils': [
    {'cle': 'devis:q1', 'titre': 'Mme Lefèvre', 'initiales': 'LE', 'sousTitre': 'Salle de bain, Paris 10e', 'nonLus': 0, 'pro': false, 'dernier': {'texte': 'Le gardien peut réceptionner avant 12 h.', 'le': '2026-11-15T08:42:00Z', 'quand': '9 h 42'}},
    {'cle': 'radar:o1', 'titre': 'Laura M.', 'initiales': 'LM', 'sousTitre': "Salle d'eau à refaire", 'nonLus': 1, 'pro': false, 'dernier': {'texte': 'Je suis disponible mardi.', 'le': '2026-11-14T10:00:00Z', 'quand': 'hier'}},
    {'cle': 'devis:q2', 'titre': 'Caulaincourt', 'initiales': 'CA', 'sousTitre': 'Appartement Caulaincourt', 'nonLus': 2, 'pro': false, 'dernier': {'texte': 'Situation 2 reçue, virement lundi.', 'le': '2026-11-14T09:00:00Z', 'quand': 'hier'}},
  ],
};
final fil = <String, dynamic>{
  'fil': {'cle': 'devis:q1', 'titre': 'Mme Lefèvre', 'sousTitre': 'Salle de bain, Paris 10e', 'quoteId': 'q1', 'offreId': ''},
  'jours': [
    {'jour': '2026-11-15', 'titre': "Aujourd'hui", 'messages': [
      {'id': '1', 'texte': "Le gardien est là jusqu'à 12 h.", 'heure': '9 h 42', 'entreprise': false},
    ]},
  ],
  'contexte': {'etiquettes': [{'texte': 'Livraison Cedeo ven. 20 · lieu à confirmer', 'alerte': true}, {'texte': 'Devis signé', 'alerte': false}]},
  'suggestion': {'etat': 'propose', 'action': 'livraison', 'resume': 'Livraison Cedeo ven. 20, réception par le gardien avant 12 h', 'reponses': ['Parfait, je préviens Cedeo pour avant 12 h.']},
  'reponses': ["Merci, c'est noté."],
};

class _FakeRepo extends MessagesRepository {
  _FakeRepo([this.donnees]) : super(KojiProApi(tokenProvider: () async => 'test'));
  final Json? donnees;
  final appels = <String>[];

  @override
  Future<Json> liste() async => liste_;
  @override
  Future<Json> fil(String cle) async => donnees ?? fil_;
  @override
  Future<Json> envoyer(Json f, String texte, {String original = '', String langueOriginale = ''}) async {
    appels.add(_s(f['offreId']).isNotEmpty
        ? 'envoyer-radar ${f['offreId']} $texte | $original | $langueOriginale'
        : 'envoyer ${f['quoteId']} $texte');
    return {'ok': true};
  }
  @override
  Future<Json> traduire(List<String> textes, String vers, {String depuis = ''}) async {
    appels.add('traduire $depuis>$vers ${textes.join()}');
    return {'traductions': ['Bonjour, je passe mardi à 9 h.']};
  }
  @override
  Future<Json> repondreVisite(String offreId, String propositionId, bool accepte) async {
    appels.add('visite $offreId $propositionId $accepte');
    return {'ok': true};
  }
  @override
  Future<Json> suggestion(String cle, String decision) async {
    appels.add('suggestion $cle $decision');
    return {'ok': true};
  }
}
final liste_ = liste;
final fil_ = fil;
String _s(Object? v) => v == null ? '' : '$v';

// Fil du Radar : une visite proposée par le client (pas encore répondue),
// une autre déjà répondue ; artisan qui écrit en portugais.
Json _filRadar() => {
      'fil': {'cle': 'radar:o1', 'titre': 'Laura M.', 'sousTitre': "Salle d'eau à refaire", 'quoteId': '', 'offreId': 'o1'},
      'jours': [
        {'jour': '2026-12-01', 'titre': "Aujourd'hui", 'messages': [
          {'id': 'p0', 'texte': 'Proposition de visite : lundi 9 h', 'heure': '8 h', 'entreprise': false, 'kind': 'rdv_proposal', 'rdvDate': '2026-12-07T08:00:00Z', 'repondu': true},
          {'id': 'p1', 'texte': 'Proposition de visite : mardi 9 h', 'heure': '9 h', 'entreprise': false, 'kind': 'rdv_proposal', 'rdvDate': '2026-12-08T08:00:00Z', 'repondu': false},
        ]},
      ],
      'contexte': const {},
      'reponses': const [],
      'langue': {'langue': 'pt', 'entrant': false, 'sortant': true, 'apercu': false, 'original': false},
    };

String _n(String s) => s.replaceAll(RegExp('[  ]'), ' ');
Finder _contient(String s) => find.byWidgetPredicate((w) => (w is Text && _n(w.data ?? w.textSpan?.toPlainText() ?? '').contains(s)) || (w is RichText && _n(w.text.toPlainText()).contains(s)));

final _envoisEquipe = <String>[];
// Serveur des blocages simulé (lib/blocages.js) : demandes dont le client
// est bloqué, et les appels reçus.
final _clientsBloques = <String>{};
final _appelsBlocages = <String>[];
final _apiTest = KojiProApi(
  tokenProvider: () async => 'test',
  httpClient: MockClient((r) async {
    http.Response json(Object corps, [int code = 200]) => http.Response(jsonEncode(corps), code, headers: {'content-type': 'application/json'});
    if (r.url.path == '/api/marketplace/blocages') {
      final offerId = r.method == 'POST' ? (jsonDecode(r.body) as Map)['offerId'] : r.url.queryParameters['offerId'];
      if (r.method != 'GET') _appelsBlocages.add('${r.method} $offerId');
      if (r.method == 'POST') _clientsBloques.add('$offerId');
      if (r.method == 'DELETE') _clientsBloques.remove(offerId);
      return json({'cles': [for (final o in _clientsBloques) 'radar:$o']});
    }
    if (r.url.path.endsWith('/masquer')) {
      _appelsBlocages.add('${r.method} masquer ${r.url.pathSegments[r.url.pathSegments.length - 2]}');
      return json({'masque': r.method == 'POST'});
    }
    _envoisEquipe.add(r.body);
    return json({'report': {'id': 'r1'}}, 201);
  }),
);

Future<void> _pump(WidgetTester tester, Widget home, _FakeRepo repo) async {
  tester.view.physicalSize = const Size(430, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ProviderScope(overrides: [messagesRepositoryProvider.overrideWithValue(repo), kojiProApiProvider.overrideWithValue(_apiTest)], child: MaterialApp(theme: KojiTheme.light(KojiAppKind.entreprise), home: home)));
  await tester.pumpAndSettle();
}

void main() {
  setUp(() {
    KojiAppConfig.use(KojiAppKind.entreprise);
    SharedPreferences.setMockInitialValues({});
    _envoisEquipe.clear();
    _clientsBloques.clear();
    _appelsBlocages.clear();
  });

  testWidgets('fil : Signaler et Bloquer (règle App Store 1.2), puis Débloquer', (tester) async {
    await _pump(tester, const FilScreen(cle: 'devis:q1'), _FakeRepo());
    await tester.tap(find.byTooltip('Signaler ou bloquer'));
    await tester.pumpAndSettle();
    expect(find.text('Signaler la conversation'), findsOneWidget);
    await tester.tap(find.text('Bloquer ce contact'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(TextButton, 'Bloquer'));
    await tester.pumpAndSettle();
    expect(_contient('Le gardien est là'), findsNothing);
    expect(_contient('Contact bloqué'), findsWidgets);
    expect(find.text('Envoyer'), findsNothing);
    expect(_envoisEquipe.single, contains('[Blocage] Conversation avec Mme Lefèvre'));

    await tester.tap(find.text('Débloquer'));
    await tester.pumpAndSettle();
    expect(_contient('Le gardien est là'), findsWidgets);
    expect(find.text('Envoyer'), findsOneWidget);
  });

  testWidgets('fil Radar : le blocage part au serveur (tout le client), puis Débloquer', (tester) async {
    await _pump(tester, const FilScreen(cle: 'radar:o1'), _FakeRepo());
    await tester.tap(find.byTooltip('Signaler ou bloquer'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Bloquer ce contact'));
    await tester.pumpAndSettle();
    expect(_contient('pour toutes ses demandes du Radar'), findsWidgets);
    await tester.tap(find.widgetWithText(TextButton, 'Bloquer'));
    await tester.pumpAndSettle();
    expect(_appelsBlocages, ['POST o1']);
    expect(_contient('Contact bloqué'), findsWidgets);
    expect(find.text('Envoyer'), findsNothing);

    await tester.tap(find.text('Débloquer'));
    await tester.pumpAndSettle();
    expect(_appelsBlocages, ['POST o1', 'DELETE o1']);
    expect(find.text('Envoyer'), findsOneWidget);
  });

  testWidgets('liste : client bloqué depuis un autre appareil, le serveur fait foi', (tester) async {
    _clientsBloques.add('o1');
    await _pump(tester, const MessagesProScreen(), _FakeRepo());
    expect(_contient('Conversation bloquée'), findsWidgets);
    expect(_contient('Je suis disponible mardi'), findsNothing);
    // Un fil de devis n'est pas concerné.
    expect(_contient('Le gardien peut réceptionner'), findsWidgets);
    expect(_appelsBlocages, isEmpty);
  });

  testWidgets('blocages et annonces gardés sur le téléphone : envoyés une fois au serveur', (tester) async {
    SharedPreferences.setMockInitialValues({
      'moderation_blocked_threads': ['radar:o1', 'devis:q1'],
      'moderation_hidden_offers': ['o9'],
    });
    await _pump(tester, const MessagesProScreen(), _FakeRepo());
    expect(_appelsBlocages, ['POST o1', 'POST masquer o9']);
    expect(_envoisEquipe, isEmpty);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getBool('moderation_blocages_migres'), isTrue);
    expect(prefs.getStringList('moderation_blocages_a_envoyer'), isEmpty);
    expect(prefs.getStringList('moderation_blocked_threads'), unorderedEquals(['radar:o1', 'devis:q1']));
  });

  testWidgets('liste : une conversation bloquée ne montre plus le dernier message', (tester) async {
    SharedPreferences.setMockInitialValues({'moderation_blocked_threads': ['devis:q1']});
    await _pump(tester, const MessagesProScreen(), _FakeRepo());
    expect(_contient('Conversation bloquée'), findsWidgets);
    expect(_contient('Le gardien peut réceptionner'), findsNothing);
  });

  testWidgets('liste : non lus, filtre Non lus, onglet Pros vide', (tester) async {
    await _pump(tester, const MessagesProScreen(), _FakeRepo());
    expect(_contient('3 non lus'), findsWidgets);
    expect(_contient('Le gardien peut réceptionner'), findsWidgets);
    expect(_contient('Non lus 2'), findsWidgets);
    await tester.tap(_contient('Non lus 2').first);
    await tester.pumpAndSettle();
    expect(_contient('Le gardien peut réceptionner'), findsNothing);
    expect(_contient('Caulaincourt'), findsWidgets);
    await tester.tap(_contient('Pros').first);
    await tester.pumpAndSettle();
    expect(_contient('Réseau pro'), findsWidgets);
  });

  test('envoi Radar : original et langue joints seulement s\'ils diffèrent ; réponse à une visite', () async {
    final corps = <String>[];
    final repo = MessagesRepository(KojiProApi(
      tokenProvider: () async => 'test',
      httpClient: MockClient((r) async {
        corps.add('${r.url.path} ${r.body}');
        return http.Response('{"ok":true}', 201, headers: {'content-type': 'application/json'});
      }),
    ));
    final radar = {'offreId': 'o1', 'quoteId': ''};
    await repo.envoyer(radar, 'Bonjour', original: 'Olá', langueOriginale: 'pt');
    await repo.envoyer(radar, 'Bonjour', original: 'Bonjour', langueOriginale: 'fr');
    await repo.repondreVisite('o1', 'p1', true);
    expect(corps, [
      '/api/marketplace/offres/o1/messages {"message":"Bonjour","original":"Olá","langueOriginale":"pt"}',
      '/api/marketplace/offres/o1/messages {"message":"Bonjour"}',
      '/api/marketplace/offres/o1/messages {"kind":"rdv_response","respondsToId":"p1","rdvStatus":"accepted"}',
    ]);
  });

  testWidgets('fil Radar : Accepter / Refuser la visite proposée par le client', (tester) async {
    final repo = _FakeRepo(_filRadar());
    await _pump(tester, const FilScreen(cle: 'radar:o1'), repo);
    // Une seule proposition sans réponse.
    expect(find.text('Accepter la visite'), findsOneWidget);
    await tester.tap(find.text('Accepter la visite'));
    await tester.pumpAndSettle();
    expect(repo.appels, contains('visite o1 p1 true'));
    await tester.tap(find.widgetWithText(TextButton, 'Refuser'));
    await tester.pumpAndSettle();
    expect(repo.appels, contains('visite o1 p1 false'));
  });

  testWidgets('fil Radar : message traduit envoyé avec l\'original et sa langue', (tester) async {
    final repo = _FakeRepo(_filRadar());
    await _pump(tester, const FilScreen(cle: 'radar:o1'), repo);
    await tester.enterText(find.byType(TextField).last, 'Olá, passo terça às 9 h.');
    await tester.tap(find.text('Envoyer'));
    await tester.pumpAndSettle();
    expect(repo.appels, contains('traduire pt>fr Olá, passo terça às 9 h.'));
    expect(repo.appels.last, 'envoyer-radar o1 Bonjour, je passe mardi à 9 h. | Olá, passo terça às 9 h. | pt');
  });

  testWidgets('fil : étiquettes, Koji propose, réponse rapide, envoi', (tester) async {
    final repo = _FakeRepo();
    await _pump(tester, const FilScreen(cle: 'devis:q1'), repo);
    expect(_contient('Livraison Cedeo ven. 20 · lieu à confirmer'), findsWidgets);
    expect(_contient('Le gardien est là'), findsWidgets);
    await tester.tap(find.text('Mettre à jour'));
    await tester.pumpAndSettle();
    expect(repo.appels, contains('suggestion devis:q1 appliquer'));
    await tester.tap(find.text("Merci, c'est noté."));
    await tester.pump();
    await tester.tap(find.text('Envoyer'));
    await tester.pumpAndSettle();
    expect(repo.appels, contains("envoyer q1 Merci, c'est noté."));
  });
}
