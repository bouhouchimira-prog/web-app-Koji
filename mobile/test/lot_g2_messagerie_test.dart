import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:koji/app/koji_app_config.dart';
import 'package:koji/app/koji_pro_api.dart';
import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/screens/client_messages_inbox_screen.dart';
import 'package:koji/apps/entreprise/pro_home/pro_home_data.dart' show RadarOffre, proRadarProvider;
import 'package:koji/apps/entreprise/radar/pro_radar_liste.dart';
import 'package:koji/apps/entreprise/radar/pro_radar_screens.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/depenses/depenses_logic.dart' show Json;
import 'package:koji/features/marketplace/agenda_ics.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';
import 'package:koji/features/messages_pro/messages_pro.dart';

import 'client_charte_support.dart';

// Lot G2 (2 déc. 2026), messagerie et mise en relation : « vu », pièces
// jointes, autre créneau, relance, page Radar du menu, « Ajouter à mon
// agenda », mention « le texte original fait foi ». Rien ne part sur le
// réseau.

class _Repo extends MessagesRepository {
  _Repo(this.donnees) : super(KojiProApi(tokenProvider: () async => 'test'));
  final Json donnees;
  final appels = <String>[];
  @override
  Future<Json> liste() async => {'fils': [], 'compteurs': {}};
  @override
  Future<Json> fil(String cle) async => donnees;
  @override
  Future<Json> proposerCreneau(String offreId, DateTime quand) async {
    appels.add('creneau $offreId');
    return {'ok': true};
  }
}

final _api = KojiProApi(
  tokenProvider: () async => 'test',
  httpClient: MockClient((r) async => http.Response(jsonEncode({'cles': []}), 200, headers: {'content-type': 'application/json'})),
);

Json _filRadar() => {
      'fil': {'cle': 'radar:o1', 'titre': 'Laura M.', 'sousTitre': "Salle d'eau", 'quoteId': '', 'offreId': 'o1', 'vuId': 'm2'},
      'jours': [
        {'jour': '2026-12-01', 'titre': "Aujourd'hui", 'messages': [
          {'id': 'm1', 'texte': 'Voici la photo du receveur.', 'heure': '8 h', 'entreprise': false, 'pieces': [{'nom': 'receveur.jpg', 'type': 'image/jpeg', 'url': 'https://exemple.test/r.jpg'}]},
          {'id': 'm2', 'texte': 'Merci, je regarde.', 'heure': '9 h', 'entreprise': true},
        ]},
      ],
      'contexte': const {},
      'reponses': const [],
    };

RadarOffre _offre(String id, {String metier = 'Plomberie', double? km, int? ttc, int jetons = 3, String cree = '2026-12-01T08:00:00Z'}) => RadarOffre(data: {
      'id': id,
      'description': 'Rénovation de la salle de bain',
      'metier': metier,
      'address': '75010 Paris',
      'distanceKm': km,
      'jetons': jetons,
      'places': {'prises': 1, 'max': 3},
      'createdAt': cree,
      if (ttc != null) 'prixRecommande': {'ttc': ttc},
    });

