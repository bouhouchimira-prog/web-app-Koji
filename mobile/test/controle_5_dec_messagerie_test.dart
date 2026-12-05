import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:koji/app/koji_app_config.dart';
import 'package:koji/app/koji_pro_api.dart';
import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_prevenir_support.dart';
import 'package:koji/apps/client/screens/client_messages_inbox_screen.dart';
import 'package:koji/apps/client/screens/client_urgence_screen.dart';
import 'package:koji/apps/entreprise/pro_home/pro_home_data.dart';
import 'package:koji/apps/entreprise/pro_home/radar_carte.dart' show fondUni, RadarCarte;
import 'package:koji/apps/entreprise/radar/pro_radar_liste.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/depenses/depenses_logic.dart' show Json;
import 'package:koji/features/marketplace/piece_jointe.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';
import 'package:koji/features/messages_pro/messages_pro.dart';
import 'package:koji/features/urgences/urgences_logic.dart';

import 'client_charte_support.dart';

// Contrôle du 5 déc. 2026 (audits outils n° 67, messagerie n° 20, 33, 35,
// 37) : « Prévenir le support » sous l'erreur de l'urgence, photo ou PDF
// dans les fils devis et KojiPage des deux apps, « Réécrire avec Koji » dans
// Koji Pro (réponse de Koji simulée, aucun appel à l'IA), page Radar avec
// solde, filtre de prix, « Me prévenir » et carte. Rien ne part sur le
// réseau.

const _pdf = PieceChoisie('attestation.pdf', 'data:application/pdf;base64,JVBERi0=');

class _UrgencesEnPanne extends UrgencesClientRepository {
  _UrgencesEnPanne() : super(ApiConnectee());
  int lectures = 0;
  @override
  bool get connecte => true;
  @override
  Future<Map<String, dynamic>> accueil() async {
    lectures++;
    throw KojiWebApiException(500, 'Serveur indisponible.');
  }

  @override
  Future<Map<String, dynamic>> une(String id) async {
    lectures++;
    throw KojiWebApiException(500, 'Serveur indisponible.');
  }
}

class _ProRepo extends MessagesRepository {
  _ProRepo(this.donnees) : super(KojiProApi(tokenProvider: () async => 'test'));
  final Json donnees;
  final appels = <String>[];
  @override
  Future<Json> liste() async => {'fils': [], 'compteurs': {}};
  @override
  Future<Json> fil(String cle) async => donnees;
  @override
  Future<Json> joindre(Json fil, {required String nom, required String dataUrl, String texte = ''}) async {
    appels.add('joindre ${fil['quoteId']}${fil['offreId']}${fil['leadId']} $nom');
    return {'ok': true};
  }

  @override
  Future<String> reecrire(String texte, {String metier = '', String ville = ''}) async {
    appels.add('reecrire $metier $texte');
    return 'Bonjour, je peux passer mardi à 9 h pour voir la salle de bain.';
  }
}

Json _fil({String quoteId = '', String offreId = '', String leadId = '', bool espaceKoji = false}) => {
      'fil': {'cle': 'x', 'titre': 'Laura M.', 'sousTitre': "Salle d'eau", 'quoteId': quoteId, 'offreId': offreId, 'leadId': leadId, 'espaceKoji': espaceKoji},
      'jours': [
        {'jour': '2026-12-01', 'titre': "Aujourd'hui", 'messages': [
          {'id': 'm1', 'texte': 'Bonjour', 'heure': '8 h', 'entreprise': false},
        ]},
      ],
      'contexte': {'chantier': 'Salle de bain'},
      'reponses': const [],
    };

class _Web extends ProKojiWebClient {
  _Web() : super(accessToken: () => 'test');
  final alertes = <Map<String, dynamic>?>[];
  @override
  Future<Map<String, dynamic>?> enregistrerAlerte(Map<String, dynamic>? nouvelle) async {
    alertes.add(nouvelle);
    alerte = nouvelle == null ? null : {'distanceMax': nouvelle['distanceMax'], 'metiers': nouvelle['metiers']};
    return alerte;
  }
}

