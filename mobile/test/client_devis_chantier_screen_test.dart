import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_chantier_widgets.dart';
import 'package:koji/apps/client/client_devis_demandes.dart';
import 'package:koji/apps/client/client_shell.dart';
import 'package:koji/apps/client/client_signature_pad.dart';
import 'package:koji/apps/client/screens/client_devis_chantier_screen.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

import 'client_charte_support.dart';

// Koji Client · « signer, suivre, payer » (maquette CLI-02) : la page d'un
// devis ou chantier du site. Réponses de /api/client/chantier/{id}
// simulées (forme de lib/chantier-client.js), rien ne part sur le réseau.

Map<String, dynamic> _devis({bool aSigner = true, bool mentionTva = true}) => {
      'etat': aSigner ? 'a_signer' : 'signe',
      'titreEcran': aSigner ? 'Devis à signer' : 'Devis signé',
      'numero': '2026-041',
      'version': 2,
      'titre': 'Devis 2026-041 · version 2',
      'date': '30 oct. 2026',
      'validite': aSigner ? "valable jusqu'au 29 nov." : '',
      'objet': 'Salle de bain · 12 rue des Vinaigriers, Paris 10e · logement de plus de 2 ans',
      'entreprise': {
        'nom': 'ABL Expert Renov',
        'detail': 'SAS · SIREN 812 345 678 · décennale Assureur, valable jusqu\'au 31 déc. 2026',
        'decennale': 'Assureur',
        'decennaleJusqua': '2026-12-31',
      },
      'lignes': [
        {'cle': 'a', 'libelle': "Dépose de l'existant et évacuation", 'lot': 'Salle de bain', 'quantite': '1', 'montantHt': '620,00 €', 'note': ''},
        {'cle': 'b', 'libelle': 'Plomberie : alimentation et évacuation du receveur', 'lot': 'Salle de bain', 'quantite': '1', 'montantHt': '980,00 €', 'note': ''},
        {'cle': 'c', 'libelle': 'Peinture plafond et porte', 'lot': 'Couloir', 'quantite': '1', 'montantHt': '211,40 €', 'note': 'variante, hors total'},
      ],
      'totaux': [
        {'libelle': 'Total HT', 'montant': '5 271,40 €'},
        {'libelle': 'TVA 10 % · logement de plus de 2 ans', 'montant': '527,14 €'},
        {'libelle': 'Total TTC', 'montant': '5 798,54 €', 'fort': true},
      ],
      'totalTtc': '5 798,54 €',
      'changements': {
        'texte': 'Ce qui change depuis la version 1 : − 236,28 € TTC, Meuble vasque modifié',
        'lignes': [
          {'type': 'Modifié', 'libelle': 'Meuble vasque', 'ecart': '− 236,28 €'},
        ],
        'avant': {'titre': 'Version 1', 'total': '6 034,82 €', 'lignes': []},
        'note': 'La version précédente reste consultable mais ne peut plus être signée.',
      },
      'acompte': {
        'titre': 'À régler à la signature',
        'montant': '1 739,56 €',
        'pourcent': '30 %',
        'detail': 'acompte 30 % · le reste en 2 fois (situation, solde)',
      },
      'signeLe': aSigner ? '' : '3 nov. 2026 à 09:12',
      'signataire': aSigner ? '' : 'S. Lefèvre',
      'retractation': aSigner
          ? null
          : {'etat': 'ouvert', 'fin': '2026-11-17', 'texte': "Vous pouvez annuler sans motif jusqu'au 17 novembre inclus, avec le formulaire joint au devis signé."},
      'pdf': '/api/client/quotes/q_41/pdf',
      'signature': aSigner
          ? {
              'retractation': 'Vous pourrez annuler sans motif pendant 14 jours après la signature.',
              'finRetractation': '2026-12-02',
              'mentionTva': mentionTva
                  ? {'libelle': "Logement de plus de 2 ans, à usage d'habitation (TVA 10 %)", 'texte': ''}
                  : null,
              'demarrage': {'libelle': 'Je demande que les travaux commencent le 12 novembre, avant la fin du délai', 'date': '2026-11-12'},
              'acceptation': "J'ai lu le devis et je l'accepte ; ma signature vaut accord sur ce devis.",
              'preuve': 'Horodatage, adresse de connexion, appareil et exemplaire PDF conservés par Koji comme preuve de signature.',
            }
          : null,
    };

