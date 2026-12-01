import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:koji/app/koji_app_config.dart';
import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/screens/client_messages_inbox_screen.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';
import 'package:koji/features/moderation/moderation.dart';

import 'client_charte_support.dart';

// Signaler / Bloquer dans l'app Koji (App Store, règle 1.2) : messagerie du
// Radar. Le signalement part par la session du Radar avec sa cible
// (« radar:<demande>:<entreprise> ») ; le blocage masque l'entreprise tout
// de suite et part au serveur (/api/client/blocages, lib/blocages.js), qui
// le garde pour tous les appareils.

/// Session du Radar simulée : note les signalements et joue le serveur des
/// blocages (entreprises bloquées, toutes les demandes du particulier).
class ApiQuiNote extends ApiConnectee {
  ApiQuiNote({Set<String>? bloquees, this.demandes = const ['radar-17']})
      : bloquees = bloquees ?? {};

  final envois = <Map<String, dynamic>>[];
  final blocages = <Map<String, dynamic>>[];
  final Set<String> bloquees;
  final List<String> demandes;

  /// Réseau coupé : les appels aux blocages échouent.
  bool horsLigne = false;

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query}) async {
    expect(path, '/api/client/blocages');
    if (horsLigne) throw Exception('hors ligne');
    return {
      'entreprises': [
        for (final e in bloquees) {'entrepriseUserId': e}
      ],
      'cles': [
        for (final e in bloquees)
          for (final d in demandes) 'radar:$d:$e'
      ],
    };
  }

  @override
  Future<dynamic> postJson(String path, Map<String, dynamic> body) async {
    if (path == '/api/client/blocages') {
      if (horsLigne) throw Exception('hors ligne');
      blocages.add(body);
      final e = body['entrepriseUserId'] as String;
      body['action'] == 'debloquer' ? bloquees.remove(e) : bloquees.add(e);
      return {'bloque': body['action'] != 'debloquer'};
    }
    expect(path, '/api/support/report');
    envois.add(body);
    return {'report': {'id': 'report-1'}};
  }
}

final _maintenant = DateTime(2026, 11, 18, 10);

Map<String, dynamic> _fil() => {
      'offerId': 'radar-17',
      'entrepriseUserId': 'ent-abl',
      'entrepriseSnapshot': {'raisonSociale': 'ABL Expert Renov'},
      'offre': {'description': 'Salle de bain, Paris 10e'},
      'unread': false,
      'messages': [
        {
          'id': 'm1',
          'senderType': 'entreprise',
          'message': 'Message déplacé de l’entreprise.',
          'kind': 'text',
          'createdAt': '2026-11-17T18:42:00',
        },
        {
          'id': 'm2',
          'senderType': 'particulier',
          'message': 'Ma réponse.',
          'kind': 'text',
          'createdAt': '2026-11-18T07:40:00',
        },
      ],
    };