RadarOffre _offre(String id, {int? ttc, bool position = false}) => RadarOffre(data: {
      'id': id,
      'description': 'Chantier $id',
      'metier': 'Plomberie',
      'address': '75010 Paris',
      'distanceKm': 4,
      'jetons': 3,
      'places': {'prises': 1, 'max': 3},
      'createdAt': '2026-11-20T08:00:00Z',
      if (ttc != null) 'prixRecommande': {'ttc': ttc},
      if (position) 'position': {'lat': 48.87, 'lon': 2.36},
    });

void main() {
  setUpAll(() async {
    await initializeDateFormatting('fr_FR');
    await chargerPolicesClient();
  });

  group('Koji (client)', () {
    testWidgets('urgence : erreur de chargement, « Réessayer » relit et « Prévenir le support » (outils n° 67)', (tester) async {
      cadreTelephone(tester);
      final urgences = _UrgencesEnPanne();
      final depot = DepotSimule();
      await tester.pumpWidget(ProviderScope(
        overrides: [
          kojiWebApiClientProvider.overrideWithValue(ApiConnectee()),
          marketplaceRepositoryProvider.overrideWithValue(depot),
          urgencesClientRepositoryProvider.overrideWithValue(urgences),
        ],
        child: MaterialApp(theme: KojiTheme.light(), home: const ClientUrgenceSuiviScreen(id: 'u1')),
      ));
      await tester.pumpAndSettle();
      expect(find.text('Serveur indisponible.'), findsOneWidget);
      expect(find.byType(ClPrevenirSupport), findsOneWidget);
      await tester.tap(find.widgetWithText(ClBouton, 'Réessayer'));
      await tester.pumpAndSettle();
      expect(urgences.lectures, 2);
      await tester.tap(find.text('Prévenir le support'));
      await tester.pumpAndSettle();
      expect(depot.appels.single, contains('app/client/urgence/u1'));
    });

    testWidgets('fil d\'un devis : photo ou PDF joint par /api/client/messages (messagerie n° 20)', (tester) async {
      cadreTelephone(tester);
      final depot = DepotSimule(fils: [
        {
          'type': 'devis',
          'cle': 'devis:q1',
          'quoteId': 'q1',
          'entrepriseSnapshot': {'raisonSociale': 'ABL Expert Renov'},
          'offre': {'titre': 'Salle de bain'},
          'messages': [
            {'id': 'a', 'senderType': 'entreprise', 'message': 'Voici le planning.', 'createdAt': '2026-12-01T08:00:00', 'pieces': [{'nom': 'planning.pdf', 'type': 'application/pdf', 'url': 'https://exemple.test/p'}]},
          ],
        },
      ]);
      await tester.pumpWidget(ProviderScope(
        overrides: [
          kojiWebApiClientProvider.overrideWithValue(ApiConnectee()),
          marketplaceRepositoryProvider.overrideWithValue(depot),
          choisirPieceProvider.overrideWithValue((_) async => _pdf),
        ],
        child: MaterialApp(theme: KojiTheme.light(), home: ClientMessagesInboxScreen(fil: 'devis:q1', maintenant: DateTime(2026, 12, 1, 10))),
      ));
      await tester.pumpAndSettle();
      expect(find.text('planning.pdf'), findsOneWidget);
      await tester.tap(find.text('Joindre une photo ou un PDF'));
      await tester.pumpAndSettle();
      expect(depot.appels, contains('piece-fil:devis:q1:attestation.pdf'));
    });
  });

  group('Koji Pro', () {
    setUp(() {
      KojiAppConfig.use(KojiAppKind.entreprise);
      SharedPreferences.setMockInitialValues({});
    });

    Future<void> ouvrir(WidgetTester tester, _ProRepo repo) async {
      tester.view.physicalSize = const Size(430, 2400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(ProviderScope(
        overrides: [
          messagesRepositoryProvider.overrideWithValue(repo),
          choisirPieceProvider.overrideWithValue((_) async => _pdf),
        ],
        child: MaterialApp(theme: KojiTheme.light(KojiAppKind.entreprise), home: const FilScreen(cle: 'x')),
      ));
      await tester.pumpAndSettle();
    }

    testWidgets('fil Radar : « Réécrire avec Koji » remplace le brouillon, rien ne part (n° 37)', (tester) async {
      final repo = _ProRepo(_fil(offreId: 'o1'));
      await ouvrir(tester, repo);
      await tester.enterText(find.byType(TextField).last, 'je passe mardi 9h voir');
      await tester.tap(find.text('Réécrire avec Koji'));
      await tester.pumpAndSettle();
      expect(repo.appels, ['reecrire Salle de bain je passe mardi 9h voir']);
      expect(find.text('Bonjour, je peux passer mardi à 9 h pour voir la salle de bain.'), findsOneWidget);
    });

    testWidgets('fil d\'un devis : PDF joint, pas de « Réécrire » ni d\'autre créneau (n° 20)', (tester) async {
      final repo = _ProRepo(_fil(quoteId: 'q1'));
      await ouvrir(tester, repo);
      expect(find.text('Réécrire avec Koji'), findsNothing);
      expect(find.text('Proposer un autre créneau'), findsNothing);
      await tester.tap(find.text('Joindre une photo ou un PDF'));
      await tester.pumpAndSettle();
      expect(repo.appels, ['joindre q1 attestation.pdf']);
    });

    testWidgets('demande KojiPage : pièce jointe seulement si le client a un espace Koji', (tester) async {
      await ouvrir(tester, _ProRepo(_fil(leadId: 'L1')));
      expect(find.text('Joindre une photo ou un PDF'), findsNothing);
      await ouvrir(tester, _ProRepo(_fil(leadId: 'L1', espaceKoji: true)));
      expect(find.text('Joindre une photo ou un PDF'), findsOneWidget);
    });

    test('filtre de prix : un chantier sans prix calculé reste visible (n° 35)', () {
      final offres = [_offre('a', ttc: 3000), _offre('b', ttc: 12000), _offre('c')];
      List<String> ids(List<RadarOffre> l) => l.map((o) => o.id).toList()..sort();
      expect(ids(filtrerRadar(offres, prixMin: 5000)), ['b', 'c']);
      expect(ids(filtrerRadar(offres, prixMax: 5000)), ['a', 'c']);
      expect(nombreFiltresRadar(distanceMax: 10, prixMin: 1), 2);
      expect(texteAlerte({'distanceMax': 20, 'metiers': ['Plomberie']}), 'Alerte : 20 km · Plomberie');
    });

    testWidgets('page Radar : solde de jetons, carte, filtres et « Me prévenir » (n° 33 et 35)', (tester) async {
      tester.view.physicalSize = const Size(430, 2000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final web = _Web()..jetons = {'solde': 12, 'reserves': 3};
      await tester.pumpWidget(ProviderScope(
        overrides: [
          proKojiWebProvider.overrideWithValue(web),
          proRadarProvider.overrideWith((ref) async => [_offre('a', ttc: 3000, position: true), _offre('b', ttc: 12000)]),
        ],
        child: MaterialApp(theme: KojiTheme.light(KojiAppKind.entreprise), home: const ProRadarListeScreen(fondCarte: fondUni)),
      ));
      await tester.pumpAndSettle();
      expect(find.textContaining('12 jetons disponibles · 3 réservés'), findsWidgets);
      expect(find.byType(RadarCarte), findsOneWidget);
      await tester.tap(find.text('Filtres'));
      await tester.pumpAndSettle();
      await tester.enterText(find.widgetWithText(TextField, 'Prix à vos prix, de (€ TTC)'), '5000');
      await tester.pumpAndSettle();
      expect(find.text('Chantier a'), findsNothing);
      expect(find.text('Chantier b'), findsOneWidget);
      expect(find.text('Filtres · 1'), findsOneWidget);
      // « Me prévenir » demande une distance ou un métier, comme le site.
      final bouton = find.widgetWithText(OutlinedButton, 'Me prévenir des nouveaux chantiers comme ceux-ci');
      expect(tester.widget<OutlinedButton>(bouton).onPressed, isNull);
      await tester.tap(find.text('Toute ma zone'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('20 km au plus').last);
      await tester.pumpAndSettle();
      await tester.tap(bouton);
      await tester.pumpAndSettle();
      expect(web.alertes, [
        {'distanceMax': 20, 'metiers': <String>[]},
      ]);
      expect(find.textContaining('Alerte enregistrée'), findsOneWidget);
      expect(find.text('Alerte : 20 km'), findsOneWidget);
    });
  });
}
