import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_signature_pad.dart';
import 'package:koji/apps/client/signature_lien/client_signature_lien_screen.dart';
import 'package:koji/apps/client/signature_lien/signature_lien_api.dart';
import 'package:koji/apps/entreprise/devis/devis_envoi.dart';
import 'package:koji/apps/entreprise/devis/devis_suivi.dart';
import 'package:koji/apps/entreprise/devis/devis_versions.dart';
import 'package:koji/apps/entreprise/devis/pro_suivi_devis_view.dart';
import 'package:koji/apps/entreprise/devis/pro_versions_devis_screen.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_theme.dart';

import 'client_charte_support.dart';

// Lot G1 (audit signature du 1er déc.) : écran Versions de l'app Koji Pro
// (n° 28), « Modifier, version N » (n° 14), conditions envoyées et version
// (n° 17 et 70), « Envoyer pour signature » (n° 34), fil du devis (n° 71),
// aperçu sans PDF de l'app (n° 7), e-mail de l'exemplaire (n° 48).

Map<String, dynamic> _l(String id, String label, String room, num q, num ht) =>
    {'id': id, 'label': label, 'room': room, 'quantity': q, 'unit': 'u', 'totalHt': ht};

final _communes = [
  _l('01-1', 'Déposer la baignoire', 'Dépose et préparation', 1, 180), _l('01-2', 'Déposer le carrelage', 'Dépose et préparation', 19.4, 543.2),
  _l('01-3', 'Évacuer les gravats', 'Dépose et préparation', 1, 260), _l('02-1', "Créer l'alimentation", 'Plomberie', 1, 420),
  _l('02-3', 'Poser la colonne de douche', 'Plomberie', 1, 540), _l('03-1', 'Poser le carrelage au sol', 'Carrelage et faïence', 5.8, 551),
  _l('03-2', 'Poser la faïence', 'Carrelage et faïence', 19.4, 1707.2), _l('04-1', "Créer le circuit salle d'eau", 'Électricité', 1, 380),
  _l('04-0', 'Poser une prise', 'Électricité', 1, 0),
];
final _v1 = {'number': '001', 'sentAt': '2026-10-26T17:10:00Z', 'totalHt': 5486.2, 'totalTtc': 6034.82, 'lines': [
  ..._communes,
  _l('02-2', 'Receveur extra-plat 80 × 120', 'Plomberie', 1, 508.8),
  _l('04-2', 'Poser un sèche-serviettes électrique 500 W, fourni', 'Électricité', 1, 396),
]};
final _v2 = {'number': '002', 'sentAt': '2026-10-28T18:50:00Z', 'totalHt': 5271.4, 'totalTtc': 5798.54, 'lines': [
  ..._communes,
  _l('02-2', 'Receveur extra-plat 90 × 120', 'Plomberie', 1, 690),
]};