void main() {
  setUpAll(chargerPolicesClient);
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    KojiAppConfig.use(KojiAppKind.client);
  });
  tearDown(() => KojiAppConfig.use(KojiAppKind.entreprise));

  Widget ecran(ApiQuiNote api, {String? fil}) => ProviderScope(
        overrides: [
          kojiWebApiClientProvider.overrideWithValue(api),
          marketplaceRepositoryProvider
              .overrideWithValue(DepotSimule(fils: [_fil()])),
        ],
        child: MaterialApp(
          theme: KojiTheme.light(),
          home: ClientMessagesInboxScreen(fil: fil, maintenant: _maintenant),
        ),
      );

  test('corps du signalement depuis Koji : particulier, nature et cible', () {
    final corps = corpsSignalement(
      tag: 'Signalement contenu',
      target: const ReportTarget(
          kind: 'conversation', id: 'radar:o1:e1', label: 'Conversation'),
      details: 'Motif : Spam ou publicité',
      depuisKoji: true,
    );
    expect(corps['accountType'], 'particulier');
    expect(corps['page'], 'koji/conversation/radar:o1:e1');
    expect(corps['nature'], 'contenu');
    expect(corps['cible'], {'type': 'conversation', 'id': 'radar:o1:e1'});
    expect(corps['message'], contains('Type : conversation · id : radar:o1:e1'));
    final blocage = corpsSignalement(
        tag: 'Blocage',
        target: const ReportTarget(kind: 'offre_radar', id: 'o1', label: 'x'),
        details: '');
    expect(blocage['nature'], 'blocage');
    expect(blocage['accountType'], 'entreprise');
  });

  testWidgets('Signaler une conversation : motif, envoi avec sa cible',
      (tester) async {
    cadreTelephone(tester);
    final api = ApiQuiNote();
    await tester.pumpWidget(ecran(api, fil: 'radar-17:ent-abl'));
    await tester.pumpAndSettle();

    await tester.tap(find.byTooltip('Signaler ou bloquer'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Signaler la conversation'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Arnaque ou fraude'));
    await tester.pump();
    await tester.tap(find.widgetWithText(TextButton, 'Signaler'));
    await tester.pumpAndSettle();

    expect(api.envois, hasLength(1));
    final corps = api.envois.single;
    expect(corps['accountType'], 'particulier');
    expect(corps['cible'], {'type': 'conversation', 'id': 'radar:radar-17:ent-abl'});
    expect(corps['message'], contains('Motif : Arnaque ou fraude'));
    expect(corps['message'], contains('Message déplacé de l’entreprise.'));
  });

  testWidgets('Bloquer : messages de l’entreprise masqués, réponse fermée, '
      'puis débloquer', (tester) async {
    cadreTelephone(tester);
    final api = ApiQuiNote();
    await tester.pumpWidget(ecran(api, fil: 'radar-17:ent-abl'));
    await tester.pumpAndSettle();
    expect(find.text('Message déplacé de l’entreprise.'), findsOneWidget);

    await tester.tap(find.byTooltip('Signaler ou bloquer'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Bloquer cette entreprise'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(TextButton, 'Bloquer'));
    await tester.pumpAndSettle();

    expect(find.text('Message déplacé de l’entreprise.'), findsNothing);
    expect(find.text('Ma réponse.'), findsOneWidget);
    expect(find.byType(ClSaisie), findsNothing);
    expect(find.textContaining('Vous avez bloqué ABL Expert Renov'), findsOneWidget);
    expect(api.envois.single['nature'], 'blocage');
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getStringList('moderation_blocked_threads'),
        ['radar:radar-17:ent-abl']);
    // Le serveur garde le blocage (toute l'entreprise).
    expect(api.blocages, [
      {'entrepriseUserId': 'ent-abl', 'offerId': 'radar-17'}
    ]);
    expect(api.bloquees, {'ent-abl'});
    expect(prefs.getStringList('moderation_blocages_a_envoyer'), isEmpty);

    // Dans la liste : « Entreprise bloquée ».
    await tester.tap(find.bySemanticsLabel('Retour'));
    await tester.pumpAndSettle();
    expect(find.text('Entreprise bloquée'), findsOneWidget);

    // Débloquer depuis le fil.
    await tester.tap(find.text('ABL Expert Renov'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Signaler ou bloquer'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Débloquer cette entreprise'));
    await tester.pumpAndSettle();
    expect(find.text('Message déplacé de l’entreprise.'), findsOneWidget);
    expect(find.byType(ClSaisie), findsOneWidget);
    expect(api.blocages.last,
        {'action': 'debloquer', 'entrepriseUserId': 'ent-abl', 'offerId': 'radar-17'});
    expect(api.bloquees, isEmpty);
  });

  testWidgets('bloquée depuis un autre appareil : le serveur fait foi',
      (tester) async {
    cadreTelephone(tester);
    final api = ApiQuiNote(bloquees: {'ent-abl'});
    await tester.pumpWidget(ecran(api, fil: 'radar-17:ent-abl'));
    await tester.pumpAndSettle();

    expect(find.text('Message déplacé de l’entreprise.'), findsNothing);
    expect(find.byType(ClSaisie), findsNothing);
    expect(find.textContaining('Vous avez bloqué ABL Expert Renov'), findsOneWidget);
    // Rien n'est renvoyé : le téléphone n'avait aucun blocage.
    expect(api.blocages, isEmpty);
  });

  testWidgets('débloquée depuis un autre appareil : le blocage local tombe',
      (tester) async {
    cadreTelephone(tester);
    SharedPreferences.setMockInitialValues({
      'moderation_blocked_threads': ['radar:radar-17:ent-abl'],
      'moderation_blocages_migres': true,
    });
    final api = ApiQuiNote();
    await tester.pumpWidget(ecran(api, fil: 'radar-17:ent-abl'));
    await tester.pumpAndSettle();

    expect(find.text('Message déplacé de l’entreprise.'), findsOneWidget);
    expect(find.byType(ClSaisie), findsOneWidget);
  });

  testWidgets('blocages gardés sur le téléphone : envoyés une seule fois',
      (tester) async {
    cadreTelephone(tester);
    SharedPreferences.setMockInitialValues({
      'moderation_blocked_threads': [
        'radar:radar-17:ent-abl',
        // Une conversation d'un devis reste sur le téléphone.
        'devis:q1',
      ],
    });
    final api = ApiQuiNote();
    await tester.pumpWidget(ecran(api, fil: 'radar-17:ent-abl'));
    await tester.pumpAndSettle();

    expect(api.blocages, [
      {'entrepriseUserId': 'ent-abl', 'offerId': 'radar-17'}
    ]);
    expect(find.text('Message déplacé de l’entreprise.'), findsNothing);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getBool('moderation_blocages_migres'), isTrue);
    expect(prefs.getStringList('moderation_blocked_threads'),
        unorderedEquals(['radar:radar-17:ent-abl', 'devis:q1']));

    // Réouverture : rien n'est renvoyé.
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(ecran(api, fil: 'radar-17:ent-abl'));
    await tester.pumpAndSettle();
    expect(api.blocages, hasLength(1));
  });

  test('hors ligne : le blocage reste sur le téléphone et part ensuite',
      () async {
    final api = ApiQuiNote()..horsLigne = true;
    final notifier = ModerationNotifier(serveur: () => BlocagesKoji(api));
    addTearDown(notifier.dispose);

    await notifier.setThreadBlocked('radar:radar-17:ent-abl', true);
    await notifier.synchroniser();
    expect(notifier.state.blockedThreads, {'radar:radar-17:ent-abl'});
    expect(api.blocages, isEmpty);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getStringList('moderation_blocages_a_envoyer'),
        ['+radar:radar-17:ent-abl']);

    api.horsLigne = false;
    await notifier.synchroniser();
    expect(api.blocages, [
      {'entrepriseUserId': 'ent-abl', 'offerId': 'radar-17'}
    ]);
    expect(prefs.getStringList('moderation_blocages_a_envoyer'), isEmpty);
    expect(notifier.state.blockedThreads, {'radar:radar-17:ent-abl'});
  });

  test('refus définitif (fil disparu) : abandonné, le serveur fait foi',
      () async {
    final api = _ApiRefus();
    final notifier = ModerationNotifier(serveur: () => BlocagesKoji(api));
    addTearDown(notifier.dispose);

    await notifier.setThreadBlocked('radar:vieux:ent-x', true);
    await notifier.synchroniser();
    expect(notifier.state.blockedThreads, isEmpty);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getStringList('moderation_blocages_a_envoyer'), isEmpty);
  });

  test('toute l’entreprise : les autres demandes suivent après synchro',
      () async {
    final api = ApiQuiNote(demandes: ['radar-17', 'radar-18']);
    final notifier = ModerationNotifier(serveur: () => BlocagesKoji(api));
    addTearDown(notifier.dispose);

    await notifier.setThreadBlocked('radar:radar-17:ent-abl', true);
    await notifier.synchroniser();
    expect(notifier.state.blockedThreads,
        {'radar:radar-17:ent-abl', 'radar:radar-18:ent-abl'});
  });
}

/// Le serveur refuse : la conversation n'existe plus.
class _ApiRefus extends ApiQuiNote {
  @override
  Future<dynamic> postJson(String path, Map<String, dynamic> body) async =>
      throw KojiWebApiException(404, 'Conversation introuvable.');
}