void main() {
  setUpAll(() async {
    await initializeDateFormatting('fr_FR');
  });
  setUp(() {
    KojiAppConfig.use(KojiAppKind.entreprise);
    SharedPreferences.setMockInitialValues({});
  });

  group('Koji Pro', () {
    testWidgets('fil Radar : « vu », pièce jointe, autre créneau, photo à joindre', (tester) async {
      tester.view.physicalSize = const Size(430, 2400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final repo = _Repo(_filRadar());
      await tester.pumpWidget(ProviderScope(
        overrides: [messagesRepositoryProvider.overrideWithValue(repo), kojiProApiProvider.overrideWithValue(_api)],
        child: MaterialApp(theme: KojiTheme.light(KojiAppKind.entreprise), home: const FilScreen(cle: 'radar:o1')),
      ));
      await tester.pumpAndSettle();
      expect(find.text('9 h · vu'), findsOneWidget);
      expect(find.text('8 h'), findsOneWidget);
      expect(find.text('receveur.jpg'), findsOneWidget);
      expect(find.text('Joindre une photo ou un PDF'), findsOneWidget);
      expect(find.text('Réécrire avec Koji'), findsOneWidget);
      await tester.tap(find.text('Proposer un autre créneau'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();
      expect(repo.appels, ['creneau o1']);
    });

    test('heureEtVu et pièces : seulement le message vu, seulement les pièces nommées', () {
      expect(heureEtVu({'id': 'a', 'heure': '9 h'}, {'vuId': 'a'}), '9 h · vu');
      expect(heureEtVu({'id': 'b', 'heure': '9 h'}, {'vuId': 'a'}), '9 h');
      expect(heureEtVu({'id': 'a', 'heure': '9 h'}, {}), '9 h');
      expect(piecesDuMessage({'pieces': [{'nom': 'a.pdf'}, {'nom': ''}, 'x']}).length, 1);
    });

    testWidgets('mes positions : « Ouvrir le fil » et « Relancer » quand c\'est possible', (tester) async {
      final fils = <String>[];
      final relances = <String>[];
      tester.view.physicalSize = const Size(390 * 3, 844 * 3);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(
        home: ProMesPositionsView(
          donnees: const {
            'jetons': {'solde': 4},
            'positions': [
              {'offerId': 'a', 'titre': 'Salle de bain', 'etat': 'attente', 'libelle': 'En attente', 'etape': 'Proposition envoyée', 'fil': 'radar:a', 'relance': {'possible': true}, 'jetons': {'texte': '3 jetons réservés'}},
              {'offerId': 'b', 'titre': 'Peinture', 'etat': 'attente', 'libelle': 'En attente', 'etape': 'Le client a répondu', 'fil': 'radar:b', 'relance': {'possible': false}, 'jetons': {'texte': '2 jetons réservés'}},
              {'offerId': 'c', 'titre': 'Tableau', 'etat': 'expiree', 'libelle': 'Expirée', 'etape': 'Expirée', 'termine': true, 'jetons': {'texte': '1 jeton rendu'}},
            ],
          },
          onOuvrir: (_) {},
          onPreparerVisite: (_) {},
          onOuvrirFil: (p) => fils.add('${p['fil']}'),
          onRelancer: (p) => relances.add('${p['offerId']}'),
        ),
      ));
      await tester.pumpAndSettle();
      expect(find.text('Ouvrir le fil'), findsNWidgets(2));
      expect(find.text('Relancer'), findsOneWidget);
      await tester.tap(find.text('Relancer'));
      await tester.tap(find.text('Ouvrir le fil').last);
      expect(relances, ['a']);
      expect(fils, ['radar:b']);
    });

    test('page Radar : onglets, tri, distance, métier, recherche', () {
      final maintenant = DateTime.parse('2026-12-02T10:00:00Z');
      final offres = [
        _offre('a', km: 4, ttc: 3000, jetons: 2, cree: '2026-12-01T20:00:00Z'),
        _offre('b', metier: 'Peinture', km: 18, ttc: 9000, jetons: 6, cree: '2026-11-25T08:00:00Z'),
        _offre('c', km: null, jetons: 3, cree: '2026-11-28T08:00:00Z'),
      ];
      List<String> ids(List<RadarOffre> l) => l.map((o) => o.id).toList();
      expect(ids(filtrerRadar(offres, maintenant: maintenant)), ['a', 'c', 'b']);
      expect(ids(filtrerRadar(offres, onglet: 'nouveaux', maintenant: maintenant)), ['a']);
      expect(ids(filtrerRadar(offres, tri: 'distance', maintenant: maintenant)), ['a', 'b', 'c']);
      expect(ids(filtrerRadar(offres, tri: 'montant', maintenant: maintenant)), ['b', 'a', 'c']);
      expect(ids(filtrerRadar(offres, tri: 'jetons', maintenant: maintenant)), ['a', 'c', 'b']);
      expect(ids(filtrerRadar(offres, distanceMax: 10, maintenant: maintenant)), ['a', 'c']);
      expect(ids(filtrerRadar(offres, metier: 'peinture', maintenant: maintenant)), ['b']);
      expect(ids(filtrerRadar(offres, recherche: 'paris', maintenant: maintenant)).length, 3);
    });

    testWidgets('page Radar du menu : la liste, et « Aucun chantier » sans résultat', (tester) async {
      tester.view.physicalSize = const Size(430, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(ProviderScope(
        overrides: [proRadarProvider.overrideWith((ref) async => [_offre('a', km: 4, ttc: 3000)])],
        child: MaterialApp(theme: KojiTheme.light(KojiAppKind.entreprise), home: const ProRadarListeScreen()),
      ));
      await tester.pumpAndSettle();
      expect(find.text('Radar des chantiers'), findsWidgets);
      expect(find.text('Rénovation de la salle de bain'), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'électricité');
      await tester.pumpAndSettle();
      expect(find.text('Aucun chantier ne correspond'), findsOneWidget);
    });
  });

  group('Koji (client)', () {
    setUpAll(chargerPolicesClient);
    test('.ics : événement, rappel, échappement, lignes courtes', () {
      final ics = visiteIcs(debut: '2026-12-04T13:00:00.000Z', uid: 'o1-p1', titre: 'Visite · Carrelages, Rhône', lieu: '12 rue X; Lyon', description: 'é' * 200, maintenant: DateTime.utc(2026, 12, 2, 10));
      expect(ics, startsWith('BEGIN:VCALENDAR\r\n'));
      expect(ics, contains('DTSTART:20261204T130000Z\r\n'));
      expect(ics, contains('DTEND:20261204T140000Z\r\n'));
      expect(ics, contains(r'SUMMARY:Visite · Carrelages\, Rhône'));
      expect(ics, contains(r'LOCATION:12 rue X\; Lyon'));
      expect(ics, contains('UID:o1-p1@getkoji.io'));
      for (final l in ics.split('\r\n')) {
        expect(utf8.encode(l).length, lessThanOrEqualTo(75));
      }
      expect(visiteIcs(debut: 'x'), '');
      expect(nomFichierIcs('2026-12-04T13:00:00.000Z'), 'visite-2026-12-04.ics');
    });

    test('visites confirmées à venir ; « vu » sous le dernier message envoyé', () {
      final messages = <Map<String, dynamic>>[
        {'id': 'p1', 'kind': 'rdv_proposal', 'rdvDate': '2026-12-04T13:00:00Z'},
        {'id': 'r1', 'kind': 'rdv_response', 'respondsToId': 'p1', 'rdvStatus': 'accepted'},
        {'id': 'p2', 'kind': 'rdv_proposal', 'rdvDate': '2026-12-05T13:00:00Z'},
        {'id': 'r2', 'kind': 'rdv_response', 'respondsToId': 'p2', 'rdvStatus': 'declined'},
      ];
      expect(visitesConfirmees(messages, DateTime.utc(2026, 12, 2)), [{'id': 'p1', 'rdvDate': '2026-12-04T13:00:00Z'}]);
      final fil = {
        'vuParEntrepriseLe': '2026-12-02T09:00:00Z',
        'messages': [
          {'id': 'a', 'senderType': 'particulier', 'createdAt': '2026-12-02T08:00:00Z'},
          {'id': 'b', 'senderType': 'entreprise', 'createdAt': '2026-12-02T08:30:00Z'},
        ],
      };
      expect(dernierVuClient(fil), 'a');
      expect(dernierVuClient({...fil, 'vuParEntrepriseLe': '2026-12-02T07:00:00Z'}), '');
      expect(dernierVuClient({'messages': fil['messages']}), '');
    });

    testWidgets('fil : lu envoyé, « vu », « Ajouter à mon agenda », « le texte original fait foi »', (tester) async {
      cadreTelephone(tester);
      final lus = <String>[];
      final agenda = <String>[];
      final fil = {
        'offerId': 'radar-17',
        'entrepriseUserId': 'ent-abl',
        'entrepriseSnapshot': {'raisonSociale': 'ABL Expert Renov'},
        'offre': {'description': 'Salle de bain, Paris 10e', 'address': '12 rue des Vinaigriers, 75010 Paris'},
        'vuParEntrepriseLe': '2026-11-18T09:00:00',
        'messages': [
          {'id': 'm1', 'senderType': 'entreprise', 'kind': 'rdv_proposal', 'message': 'Proposition de visite : vendredi 21 novembre à 9 h.', 'rdvDate': '2026-11-21T09:00:00', 'createdAt': '2026-11-18T07:00:00'},
          {'id': 'm2', 'senderType': 'particulier', 'kind': 'rdv_response', 'respondsToId': 'm1', 'rdvStatus': 'accepted', 'message': 'Rendez-vous confirmé.', 'createdAt': '2026-11-18T07:40:00'},
        ],
      };
      await tester.pumpWidget(ProviderScope(
        overrides: [
          kojiWebApiClientProvider.overrideWithValue(ApiConnectee()),
          marketplaceRepositoryProvider.overrideWithValue(DepotSimule(fils: [fil])),
          clientFilLuProvider.overrideWithValue((cle) async => lus.add(cle)),
          ajouterAgendaProvider.overrideWithValue((contenu, nom) async => agenda.add('$nom ${contenu.contains('LOCATION:12 rue des Vinaigriers\\, 75010 Paris')}')),
        ],
        child: MaterialApp(theme: KojiTheme.light(), home: ClientMessagesInboxScreen(fil: 'radar-17:ent-abl', maintenant: DateTime(2026, 11, 18, 10))),
      ));
      await tester.pumpAndSettle();
      expect(lus, ['radar-17:ent-abl']);
      expect(find.textContaining('· vu'), findsOneWidget);
      expect(find.textContaining('le texte original fait foi'), findsOneWidget);
      // Le jour de la visite, pas seulement l'heure (recette du 5 déc.).
      expect(find.textContaining('Visite confirmée · sam. 21 nov. 09:00'), findsOneWidget);
      expect(find.text('Joindre une photo ou un PDF'), findsOneWidget);
      await tester.tap(find.textContaining('Ajouter à mon agenda'));
      await tester.pumpAndSettle();
      expect(agenda, ['visite-2026-11-21.ics true']);
    });
  });
}
