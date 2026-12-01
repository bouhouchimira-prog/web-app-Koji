import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_shell.dart';
import 'package:koji/apps/client/screens/client_messages_inbox_screen.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

import 'client_charte_support.dart';

// « Messages » (maquette CLI-03) : fils par entreprise, bulles, saisie.
// Dépôt du site simulé, horloge figée au 18 nov. 2026 à 10 h.

final _maintenant = DateTime(2026, 11, 18, 10);

Map<String, dynamic> _filAbl(
        {bool nonLu = false,
        bool photos = false,
        String adresse = '12 rue des Vinaigriers, 75010 Paris'}) =>
    {
      'offerId': 'radar-17',
      'entrepriseUserId': 'ent-abl',
      'entrepriseSnapshot': {'raisonSociale': 'ABL Expert Renov'},
      'offre': {
        'description': 'Salle de bain, Paris 10e',
        // Vide : demande publiée avec la ville seule (maquette PRO-13.5).
        'address': adresse,
        'status': 'Active',
      },
      'unread': nonLu,
      'messages': [
        {
          'id': 'm1',
          'senderType': 'entreprise',
          'message':
              'Le receveur est posé. Demain je fais la faïence du mur du fond.',
          'kind': 'text',
          'createdAt': '2026-11-17T18:42:00',
        },
        {
          'id': 'm2',
          'senderType': 'particulier',
          'message': 'Parfait, merci ! Le gardien sera là avant 12 h vendredi.',
          'kind': 'text',
          'createdAt': '2026-11-18T07:40:00',
        },
        {
          'id': 'm3',
          'senderType': 'entreprise',
          'message': 'Proposition de visite : vendredi 21 novembre à 9 h.',
          'kind': 'rdv_proposal',
          'rdvDate': '2026-11-21T09:00:00',
          'createdAt': '2026-11-18T07:52:00',
        },
        if (photos)
          {
            'id': 'm4',
            'senderType': 'entreprise',
            'message': "Demande d'accès aux photos du chantier.",
            'kind': 'photo_request',
            'createdAt': '2026-11-18T08:00:00',
          },
      ],
    };

Map<String, dynamic> _filEst() => {
      'offerId': 'radar-9',
      'entrepriseUserId': 'ent-est',
      'entrepriseSnapshot': {'raisonSociale': 'Rénov Est'},
      'offre': {'description': 'Peinture du séjour'},
      'unread': false,
      'messages': [
        {
          'id': 'e1',
          'senderType': 'particulier',
          'message': 'Merci pour votre réponse, bonne continuation.',
          'kind': 'text',
          'createdAt': '2026-11-16T09:00:00',
        },
      ],
    };

// Fil d'un devis signé (quote_messages), lu par /api/client/messages.
Map<String, dynamic> _filDevis({bool nonLu = false}) => {
      'type': 'devis',
      'cle': 'devis:q1',
      'quoteId': 'q1',
      'entrepriseUserId': 'ent-abl',
      'entrepriseSnapshot': {'raisonSociale': 'ABL Expert Renov'},
      'offre': {'titre': 'Salle de bain, Paris 10e'},
      'bloque': false,
      'aDesPhotos': false,
      'unread': nonLu,
      'messages': [
        {
          'id': 'd1',
          'senderType': 'entreprise',
          'message': 'Rui C. : le receveur est posé.',
          'kind': 'text',
          'auteur': 'Rui C.',
          'pieces': [
            {'nom': 'Attestation décennale.pdf', 'url': '/api/client/fichiers/f1'},
          ],
          'createdAt': '2026-11-18T08:10:00',
        },
      ],
    };

// Demande envoyée depuis la KojiPage d'une entreprise, visite proposée.
Map<String, dynamic> _filKojiPage({bool demanderAdresse = true}) => {
      'type': 'kojipage',
      'cle': 'kojipage:l1',
      'leadId': 'l1',
      'entrepriseUserId': 'ent-est',
      'entrepriseSnapshot': {'raisonSociale': 'Rénov Est'},
      'offre': {'titre': 'Peinture du séjour', 'address': ''},
      'demanderAdresse': demanderAdresse,
      'bloque': false,
      'unread': false,
      'messages': [
        {
          'id': 'k1',
          'senderType': 'entreprise',
          'message': 'Je peux passer jeudi à 9 h.',
          'kind': 'rdv_proposal',
          'rdvDate': '2026-11-20T09:00:00',
          'traduction': {
            'langue': 'portugais',
            'original': 'Posso passar quinta às 9 h.',
            'sens': 'ltr'
          },
          'createdAt': '2026-11-18T08:30:00',
        },
      ],
    };