void main() {
  setUpAll(() => initializeDateFormatting('fr_FR'));

  group('règles (mêmes exemples que tests/unit/devis-versions.test.js)', () {
    test('message proposé et ce qui se met à jour seul', () {
      final e = ecartsVersions(_v1, _v2, tauxTva: 10);
      expect(
        messageVersion(client: 'Mme Lefèvre', numero: 2, ecarts: e, totalTtc: 5798.54),
        'Bonjour Mme Lefèvre, voici la version 2 du devis : « Poser un sèche-serviettes électrique 500 W, fourni » retiré '
        'et « Receveur extra-plat 90 × 120 » modifié. Le total passe à 5 798,54 € TTC. '
        'La version 1 reste consultable mais ne peut plus être signée.',
      );
      expect(
        noteMiseAJour(numero: 2, numeroDevis: '2026-041', acompteTtc: 1739.56, finValidite: '2026-11-27'),
        'Mis à jour avec la version 2 : acompte prévu (1 739,56 € TTC), liste des fournitures, validité (27 nov.). Numéro 2026-041 conservé.',
      );
      expect(messageVersion(numero: 1, totalTtc: 100), 'Bonjour, voici la version 1 du devis. Le total passe à 100,00 € TTC.');
    });

    test("l'historique dans l'ordre", () {
      final q = {'client': 'Mme Lefèvre', 'versions': [_v1, _v2], 'viewedAt': '2026-10-26T19:02:00Z'};
      final messages = [
        {'entreprise': false, 'auteur': 'Mme Lefèvre', 'le': '2026-10-27T08:15:00Z'},
        {'entreprise': true, 'le': '2026-10-27T09:00:00Z'},
      ];
      expect(historiqueDevis(q, messages: messages).map((e) => '${e.label} · ${e.quand}'), [
        'Version 1 envoyée · 26 oct., 18 h 10',
        'Vue par le client · 26 oct., 20 h 02',
        'Message de Mme Lefèvre · 27 oct., 9 h 15',
        'Version 2 envoyée · 28 oct., 19 h 50',
      ]);
    });

    test('« Envoyer pour signature » : écran d\'envoi tant que jamais envoyé, sinon relance', () {
      expect(envoiPourSignature({'status': 'Brouillon'}), 'envoi');
      expect(envoiPourSignature({'sentAt': '2026-10-28T18:50:00Z'}), 'relance');
    });

    test('prochaine version, comme le site', () {
      expect(prochaineVersion({'versions': [_v1, _v2]}), 3);
      expect(prochaineVersion({'versionNumber': '004'}), 5);
      expect(prochaineVersion({}), 2);
    });

    test("aperçu : plus de PDF fabriqué par l'app, un message clair hors ligne", () {
      expect(messageApercuIndisponible, contains('hors ligne'));
      expect(messageApercuIndisponible, contains('fabriqué par Koji'));
    });
  });

  testWidgets('suivi : « Modifier, version 3 », version, conditions envoyées, Versions et Messages', (tester) async {
    cadreTelephone(tester);
    var versions = 0;
    var messages = 0;
    await tester.pumpWidget(MaterialApp(
      home: ProSuiviDevisView(
        titre: 'Devis 2026-041',
        sousTitre: 'Salle de bain · Mme Lefèvre',
        devis: {
          'status': 'Envoye',
          'sentAt': '2026-10-28T18:50:00Z',
          'vatRate': 10,
          'validityDays': 30,
          'totalTtc': 5798.54,
          'versions': [_v1, _v2],
          'paymentMilestones': [
            {'label': 'Acompte à la signature', 'percent': 30},
            {'label': 'Solde — à la réception des travaux', 'percent': 70},
          ],
          'envoi': {'kojiClient': true, 'email': true},
        },
        lots: const [],
        totalHt: 5271.4,
        totalTtc: 5798.54,
        aujourdhui: '2026-10-29',
        onRetour: () {},
        onRelancer: () {},
        onModifier: () {},
        onPdf: () {},
        onVersions: () => versions++,
        onMessages: () => messages++,
      ),
    ));
    await tester.pumpAndSettle();
    expect(find.text('Modifier, version 3'), findsOneWidget);
    await tester.dragUntilVisible(find.text('Conditions envoyées'), find.byType(ListView), const Offset(0, -200));
    expect(find.text('2 · envoyée le 28 oct.'), findsOneWidget);
    expect(find.text('Lecture seule · v1 du 26 oct. remplacée'), findsOneWidget);
    expect(find.text('Validité'), findsOneWidget);
    expect(find.text('Canaux'), findsOneWidget);
    expect(find.text('Koji Client, e-mail'), findsOneWidget);
    await tester.tap(find.text('Voir les versions'));
    await tester.dragUntilVisible(find.text('Ouvrir'), find.byType(ListView), const Offset(0, -200));
    await tester.tap(find.text('Ouvrir'));
    expect((versions, messages), (1, 1));
    expect(tester.takeException(), isNull);
  });

  testWidgets('écran Versions : onglets, écarts, message proposé, historique, « Envoyer la version 3 »', (tester) async {
    cadreTelephone(tester);
    final brouillon = {
      'number': '003',
      'totalHt': 5371.4,
      'totalTtc': 5908.54,
      'lines': [..._communes, _l('02-2', 'Receveur extra-plat 90 × 120', 'Plomberie', 1, 690), _l('05-1', 'Poser un miroir', 'Finitions', 1, 100)],
    };
    String? envoye;
    var modifier = 0;
    await tester.pumpWidget(MaterialApp(
      home: ProVersionsDevisScreen(
        numeroDevis: '2026-041',
        client: 'Mme Lefèvre',
        devis: {'versions': [_v1, _v2], 'sentAt': '2026-10-28T18:50:00Z', 'viewedAt': '2026-10-26T19:02:00Z'},
        brouillon: brouillon,
        tauxTva: 10,
        acompteTtc: 1772.56,
        finValidite: '2026-11-28',
        chargerMessages: () async => [
          {'entreprise': false, 'auteur': 'Mme Lefèvre', 'texte': 'Pouvez-vous ajouter un miroir ?', 'le': '2026-10-29T08:00:00Z'},
        ],
        onModifier: () => modifier++,
        onEnvoyer: (m) => envoye = m,
      ),
    ));
    await tester.pumpAndSettle();
    expect(find.text('Version 1'), findsOneWidget);
    expect(find.text('Version 2'), findsOneWidget);
    expect(find.text('Version 3'), findsOneWidget);
    expect(find.text('en préparation'), findsOneWidget);
    expect(find.text('Ce qui change entre la version 2 et la version 3'), findsOneWidget);
    expect(find.text('Poser un miroir'), findsOneWidget);
    expect(find.text('+ 100,00'), findsWidgets);
    expect(find.textContaining('Mis à jour avec la version 3'), findsOneWidget);
    expect(find.textContaining('« Poser un miroir » ajouté'), findsOneWidget);

    await tester.dragUntilVisible(find.text('Historique'), find.byType(ListView), const Offset(0, -200));
    expect(find.text('Demande du client'), findsOneWidget);
    expect(find.text('« Pouvez-vous ajouter un miroir ? »'), findsOneWidget);
    expect(find.text('Version 1 envoyée'), findsOneWidget);
    expect(find.text('Vue par le client'), findsOneWidget);
    expect(find.text('Version 3 en préparation'), findsOneWidget);

    await tester.dragUntilVisible(find.text('Envoyer la version 3'), find.byType(ListView), const Offset(0, -200));
    await tester.tap(find.text("Modifier dans l'éditeur"));
    await tester.tap(find.text('Envoyer la version 3'));
    expect(modifier, 1);
    expect(envoye, startsWith('Bonjour Mme Lefèvre, voici la version 3 du devis'));

    // La version 1, en lecture : ses lignes et son total.
    await tester.dragUntilVisible(find.text('Version 1'), find.byType(ListView), const Offset(0, 200));
    await tester.tap(find.text('Version 1'));
    await tester.pumpAndSettle();
    expect(find.text('Version 1 · 11 lignes'), findsOneWidget);
    expect(find.text('remplacée', findRichText: true), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('écran Versions depuis le suivi : lecture seule, rien à envoyer', (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(MaterialApp(
      home: ProVersionsDevisScreen(
        numeroDevis: '2026-041',
        devis: {'versions': [_v1, _v2]},
        tauxTva: 10,
      ),
    ));
    await tester.pumpAndSettle();
    expect(find.text('Ce qui change entre la version 1 et la version 2'), findsOneWidget);
    expect(find.textContaining('Envoyer la version'), findsNothing);
    expect(find.text("Modifier dans l'éditeur"), findsNothing);
  });

  testWidgets("lien de signature : l'e-mail facultatif de l'exemplaire part avec la signature (n° 48)", (tester) async {
    cadreTelephone(tester);
    final api = _ApiLien();
    await tester.pumpWidget(ProviderScope(
      overrides: [
        kojiWebApiClientProvider.overrideWithValue(ApiDeconnectee()),
        signatureLienApiProvider.overrideWithValue(api),
      ],
      child: MaterialApp(theme: KojiTheme.light(), home: const ClientSignatureLienScreen(lien: 'Koji-AB12CD')),
    ));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).at(2), 'bon');
    await tester.pumpAndSettle();
    await tester.tap(find.text('Ouvrir le devis'));
    await tester.pumpAndSettle();
    final champ = find.widgetWithText(ClChamp, 'E-mail pour recevoir votre exemplaire (facultatif)');
    expect(champ, findsOneWidget);
    expect(find.text('Vide : s••••@••••.fr'), findsOneWidget);
    await tester.ensureVisible(champ);
    await tester.enterText(find.descendant(of: champ, matching: find.byType(TextField)), ' moi@exemple.fr ');
    await tester.ensureVisible(find.text("J'accepte le devis."));
    await tester.tap(find.text("J'accepte le devis."));
    final pave = find.byType(ClPaveSignature);
    await tester.ensureVisible(pave);
    await tester.pumpAndSettle();
    await tester.dragFrom(tester.getCenter(pave) - const Offset(80, 10), const Offset(160, 20));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.widgetWithText(ClBouton, 'Signer le devis'));
    await tester.runAsync(() async {
      await tester.tap(find.widgetWithText(ClBouton, 'Signer le devis'));
      for (var i = 0; i < 20 && api.signature == null; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 50));
      }
    });
    await tester.pumpAndSettle();
    expect(api.signature?['signerEmail'], 'moi@exemple.fr');
    expect(api.signature?['signerName'], 'S. Lefèvre');
  });

  // Mêmes exemples que tests/unit/lot-g1-auth-signature.test.js.
  test('suivi : « ouvert deux fois, dernière fois hier » (n° 11)', () {
    final q = {
      'status': 'Envoye',
      'signatureStatus': 'En attente',
      'sentAt': '2026-10-28T18:50:00Z',
      'viewedAt': '2026-10-28T09:00:00Z',
      'vuesNombre': 2,
      'derniereVueLe': '2026-10-28T20:12:00Z',
    };
    expect(noteSuivi(q, aujourdhui: '2026-10-29'),
        'Ouvert deux fois par le client, dernière fois hier à 21 h 12. Aucune question posée.');
    expect(noteSuivi({...q, 'vuesNombre': 1}, aujourdhui: '2026-10-29'),
        'Ouvert par le client hier à 10 h 00. Aucune question posée.');
    expect(foisEnLettres(12), '12 fois');
  });

  test("envoi sans e-mail : l'entreprise est prévenue, pas bloquée (audit 1, n° 8)", () {
    expect(avertissementSansEmail(kojiClient: true, adresse: ' '), startsWith('Sans e-mail, votre client'));
    expect(avertissementSansEmail(kojiClient: true, adresse: 'c@x.fr'), '');
    expect(avertissementSansEmail(kojiClient: false), '');
    expect(erreurEnvoi(kojiClient: true, email: false, sms: true, telephone: '0601020304'), '');
  });
}