Map<String, dynamic> _paiements() => {
      'lignes': [
        {'id': 'f1', 'titre': "Facture d'acompte KJ-2026-118", 'etat': 'paye', 'detail': 'payée le 9 nov.', 'montant': '1 739,56 €', 'pdf': '/api/client/factures/f1/pdf'},
        {'id': 'f2', 'titre': 'Facture intermédiaire KJ-2026-125', 'etat': 'a_payer', 'detail': 'à payer avant le 20 déc.', 'montant': '2 515,00 €', 'pdf': '/api/client/factures/f2/pdf'},
        {'id': 'a-venir', 'titre': 'Reste à facturer', 'etat': 'a_venir', 'detail': "situations et solde, selon l'avancement", 'montant': '1 543,98 €', 'pdf': null},
      ],
      'aPayer': {
        'titre': 'À payer avant le 20 décembre',
        'montant': '2 515,00 €',
        'detail': 'Facture intermédiaire KJ-2026-125',
        'pdf': '/api/client/factures/f2/pdf',
        'factureId': 'f2',
      },
      'retenue': '',
      'vide': '',
      'note': 'Réglez par virement avec les coordonnées indiquées sur la facture. Koji ne reçoit pas les paiements.',
    };

Map<String, dynamic> _vue({bool aSigner = true, bool mentionTva = true}) => {
      'id': 'q_41',
      'titre': 'Salle de bain, Paris 10e',
      'entreprise': 'ABL Expert Renov',
      'surTitre': 'Salle de bain, Paris 10e · ABL Expert Renov',
      'etat': aSigner ? 'a_signer' : 'signe',
      'ongletParDefaut': aSigner ? 'devis' : 'chantier',
      'projectId': 'p_7',
      'finChantier': null,
      // Version envoyée lue par le client (PRO-03.6), renvoyée à la signature.
      'version': aSigner ? {'numero': '002', 'empreinte': 'sha256-v2'} : null,
      'devis': _devis(aSigner: aSigner, mentionTva: mentionTva),
      'chantier': aSigner
          ? null
          : {
              'titre': 'Votre chantier · jour 6 sur 18',
              'etat': 'en_cours',
              'avancement': {'pourcent': 35, 'texte': '2 étapes terminées sur 4 · Carrelage et faïence en cours · fin prévue le 4 décembre'},
              'etapes': [
                {'titre': 'Dépose', 'etat': 'fait', 'detail': 'terminé le 14 nov.'},
                {'titre': 'Plomberie', 'etat': 'fait', 'detail': 'terminé le 17 nov.'},
                {'titre': 'Carrelage et faïence', 'etat': 'en_cours', 'detail': 'en cours · Rui C.'},
                {'titre': 'Meuble, robinetterie, finitions', 'etat': 'a_venir', 'detail': 'à partir du 26 nov.'},
                {'titre': 'Réception', 'etat': 'a_venir', 'detail': '4 décembre · vous signez le procès-verbal'},
              ],
              'prochaine': {'titre': 'Prochaine étape', 'texte': 'Meuble vasque · à partir du 26 novembre'},
              'photo': null,
              'taches': [],
              'signaler': {'mode': 'alerte', 'sousTitre': "photo et message · l'entreprise vous répond, cela devient une réserve si besoin"},
              'receptionLe': '',
              'note': "Seules les informations partagées par l'entreprise apparaissent ici ; ses photos de travail restent chez elle.",
            },
      'paiements': aSigner
          ? {'lignes': [], 'aPayer': null, 'retenue': '', 'vide': 'Les factures arrivent ici après la signature du devis.', 'note': 'Réglez par virement.'}
          : _paiements(),
      'documents': {
        'liste': [
          {'id': 'devis', 'titre': 'Devis signé, version 2', 'detail': '3 nov. · 5 798,54 € TTC · preuve de signature', 'lien': '/api/client/quotes/q_41/pdf'},
          {'id': 'decennale', 'titre': 'Attestation décennale', 'detail': 'ABL Expert Renov · Assureur', 'lien': '/api/client/chantier/q_41/decennale'},
          {'id': 'pv', 'titre': 'Procès-verbal de réception', 'detail': "signé avec l'entreprise à la fin des travaux", 'lien': null},
        ],
        'note': "Tout reste téléchargeable ici après la fin du chantier. L'entreprise conserve aussi ses factures pendant la durée légale.",
      },
      'contact': {'lien': '/client/radar/radar-17?entreprise=u1', 'externe': false, 'sousTitre': 'ABL Expert Renov · conversation de votre demande'},
    };