Widget _ecran(DepotSimule depot, {String? fil, bool coquille = false}) {
  final ecran = ClientMessagesInboxScreen(fil: fil, maintenant: _maintenant);
  return ProviderScope(
    overrides: [
      kojiWebApiClientProvider.overrideWithValue(ApiConnectee()),
      marketplaceRepositoryProvider.overrideWithValue(depot),
    ],
    child: MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: KojiTheme.light(),
      home: coquille
          ? ClientShell(location: '/client/messages', child: ecran)
          : ecran,
    ),
  );
}

void main() {
  setUpAll(chargerPolicesClient);

  testWidgets('liste : un fil par entreprise, aperçu, date, non lu',
      (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(fils: [_filAbl(nonLu: true), _filEst()]);
    await tester.pumpWidget(_ecran(depot));
    await tester.pumpAndSettle();

    expect(find.text('Messages'), findsOneWidget);
    expect(find.text('1 fil non lu'), findsOneWidget);
    expect(find.text('ABL Expert Renov'), findsOneWidget);
    expect(find.text('Proposition de visite : vendredi 21 novembre à 9 h.'),
        findsOneWidget);
    expect(find.text('07:52'), findsOneWidget);
    expect(find.text('Rénov Est'), findsOneWidget);
    expect(find.text('Vous · Merci pour votre réponse, bonne continuation.'),
        findsOneWidget);
    expect(find.text('lun.'), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp(r'^Non lu')), findsOneWidget);
    // Les messages ne portent pas de traduction : rien n'en parle.
    expect(find.textContaining('tradui'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      'ouvrir un fil non lu : bulles, et ses notifications passent en lues',
      (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(fils: [
      _filAbl(nonLu: true),
      _filEst()
    ], notifications: [
      {
        'id': 'n1',
        'type': 'radar.message',
        'read': false,
        'offerId': 'radar-17',
        'entrepriseUserId': 'ent-abl',
      },
      {
        'id': 'n2',
        'type': 'radar.message',
        'read': false,
        'offerId': 'radar-9',
        'entrepriseUserId': 'ent-est',
      },
    ]);
    await tester.pumpWidget(_ecran(depot));
    await tester.pumpAndSettle();

    await tester.tap(find.text('ABL Expert Renov'));
    await tester.pumpAndSettle();

    // Barre : l'entreprise et la demande ; bulles reçues et envoyée.
    expect(find.text('Salle de bain, Paris 10e'), findsOneWidget);
    final recue = tester.widget<ClBulle>(find.widgetWithText(ClBulle,
        'Le receveur est posé. Demain je fais la faïence du mur du fond.'));
    expect(recue.envoyee, isFalse);
    expect(recue.note, 'hier 18:42');
    final envoyee = tester.widget<ClBulle>(find.widgetWithText(
        ClBulle, 'Parfait, merci ! Le gardien sera là avant 12 h vendredi.'));
    expect(envoyee.envoyee, isTrue);
    expect(envoyee.note, '07:40');
    expect(find.text('Écrire un message…'), findsOneWidget);
    expect(depot.appels, ['lu:n1']);

    // « ‹ » revient à la liste.
    await tester.tap(find.bySemanticsLabel('Retour'));
    await tester.pumpAndSettle();
    expect(find.text('Rénov Est'), findsOneWidget);
  });

  testWidgets('écrire, répondre à la visite, montrer les photos',
      (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(fils: [_filAbl(photos: true)]);
    await tester.pumpWidget(_ecran(depot, fil: 'radar-17:ent-abl'));
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField), 'Je serai là à 9 h.');
    await tester.tap(find.bySemanticsLabel('Envoyer'));
    await tester.pumpAndSettle();
    expect(depot.appels.last, 'message:radar-17:ent-abl:Je serai là à 9 h.');
    expect(find.text('Je serai là à 9 h.'), findsNothing);

    await tester.tap(find.widgetWithText(ClBouton, 'Accepter'));
    await tester.pumpAndSettle();
    expect(depot.appels.last, 'rdv:m3:true');

    await tester.tap(
        find.widgetWithText(ClBouton, 'Montrer mes photos à ABL Expert Renov'));
    await tester.pumpAndSettle();
    expect(depot.appels.last, 'photos:radar-17:ent-abl');
  });

  testWidgets(
      "visite sur une demande publiée avec la ville seule : l'adresse exacte "
      "est demandée avant d'accepter", (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(fils: [_filAbl(adresse: '')]);
    await tester.pumpWidget(_ecran(depot, fil: 'radar-17:ent-abl'));
    await tester.pumpAndSettle();

    // Annuler : rien ne part.
    await tester.tap(find.widgetWithText(ClBouton, 'Accepter'));
    await tester.pumpAndSettle();
    expect(find.text('Adresse exacte du chantier'), findsOneWidget);
    expect(find.text('Donnée à cette entreprise seulement, pour la visite.'),
        findsOneWidget);
    await tester.tap(find.widgetWithText(ClBouton, 'Annuler'));
    await tester.pumpAndSettle();
    expect(depot.appels, isEmpty);

    // Trop court : la fenêtre le dit et reste ouverte.
    await tester.tap(find.widgetWithText(ClBouton, 'Accepter'));
    await tester.pumpAndSettle();
    final champ = find.descendant(
        of: find.byType(Dialog), matching: find.byType(TextField));
    await tester.enterText(champ, '12');
    await tester.tap(find.widgetWithText(ClBouton, 'Confirmer la visite'));
    await tester.pumpAndSettle();
    expect(find.textContaining('numéro, rue et ville'), findsOneWidget);
    expect(depot.appels, isEmpty);

    await tester.enterText(champ, '12 rue des Vinaigriers, 75010 Paris');
    await tester.tap(find.widgetWithText(ClBouton, 'Confirmer la visite'));
    await tester.pumpAndSettle();
    expect(find.byType(Dialog), findsNothing);
    expect(depot.appels.last,
        'rdv:m3:true:12 rue des Vinaigriers, 75010 Paris');
  });

  testWidgets(
      'refuser une visite ne demande pas l\'adresse ; refus « adresse_requise » '
      'du site : son message dans la fenêtre, puis la visite part',
      (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(fils: [_filAbl(adresse: '')]);
    await tester.pumpWidget(_ecran(depot, fil: 'radar-17:ent-abl'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ClBouton, 'Refuser'));
    await tester.pumpAndSettle();
    expect(find.byType(Dialog), findsNothing);
    expect(depot.appels.last, 'rdv:m3:false');

    // L'app croit l'adresse connue (« 75010 Paris ») mais le site la réclame.
    final depot2 = DepotSimule(fils: [_filAbl(adresse: '75010 Paris')])
      ..adresseExigee = true;
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(_ecran(depot2, fil: 'radar-17:ent-abl'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ClBouton, 'Accepter'));
    await tester.pumpAndSettle();
    expect(depot2.appels, ['rdv-refusé:m3']);
    expect(
        find.text("Indiquez l'adresse exacte du chantier : elle est donnée à "
            'cette entreprise seulement, pour la visite.'),
        findsOneWidget);
    await tester.enterText(
        find.descendant(
            of: find.byType(Dialog), matching: find.byType(TextField)),
        '3 passage Brady, 75010 Paris');
    await tester.tap(find.widgetWithText(ClBouton, 'Confirmer la visite'));
    await tester.pumpAndSettle();
    expect(depot2.appels.last, 'rdv:m3:true:3 passage Brady, 75010 Paris');
    expect(find.byType(Dialog), findsNothing);
  });

  testWidgets('erreur d\'envoi : le message du site s\'affiche',
      (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(
      fils: [_filAbl()],
      erreurEnvoi: KojiWebApiException(400, 'Message trop long.'),
    );
    await tester.pumpWidget(_ecran(depot, fil: 'radar-17:ent-abl'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Bonjour');
    await tester.tap(find.bySemanticsLabel('Envoyer'));
    await tester.pumpAndSettle();
    expect(find.text('Message trop long.'), findsOneWidget);
  });

  testWidgets('« Voir la demande » mène au détail de la demande',
      (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(fils: [_filAbl()]);
    final router = GoRouter(
      initialLocation: '/client/messages?fil=radar-17:ent-abl',
      routes: [
        GoRoute(
          path: '/client/messages',
          builder: (_, s) => ClientMessagesInboxScreen(
              fil: s.uri.queryParameters['fil'], maintenant: _maintenant),
        ),
        GoRoute(
          path: '/client/marketplace/:offerId',
          builder: (_, s) => Scaffold(body: Text('→ ${s.uri}')),
        ),
      ],
    );
    await tester.pumpWidget(ProviderScope(
      overrides: [
        kojiWebApiClientProvider.overrideWithValue(ApiConnectee()),
        marketplaceRepositoryProvider.overrideWithValue(depot),
      ],
      child: MaterialApp.router(theme: KojiTheme.light(), routerConfig: router),
    ));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Voir la demande : visite, photos, paiements'));
    await tester.pumpAndSettle();
    expect(find.text('→ /client/marketplace/radar-17'), findsOneWidget);
  });

  test('clé et sorte d\'un fil : celles du site, sinon demande:entreprise', () {
    expect(cleFil(_filDevis()), 'devis:q1');
    expect(typeFil(_filDevis()), 'devis');
    expect(cleFil(_filAbl()), 'radar-17:ent-abl');
    expect(typeFil(_filAbl()), 'radar');
    expect(cleFil({..._filAbl(), 'type': 'radar', 'cle': 'radar-17:ent-abl'}),
        'radar-17:ent-abl');
  });

  testWidgets(
      'fil d\'un devis : pièces jointes, envoi par le site, pas de Bloquer ni '
      'de « Voir la demande »', (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(fils: [_filAbl(), _filDevis()]);
    await tester.pumpWidget(_ecran(depot, fil: 'devis:q1'));
    await tester.pumpAndSettle();

    expect(find.text('Rui C. : le receveur est posé.'), findsOneWidget);
    expect(find.text('Attestation décennale.pdf'), findsOneWidget);
    expect(find.text('Voir la demande : visite, photos, paiements'),
        findsNothing);
    expect(find.text('Voir le devis et le chantier'), findsOneWidget);

    await tester.tap(find.byTooltip('Signaler la conversation'));
    await tester.pumpAndSettle();
    expect(find.text('Signaler la conversation'), findsWidgets);
    expect(find.text('Bloquer cette entreprise'), findsNothing);
    await tester.tapAt(const Offset(5, 5));
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField), 'Merci, à jeudi.');
    await tester.tap(find.bySemanticsLabel('Envoyer'));
    await tester.pumpAndSettle();
    expect(depot.appels.last, 'fil:devis:q1:Merci, à jeudi.');
  });

  testWidgets(
      'devis sans message encore (« Écrire à l\'entreprise ») : le fil '
      's\'ouvre vide et le premier message part', (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(fils: [_filAbl()]);
    await tester.pumpWidget(_ecran(depot, fil: 'devis:q9'));
    await tester.pumpAndSettle();
    expect(find.text('Écrire un message…'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'Bonjour');
    await tester.tap(find.bySemanticsLabel('Envoyer'));
    await tester.pumpAndSettle();
    expect(depot.appels.last, 'fil:devis:q9:Bonjour');
  });

  testWidgets(
      'ouvrir un fil de devis non lu : ses notifications « company.reply » '
      'passent en lues', (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(fils: [
      _filDevis(nonLu: true)
    ], notifications: [
      {'id': 'n1', 'type': 'company.reply', 'read': false, 'quoteId': 'q1'},
      {'id': 'n2', 'type': 'company.reply', 'read': false, 'quoteId': 'q2'},
      {
        'id': 'n3',
        'type': 'radar.message',
        'read': false,
        'offerId': 'radar-17',
        'entrepriseUserId': 'ent-abl'
      },
    ]);
    await tester.pumpWidget(_ecran(depot));
    await tester.pumpAndSettle();
    await tester.tap(find.text('ABL Expert Renov'));
    await tester.pumpAndSettle();
    expect(depot.appels, ['lu:n1']);
  });

  testWidgets(
      'fil KojiPage : « voir l\'original », visite acceptée avec l\'adresse '
      'exacte demandée par le site', (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(fils: [_filKojiPage()]);
    await tester.pumpWidget(_ecran(depot, fil: 'kojipage:l1'));
    await tester.pumpAndSettle();

    expect(find.textContaining('traduit du portugais'), findsOneWidget);
    await tester.tap(find.textContaining("voir l'original"));
    await tester.pumpAndSettle();
    expect(find.text('Original : Posso passar quinta às 9 h.'), findsOneWidget);

    await tester.tap(find.widgetWithText(ClBouton, 'Accepter'));
    await tester.pumpAndSettle();
    expect(find.text('Adresse exacte du chantier'), findsOneWidget);
    await tester.enterText(
        find.descendant(
            of: find.byType(Dialog), matching: find.byType(TextField)),
        '3 passage Brady, 75010 Paris');
    await tester.tap(find.widgetWithText(ClBouton, 'Confirmer la visite'));
    await tester.pumpAndSettle();
    expect(depot.appels.last,
        'rdv-fil:kojipage:l1:k1:true:3 passage Brady, 75010 Paris');

    // Sans adresse à demander, Refuser part tout de suite.
    final depot2 = DepotSimule(fils: [_filKojiPage(demanderAdresse: false)]);
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(_ecran(depot2, fil: 'kojipage:l1'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ClBouton, 'Refuser'));
    await tester.pumpAndSettle();
    expect(depot2.appels.last, 'rdv-fil:kojipage:l1:k1:false');
  });

  testWidgets(
      'image de référence : fil ouvert, cadre téléphone avec la barre du bas',
      (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(fils: [_filAbl(), _filEst()]);
    await tester
        .pumpWidget(_ecran(depot, fil: 'radar-17:ent-abl', coquille: true));
    await tester.pumpAndSettle();

    expect(find.byType(ClientBottomBar), findsOneWidget);
    await expectLater(find.byType(ClientShell),
        matchesGoldenFile('goldens/cli03_messages.png'));
    expect(tester.takeException(), isNull);
  });
}