class _ApiLien extends SignatureLienApi {
  Map<String, dynamic>? signature;

  @override
  Future<String> connexion({required String identifiant, required String motDePasse}) async => 'sig-1';

  @override
  Future<Map<String, dynamic>> lire(String jeton) async => {'quote': {'id': 'q1'}, 'vue': _vue(signe: false)};

  @override
  Future<Map<String, dynamic>> signer(String jeton, Map<String, dynamic> corps) async {
    signature = corps;
    return {'quote': {'id': 'q1'}, 'vue': _vue(signe: true), 'exemplaire': {'envoye': true}};
  }

  @override
  Future<Uint8List> pdf(String jeton) async => Uint8List(0);
}

Map<String, dynamic> _vue({required bool signe}) => {
      'devis': {
        'etat': signe ? 'signe' : 'a_signer',
        'titre': 'Devis 2026-041 · version 2',
        'entreprise': {'nom': 'ABL Expert Renov', 'detail': ''},
        'lignes': [
          {'cle': 'a', 'libelle': 'Dépose', 'quantite': '1', 'montantHt': '620,00 €', 'note': ''},
        ],
        'totaux': [
          {'libelle': 'Total TTC', 'montant': '744,00 €', 'fort': true},
        ],
        'totalTtc': '744,00 €',
        'acompte': null,
        'signeLe': signe ? '19 nov. 2026 à 09:12' : '',
        'retractation': null,
        'pdf': '/api/signatures/sig-1/pdf',
        'signature': signe
            ? null
            : {'retractation': '', 'mentionTva': null, 'demarrage': null, 'acceptation': "J'accepte le devis.", 'preuve': ''},
      },
      'nom': 'S. Lefèvre',
      'emailMasque': 's••••@••••.fr',
      'intro': '',
      'apres': signe ? {'texte': 'Signé.', 'etapes': const []} : null,
      'contact': null,
    };