class _Fichiers {
  final ouverts = <String>[];
}

/// Demande de modification et avenants simulés (audit 5, n° 31 et 57).
class _Demandes extends ClientDevisDemandes {
  _Demandes({this.liste = const []}) : super(ApiConnectee());

  final List<Map<String, dynamic>> liste;
  final envoyees = <String>[];

  @override
  Future<String> demanderModification(String quoteId, String texte) async {
    envoyees.add('$quoteId|$texte');
    return 'Demande envoyée. ABL Expert Renov la lit dans le fil du devis.';
  }

  @override
  Future<List<Map<String, dynamic>>> avenants(String quoteId) async => liste;
}

Widget _app(
  DepotSimule depot, {
  String chemin = '/client/devis/q_41',
  bool connecte = true,
  _Fichiers? fichiers,
  _Demandes? demandes,
}) {
  Widget arrivee(GoRouterState s) => Scaffold(body: Text('→ ${s.uri}'));
  final router = GoRouter(
    initialLocation: chemin,
    routes: [
      GoRoute(
        path: '/client/devis/:quoteId',
        builder: (_, s) => ClientDevisChantierScreen(
          quoteId: s.pathParameters['quoteId']!,
          onglet: s.uri.queryParameters['onglet'],
        ),
      ),
      for (final c in ['/client/messages', '/client/marketplace/login', '/client-home', '/client/paiements'])
        GoRoute(path: c, builder: (_, s) => arrivee(s)),
    ],
  );
  return ProviderScope(
    overrides: [
      kojiWebApiClientProvider.overrideWithValue(connecte ? ApiConnectee() : ApiDeconnectee()),
      marketplaceRepositoryProvider.overrideWithValue(depot),
      clientOuvrirFichierProvider.overrideWithValue((chemin, titre) async {
        fichiers?.ouverts.add('$chemin|$titre');
      }),
      clientDevisDemandesProvider.overrideWithValue(demandes ?? _Demandes()),
    ],
    child: MaterialApp.router(
      debugShowCheckedModeBanner: false,
      theme: KojiTheme.light(),
      routerConfig: router,
    ),
  );
}

ClBouton _bouton(WidgetTester tester, String texte) =>
    tester.widget<ClBouton>(find.widgetWithText(ClBouton, texte));

/// Amène [f] au milieu de la liste (construite à la demande), puis attend.
Future<void> _centrer(WidgetTester tester, Finder f) async {
  await tester.dragUntilVisible(f, find.byType(ListView).first, const Offset(0, -120));
  await tester.pumpAndSettle();
  await Scrollable.ensureVisible(tester.element(f), alignment: 0.4);
  await tester.pumpAndSettle();
}

Future<void> _signer(WidgetTester tester) async {
  final pave = find.byType(ClPaveSignature);
  await tester.ensureVisible(pave);
  await tester.pumpAndSettle();
  await tester.dragFrom(tester.getCenter(pave) - const Offset(80, 10), const Offset(160, 20));
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(chargerPolicesClient);

  testWidgets('devis à signer : textes du site, cases non cochées, bouton inactif',
      (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(chantier: _vue());
    await tester.pumpWidget(_app(depot));
    await tester.pumpAndSettle();

    expect(depot.appels, ['chantier:q_41']);
    expect(find.text('Devis à signer'), findsOneWidget);
    expect(find.text('ABL Expert Renov · version 2'), findsOneWidget);
    for (final onglet in ['Devis', 'Chantier', 'Paiements', 'Documents']) {
      expect(find.text(onglet), findsOneWidget, reason: onglet);
    }
    expect(find.text('5 798,54 € TTC'), findsOneWidget);
    expect(find.textContaining('acompte 30 % : 1 739,56 €'), findsOneWidget);
    expect(find.text('ce qui change depuis la version 1'), findsOneWidget);
    expect(find.text('Vous pourrez annuler sans motif pendant 14 jours après la signature.'), findsOneWidget);
    // Aucune case cochée d'avance.
    final cases = tester.widgetList<ClCase>(find.byType(ClCase)).toList();
    expect(cases, hasLength(3));
    expect(cases.every((c) => !c.cochee), isTrue);
    // Un seul bouton marine, inactif tant que rien n'est rempli.
    expect(_bouton(tester, 'Signer le devis').onPressed, isNull);
    final pleins = tester.widgetList<ClBouton>(find.byType(ClBouton)).where((b) => !b.secondaire && !b.contour);
    expect(pleins, hasLength(1));
    expect(_bouton(tester, "Poser une question à l'entreprise").secondaire, isTrue);
    // Pendant la signature, pas de barre du bas (maquette).
    expect(find.byType(ClientBottomBar), findsNothing);
    // Ni paiement en ligne, ni prix Koji.
    expect(find.textContaining('Payer'), findsNothing);
    expect(find.textContaining('recommandé'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('le détail du devis : lignes par lot, totaux, ce qui change, entreprise',
      (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_app(DepotSimule(chantier: _vue())));
    await tester.pumpAndSettle();

    expect(find.text('Plomberie : alimentation et évacuation du receveur'), findsNothing);
    await tester.tap(find.text('ce qui change depuis la version 1'));
    await tester.pumpAndSettle();
    expect(find.text('Masquer le détail du devis'), findsOneWidget);
    for (final texte in [
      'Salle de bain',
      'Couloir',
      'Plomberie : alimentation et évacuation du receveur',
      '980,00 €',
      'variante, hors total',
      'Total HT',
      'TVA 10 % · logement de plus de 2 ans',
      'Total TTC',
      'Ce qui change depuis la version 1 : − 236,28 € TTC, Meuble vasque modifié',
      '− 236,28 € TTC',
      'Version 1',
      'SAS · SIREN 812 345 678 · décennale Assureur, valable jusqu\'au 31 déc. 2026',
    ]) {
      expect(find.text(texte, findRichText: true), findsWidgets, reason: texte);
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('la mention TVA est exigée ; tout rempli, le bouton signe en PNG',
      (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(
      chantier: _vue(),
      reponseSignature: {'ok': true, 'exemplaire': {'envoye': true}, 'vue': _vue(aSigner: false)},
    );
    await tester.pumpWidget(_app(depot));
    await tester.pumpAndSettle();

    await tester.tap(find.text("J'ai lu le devis et je l'accepte ; ma signature vaut accord sur ce devis."));
    await _signer(tester);
    expect(tester.widget<ClPaveSignature>(find.byType(ClPaveSignature)).controleur.vide, isFalse);
    // Sans la mention TVA, toujours inactif.
    expect(_bouton(tester, 'Signer le devis').onPressed, isNull);

    await tester.ensureVisible(find.text("Logement de plus de 2 ans, à usage d'habitation (TVA 10 %)"));
    await tester.tap(find.text("Logement de plus de 2 ans, à usage d'habitation (TVA 10 %)"));
    await tester.pumpAndSettle();
    expect(_bouton(tester, 'Signer le devis').onPressed, isNotNull);

    await tester.ensureVisible(find.widgetWithText(ClBouton, 'Signer le devis'));
    await tester.runAsync(() async {
      await tester.tap(find.widgetWithText(ClBouton, 'Signer le devis'));
      for (var i = 0; i < 20 && depot.signatureEnvoyee == null; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 50));
      }
    });
    await tester.pumpAndSettle();

    final envoye = depot.signatureEnvoyee!;
    expect(envoye['consent'], isTrue);
    expect(envoye['mentionTva'], isTrue);
    // La version lue part avec la signature (le serveur refuse une autre).
    expect(envoye['empreinte'], 'sha256-v2');
    // Démarrage anticipé non demandé : la case est restée vide.
    expect(envoye['demandeExpresse'], isFalse);
    final image = envoye['signature'] as String;
    expect(image, startsWith('data:image/png;base64,'));
    expect(image.length, inInclusiveRange(200, 400000));
    expect(depot.appels, contains('signer:q_41'));

    // La vue renvoyée remplace la page : devis signé, onglet Devis gardé.
    expect(find.text('Devis signé'), findsOneWidget);
    expect(find.text("Merci, c'est signé. Votre exemplaire part par e-mail."), findsOneWidget);
    expect(find.text('Télécharger le devis signé'), findsOneWidget);
    expect(find.byType(ClPaveSignature), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('sans mention TVA attendue : accord et signature suffisent ; erreur du site affichée',
      (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(
      chantier: _vue(mentionTva: false),
      erreurEnvoi: KojiWebApiException(409, "Ce devis n'est pas à signer."),
    );
    await tester.pumpWidget(_app(depot));
    await tester.pumpAndSettle();

    expect(find.byType(ClCase), findsNWidgets(2));
    await tester.tap(find.text("J'ai lu le devis et je l'accepte ; ma signature vaut accord sur ce devis."));
    await _signer(tester);
    expect(_bouton(tester, 'Signer le devis').onPressed, isNotNull);

    // « Effacer » vide le cadre et désactive le bouton.
    await tester.tap(find.text('Effacer'));
    await tester.pumpAndSettle();
    expect(_bouton(tester, 'Signer le devis').onPressed, isNull);
    await _signer(tester);

    await tester.ensureVisible(find.widgetWithText(ClBouton, 'Signer le devis'));
    await tester.runAsync(() async {
      await tester.tap(find.widgetWithText(ClBouton, 'Signer le devis'));
      for (var i = 0; i < 20 && depot.signatureEnvoyee == null; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 50));
      }
    });
    await tester.pumpAndSettle();
    expect(find.text("Ce devis n'est pas à signer."), findsOneWidget);
    expect(find.text('Devis à signer'), findsOneWidget);
    // 409 : la page est relue avant de laisser signer à nouveau.
    expect(depot.appels.where((a) => a == 'chantier:q_41').length, greaterThanOrEqualTo(2));
  });

  testWidgets('chantier : avancement, étapes, signaler et écrire à l\'entreprise',
      (tester) async {
    cadreTelephone(tester);
    final depot = DepotSimule(chantier: _vue(aSigner: false));
    await tester.pumpWidget(_app(depot));
    await tester.pumpAndSettle();

    // Onglet par défaut du site : Chantier.
    expect(find.text('Votre chantier'), findsOneWidget);
    expect(find.text('Salle de bain, Paris 10e · jour 6 sur 18'), findsOneWidget);
    expect(find.textContaining('2 étapes terminées sur 4'), findsOneWidget);
    expect(find.text('Prochaine étape'), findsOneWidget);
    expect(find.text('Réception'), findsOneWidget);
    expect(find.text('4 décembre · vous signez le procès-verbal'), findsOneWidget);
    // Barre du bas, Projets allumé ; pas de photo inventée.
    expect(find.byType(ClientBottomBar), findsOneWidget);
    expect(find.byType(Image), findsNothing);

    await tester.tap(find.text('Signaler quelque chose'));
    await tester.pumpAndSettle();
    expect(_bouton(tester, 'Envoyer').onPressed, isNull);
    await tester.enterText(find.byType(TextField), 'Joint de la douche abîmé');
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ClBouton, 'Envoyer'));
    await tester.pumpAndSettle();
    // Audit n° 17 : une réserve proposée (avec type, photo facultative).
    expect(depot.appels, contains('reserve:q_41:Joint de la douche abîmé'));
    expect(depot.signalement!['type'], 'autre');
    expect(find.textContaining("C'est envoyé (signalement R2) : ABL Expert Renov est prévenue"), findsOneWidget);
    await tester.tap(find.text('Fermer'));
    await tester.pumpAndSettle();

    await tester.tap(find.text("Écrire à l'entreprise"));
    await tester.pumpAndSettle();
    expect(find.text('→ /client/messages?fil=radar-17%3Au1'), findsOneWidget);
  });

  testWidgets(
      'chantier : ouvrages (valider, note), sous-traitant, réalisation, '
      "messages de l'entreprise (audit n° 19 à 22)", (tester) async {
    cadreTelephone(tester);
    final vue = _vue(aSigner: false);
    (vue['chantier'] as Map)['taches'] = [
      {'id': 't1', 'libelle': 'Pose faïence', 'lot': 'Salle de bain', 'etape': 1, 'etiquette': 'Terminé', 'detail': 'terminé le 19 nov.', 'aValider': true},
      {'id': 't2', 'libelle': 'Meuble vasque', 'lot': 'Salle de bain', 'etape': 0, 'etiquette': 'À venir', 'detail': 'prévu le 26 nov.', 'aValider': false},
    ];
    final depot = DepotSimule(chantier: vue)
      ..sousTraitance = [
        {'id': 'st1', 'message': 'ABL Expert Renov vous présente Rui Carrelage pour la faïence.', 'paiement': 'payé par ABL Expert Renov'},
      ]
      ..accordRealisation = {'id': 'r1', 'titre': 'Salle de bain', 'lieu': 'Paris 10e', 'avant': <String>[], 'apres': <String>[]}
      ..messagesProjet = [
        {'id': 'm1', 'channel': 'sms', 'text': 'Livraison du receveur vendredi.', 'createdAt': '2026-11-20T08:00:00.000Z'},
      ]
      ..filsOuvrages = {
        't1': [
          {'id': 'd1', 'source': 'company', 'senderName': 'Rui C.', 'title': 'Joints faits', 'notes': 'Joints faits', 'url': ''},
        ],
      };
    await tester.pumpWidget(_app(depot));
    await tester.pumpAndSettle();

    final liste = find.byType(Scrollable).last;
    await tester.scrollUntilVisible(find.text('Ouvrages du chantier'), 200, scrollable: liste);
    expect(find.text('À valider'), findsOneWidget);
    // Chaque élément touché est d'abord amené en haut de l'écran.
    Future<void> toucher(String texte) async {
      await tester.ensureVisible(find.text(texte));
      await tester.pumpAndSettle();
      await tester.tap(find.text(texte));
      await tester.pumpAndSettle();
    }

    await toucher('Pose faïence');
    await tester.pumpAndSettle();
    expect(find.text('Joints faits'), findsOneWidget);
    await toucher("Valider l'ouvrage");
    expect(depot.appels, contains('valider:t1'));

    await tester.scrollUntilVisible(find.text('Montrer votre chantier'), 200, scrollable: liste);
    await toucher("J'accepte");
    expect(depot.appels, contains('realisation:q_41:true'));
    expect(find.textContaining('la réalisation est publiée'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Accepter le sous-traitant'), 200, scrollable: liste);
    await toucher('Accepter le sous-traitant');
    expect(depot.appels, contains('sous-traitance:st1:true'));
    expect(find.text('Merci : le sous-traitant est accepté.'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Livraison du receveur vendredi.'), 200, scrollable: liste);
    expect(find.text("Messages de l'entreprise"), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('paiements : lignes, facture à télécharger, aucun « Payer »',
      (tester) async {
    cadreTelephone(tester);
    final fichiers = _Fichiers();
    await tester.pumpWidget(_app(DepotSimule(chantier: _vue(aSigner: false)),
        chemin: '/client/devis/q_41?onglet=paiements', fichiers: fichiers));
    await tester.pumpAndSettle();

    expect(find.text('Paiements'), findsNWidgets(3)); // barre, onglet, barre du bas
    expect(find.text("Facture d'acompte KJ-2026-118"), findsOneWidget);
    expect(find.text('Reste à facturer'), findsOneWidget);
    expect(find.text('À payer avant le 20 décembre'), findsOneWidget);
    expect(find.textContaining('Payer'), findsNothing);
    final due = tester.widget<ClLignePaiement>(find.widgetWithText(ClLignePaiement, 'Facture intermédiaire KJ-2026-125'));
    expect(due.due, isTrue);
    // La ligne « à venir » n'a pas de facture.
    expect(tester.widget<ClLignePaiement>(find.widgetWithText(ClLignePaiement, 'Reste à facturer')).onFacture, isNull);

    await tester.tap(find.text('Télécharger la facture'));
    await tester.pumpAndSettle();
    await tester.tap(find.text("Facture d'acompte KJ-2026-118"));
    await tester.pumpAndSettle();
    expect(fichiers.ouverts, [
      '/api/client/factures/f2/pdf|Facture intermédiaire KJ-2026-125',
      "/api/client/factures/f1/pdf|Facture d'acompte KJ-2026-118",
    ]);
  });

  testWidgets('documents : chaque fichier s\'ouvre avec la session, sauf celui à venir',
      (tester) async {
    cadreTelephone(tester);
    final fichiers = _Fichiers();
    await tester.pumpWidget(_app(DepotSimule(chantier: _vue(aSigner: false)), fichiers: fichiers));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Documents').first);
    await tester.pumpAndSettle();

    expect(find.text('Devis signé, version 2'), findsOneWidget);
    expect(find.textContaining('Tout reste téléchargeable'), findsOneWidget);
    await tester.tap(find.text('Devis signé, version 2'));
    await tester.tap(find.text('Attestation décennale'));
    await tester.tap(find.text('Procès-verbal de réception'));
    await tester.pumpAndSettle();
    expect(fichiers.ouverts, [
      '/api/client/quotes/q_41/pdf|Devis signé, version 2',
      '/api/client/chantier/q_41/decennale|Attestation décennale',
    ]);
  });

  testWidgets('sans session du site : vers « Retrouver mon projet »', (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_app(DepotSimule(chantier: _vue()), connecte: false));
    await tester.pumpAndSettle();
    expect(find.text('→ /client/marketplace/login'), findsOneWidget);
  });

  testWidgets('devis introuvable (404) : message et retour aux projets', (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_app(DepotSimule(erreurLecture: KojiWebApiException(404, 'Devis introuvable.'))));
    await tester.pumpAndSettle();
    expect(find.text('Devis introuvable'), findsOneWidget);
    expect(find.text("Ce devis n'existe pas, ou il n'est pas rattaché à votre compte."), findsOneWidget);
    await tester.tap(find.text('Retour à mes projets'));
    await tester.pumpAndSettle();
    expect(find.text('→ /client-home'), findsOneWidget);
  });

  test('liens du site vers les pages de l\'app', () {
    expect(routeAppDuLienSite('/client/chantier/q_41'), '/client/devis/q_41');
    expect(routeAppDuLienSite('https://getkoji.io/client/chantier/q_41?onglet=paiements'),
        '/client/devis/q_41?onglet=paiements');
    expect(routeAppDuLienSite('/client/radar/radar-17?entreprise=u1'), '/client/messages?fil=radar-17%3Au1');
    expect(routeAppDuLienSite('/client/paiements'), '/client/paiements');
    expect(routeAppDuLienSite('https://exemple.com/client/chantier/q_41'), isNull);
    expect(routeAppDuLienSite('/signature/abc'), isNull);
  });

  testWidgets('image de référence : devis à signer', (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_app(DepotSimule(chantier: _vue())));
    await tester.pumpAndSettle();
    await expectLater(find.byType(ClientDevisChantierScreen), matchesGoldenFile('goldens/cli02_devis.png'));
    expect(tester.takeException(), isNull);
  });

  testWidgets('image de référence : suivre le chantier', (tester) async {
    cadreTelephone(tester);
    await tester.pumpWidget(_app(DepotSimule(chantier: _vue(aSigner: false))));
    await tester.pumpAndSettle();
    await expectLater(find.byType(ClientDevisChantierScreen), matchesGoldenFile('goldens/cli02_chantier.png'));
    expect(tester.takeException(), isNull);
  });

  // Audit 5, n° 31 : « Demander une modification » sur un devis à signer.
  testWidgets('« Demander une modification » : la demande part dans le fil du devis',
      (tester) async {
    cadreTelephone(tester);
    final demandes = _Demandes();
    await tester.pumpWidget(_app(DepotSimule(chantier: _vue()), demandes: demandes));
    await tester.pumpAndSettle();
    final bouton = find.widgetWithText(ClBouton, 'Demander une modification');
    await _centrer(tester, bouton);
    expect(_bouton(tester, 'Demander une modification').secondaire, isTrue);
    await tester.tap(bouton);
    await tester.pumpAndSettle();
    expect(_bouton(tester, 'Envoyer la demande').onPressed, isNull);
    final champ = find.widgetWithText(ClChamp, 'Ce que vous souhaitez changer');
    await tester.enterText(find.descendant(of: champ, matching: find.byType(TextField)), 'Parquet dans la chambre');
    await tester.pumpAndSettle();
    await _centrer(tester, find.widgetWithText(ClBouton, 'Envoyer la demande'));
    await tester.tap(find.widgetWithText(ClBouton, 'Envoyer la demande'));
    await tester.pumpAndSettle();
    expect(demandes.envoyees, ['q_41|Parquet dans la chambre']);
    expect(find.text('Demande envoyée. ABL Expert Renov la lit dans le fil du devis.'), findsOneWidget);
    // Le devis reste signable : le bouton marine est toujours là.
    expect(find.widgetWithText(ClBouton, 'Signer le devis'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  // Audit 5, n° 32 : « Voir la version 1 en entier », lecture seule.
  testWidgets('« Voir la version 1 en entier » dans le détail des écarts', (tester) async {
    cadreTelephone(tester);
    final vue = _vue();
    final devis = Map<String, dynamic>.from(vue['devis'] as Map);
    final changements = Map<String, dynamic>.from(devis['changements'] as Map);
    changements['avant'] = {
      'titre': 'Version 1',
      'total': '6 034,82 €',
      'lignes': [
        {'libelle': 'Meuble vasque 120 cm, double', 'montantHt': '1 240,00 €'},
        {'libelle': "Dépose de l'existant et évacuation", 'montantHt': '620,00 €'},
      ],
    };
    devis['changements'] = changements;
    vue['devis'] = devis;
    await tester.pumpWidget(_app(DepotSimule(chantier: vue)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('ce qui change depuis la version 1'));
    await tester.pumpAndSettle();
    final lien = find.text('Voir la version 1 en entier');
    await _centrer(tester, lien);
    expect(find.text('Meuble vasque 120 cm, double'), findsNothing);
    await tester.tap(lien);
    await tester.pumpAndSettle();
    expect(find.text('Version 1 · travaux'), findsOneWidget);
    expect(find.text('Meuble vasque 120 cm, double'), findsOneWidget);
    expect(find.text('1 240,00 €'), findsOneWidget);
    expect(find.text('Masquer la version 1'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  // Audit 5, n° 57 : les avenants du devis signé, avec le PDF.
  testWidgets('devis signé : avenants à signer et signés, PDF avec la session', (tester) async {
    cadreTelephone(tester);
    final fichiers = _Fichiers();
    final demandes = _Demandes(liste: [
      {'id': 'a1', 'titre': 'Avenant A002', 'etat': 'a_signer', 'detail': '+ 450,00 € HT · à signer avant le 31 décembre 2026', 'motif': 'Faïence toute hauteur', 'lienSignature': '/signature/avenant/avsig-1', 'pdf': '/api/client/chantier/q_41/avenants/a1/pdf'},
      {'id': 'a2', 'titre': 'Avenant A003', 'etat': 'signe', 'detail': '− 120,00 € HT · signé le 22 novembre 2026', 'motif': '', 'lienSignature': '/signature/avenant/avsig-2', 'pdf': '/api/client/chantier/q_41/avenants/a2/pdf'},
    ]);
    await tester.pumpWidget(_app(DepotSimule(chantier: _vue(aSigner: false)), chemin: '/client/devis/q_41?onglet=devis', fichiers: fichiers, demandes: demandes));
    await tester.pumpAndSettle();
    await _centrer(tester, find.text('Avenants'));
    expect(find.text('Avenant A002 · à signer'), findsOneWidget);
    expect(find.text('+ 450,00 € HT · à signer avant le 31 décembre 2026 · Faïence toute hauteur'), findsOneWidget);
    // « Signer l'avenant » seulement pour celui qui attend.
    expect(find.widgetWithText(ClBouton, "Signer l'avenant"), findsOneWidget);
    await _centrer(tester, find.text('Avenant A003 · signé'));
    final pdf = find.widgetWithText(ClBouton, 'Télécharger le PDF').last;
    await _centrer(tester, pdf);
    await tester.tap(pdf);
    await tester.pumpAndSettle();
    expect(fichiers.ouverts, ['/api/client/chantier/q_41/avenants/a2/pdf|Avenant A003']);
    // Pas de « Demander une modification » sur un devis signé.
    expect(find.text('Demander une modification'), findsNothing);
    expect(tester.takeException(), isNull);
  });
}
