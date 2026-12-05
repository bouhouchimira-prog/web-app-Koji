import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

import 'package:koji/apps/entreprise/pro_home/pro_home_data.dart' show RadarOffre;
import 'package:koji/apps/entreprise/radar/pro_radar_screens.dart';

// Radar côté téléphone (maquette PRO-04) : fiche, me positionner, mes
// positions. Données du site simulées, rien n'est envoyé.

Future<void> _polices() async {
  final loader = FontLoader('DMSans');
  for (final f in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
    loader.addFont(File('assets/fonts/DMSans-$f.ttf').readAsBytes().then((b) => ByteData.view(b.buffer)));
  }
  await loader.load();
  final racine = Platform.environment['FLUTTER_ROOT'];
  final icones = File('$racine/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf');
  if (racine != null && icones.existsSync()) {
    await (FontLoader('MaterialIcons')..addFont(icones.readAsBytes().then((b) => ByteData.view(b.buffer)))).load();
  }
}

Map<String, dynamic> _offre({Map<String, dynamic>? maPosition, int solde = 18}) => {
      'id': 'radar-1',
      'description': "Rénovation salle de bain, 5,8 m², douche à l'italienne à la place de la baignoire. 4e étage sans ascenseur.",
      'metier': 'Salle de bain',
      'address': '75010 Paris 10e',
      'distanceKm': 2.4,
      'publieLe': '2026-10-24T09:00:00Z',
      'metierCorrespond': 'Salle de bain',
      'dansZone': true,
      'delaiEstimeJours': 6,
      'ouvrages': [
        {
          'room': 'Salle de bain',
          'postes': ['Dépose complète', "Douche à l'italienne 90 × 120", 'Faïence toute hauteur', 'WC suspendu', 'Meuble vasque 80 cm'],
        }
      ],
      'prixRecommande': {'ttc': 6300, 'postes': 6, 'manquants': 0},
      'jetons': 3,
      'places': {'prises': 2, 'max': 3, 'complet': false},
      'solde': {'solde': solde, 'reserves': 3, 'debitesMois': 6},
      'creneaux': ['2026-11-17T13:00:00.000Z', '2026-11-18T07:30:00.000Z', '2026-11-19T16:00:00.000Z', '2026-11-21T09:00:00.000Z'],
      'messagePropose': "Bonjour, je suis Bilal, d'ABL Expert Renov. Je vous propose une visite pour valider l'accès et l'état de l'existant, puis un devis détaillé sous 48 h.",
      'aVerifier': ['Évacuations : diamètre et pente', 'Ventilation existante'],
      'maPosition': maPosition,
    };

Future<void> _ecran(WidgetTester tester, Widget w) async {
  tester.view.physicalSize = const Size(390 * 3, 844 * 3);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(debugShowCheckedModeBanner: false, home: w));
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(() async {
    await initializeDateFormatting('fr_FR');
    await _polices();
  });

  testWidgets('fiche du chantier : votre prix, positions, jetons, me positionner', (tester) async {
    var positionner = 0;
    await _ecran(tester, ProRadarFicheView(offre: _offre(), onPositionner: () => positionner++, onMesPositions: () {}, onPasInteresse: () {}));
    expect(find.text('Rénovation salle de bain'), findsOneWidget);
    expect(find.text('Paris 10e · 2,4 km · 24 oct.'), findsOneWidget);
    expect(find.text('2 / 3'), findsOneWidget);
    expect(find.text('3 jetons'), findsOneWidget);
    await expectLater(find.byType(ProRadarFicheView), matchesGoldenFile('goldens/pro_radar_fiche.png'));
    await tester.tap(find.text('Me positionner'));
    expect(positionner, 1);
  });

  testWidgets('fiche : solde insuffisant (pas d\'achat dans l\'app) et proposition envoyée', (tester) async {
    await _ecran(tester, ProRadarFicheView(offre: _offre(solde: 1), onPositionner: () {}, onMesPositions: () {}));
    expect(find.text('Il faut 3 jetons, il vous en reste 1'), findsOneWidget);
    // Règle 3.1.3(f) d'Apple (T-69) : aucun renvoi vers le site pour recharger.
    expect(find.textContaining('getkoji.io'), findsNothing);
    expect(find.text('Votre solde ne suffit pas pour vous positionner sur ce chantier.'), findsOneWidget);
    await _ecran(
        tester,
        ProRadarFicheView(
          offre: _offre(maPosition: {
            'etat': 'attente',
            'libelle': 'En attente',
            'etape': 'Proposition envoyée le 14 nov. · en attente',
            'jetons': {'n': 3, 'etat': 'reserves', 'texte': '3 jetons réservés · rendus le 21 nov. sans réponse'},
          }),
          onPositionner: () {},
          onMesPositions: () {},
          onRetirer: () {},
        ));
    expect(find.text('Proposition envoyée'), findsOneWidget);
    expect(find.text('3 jetons réservés · rendus le 21 nov. sans réponse'), findsOneWidget);
  });

  testWidgets('fiche : le projet en détail recueilli par l\'assistant (lot D, A1)', (tester) async {
    await _ecran(
        tester,
        ProRadarFicheView(
          offre: {
            ..._offre(),
            'details': {
              'resume': 'Salle de bain de 5 m² à refaire entièrement.',
              'pieces': [
                {'label': 'Salle de bain', 'summary': 'douche à l\'italienne', 'metiers': ['Plomberie']}
              ],
              'complements': [
                {'item': 'WC', 'precision': 'suspendu'}
              ],
              'champs': [
                {'cle': 'etage', 'libelle': 'Étage', 'valeur': '3e sans ascenseur'},
                {'cle': 'logementOccupe', 'libelle': 'Logement pendant les travaux', 'valeur': 'occupé'},
              ],
            },
          },
          onPositionner: () {},
          onMesPositions: () {},
        ));
    expect(find.text('Le projet en détail'), findsOneWidget);
    expect(find.text('Salle de bain de 5 m² à refaire entièrement.'), findsOneWidget);
    expect(find.text("· Salle de bain : douche à l'italienne (Plomberie)"), findsOneWidget);
    expect(find.text('· WC (suspendu)'), findsOneWidget);
    expect(find.text('3e sans ascenseur'), findsOneWidget);
    expect(find.text('Logement pendant les travaux'), findsOneWidget);

    // Demande ancienne, sans détails : rien de plus.
    await _ecran(tester, ProRadarFicheView(offre: _offre(), onPositionner: () {}, onMesPositions: () {}));
    expect(find.text('Le projet en détail'), findsNothing);
  });

  testWidgets('fiche : budget du client et adresse exacte à la confirmation de la visite (PRO-13.5)', (tester) async {
    await _ecran(
        tester,
        ProRadarFicheView(
          offre: {..._offre(), 'budget': '5 000 à 10 000 €', 'adresseApresVisite': true},
          onPositionner: () {},
          onMesPositions: () {},
        ));
    expect(find.text('Budget du client : 5 000 à 10 000 €'), findsOneWidget);
    expect(find.text('Adresse exacte communiquée à la confirmation de la visite'), findsOneWidget);
    expect(find.text("Nom et téléphone du client visibles après la confirmation d'un rendez-vous."), findsOneWidget);

    // Sans budget ni ville seule : rien de plus qu'avant.
    await _ecran(tester, ProRadarFicheView(offre: {..._offre(), 'budget': ''}, onPositionner: () {}, onMesPositions: () {}));
    expect(find.textContaining('Budget du client'), findsNothing);
    expect(find.textContaining('communiquée à la confirmation'), findsNothing);
    expect(find.text("Adresse exacte, nom et téléphone du client visibles après la confirmation d'un rendez-vous."), findsOneWidget);
  });

  testWidgets('fiche : photos du client, ou « Demander l\'accès aux photos » (une fois)', (tester) async {
    // PNG 1 × 1 en data URL : aucune image chargée sur le réseau.
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
    await _ecran(tester, ProRadarFicheView(offre: {..._offre(), 'photosUnlocked': true, 'photosCount': 1, 'photos': const [png]}, onPositionner: () {}, onMesPositions: () {}, onDemanderPhotos: () async => null));
    expect(find.text('Photos du client'), findsOneWidget);
    expect(find.byType(Image), findsOneWidget);
    expect(find.text("Demander l'accès aux photos"), findsNothing);

    var demandes = 0;
    await _ecran(tester, ProRadarFicheView(offre: {..._offre(), 'photosUnlocked': false, 'photosCount': 2, 'photos': const []}, onPositionner: () {}, onMesPositions: () {}, onDemanderPhotos: () async {
      demandes++;
      return null;
    }));
    expect(find.text('Photos du client'), findsNothing);
    expect(find.textContaining('2 photos jointes par le client'), findsOneWidget);
    await tester.tap(find.text("Demander l'accès aux photos"));
    await tester.pumpAndSettle();
    expect(demandes, 1);
    expect(find.text('Demande envoyée au client'), findsOneWidget);
    await tester.tap(find.text('Demande envoyée au client'));
    await tester.pumpAndSettle();
    expect(demandes, 1);

    // Sans photo jointe : rien.
    await _ecran(tester, ProRadarFicheView(offre: {..._offre(), 'photosCount': 0}, onPositionner: () {}, onMesPositions: () {}, onDemanderPhotos: () async => null));
    expect(find.text("Demander l'accès aux photos"), findsNothing);
  });

  testWidgets('fiche : demande retirée, autre entreprise choisie, retenu ; « Ouvrir le fil »', (tester) async {
    var fil = 0;
    Future<void> etat(String etat, String libelle) => _ecran(
        tester,
        ProRadarFicheView(
          offre: _offre(maPosition: {'etat': etat, 'libelle': libelle, 'etape': 'Le 30 nov.', 'termine': etat != 'retenu', 'jetons': {'texte': '3 jetons rendus'}}),
          onPositionner: () {},
          onMesPositions: () {},
          onOuvrirFil: () => fil++,
        ));
    await etat('retiree', 'Retirée');
    expect(find.text('Le client a retiré sa demande'), findsOneWidget);
    expect(find.text('Le 30 nov. · 3 jetons rendus'), findsOneWidget);
    expect(find.text('Me positionner'), findsNothing);
    await etat('non-retenu', 'Non retenu');
    expect(find.text('Le client a choisi une autre entreprise'), findsOneWidget);
    expect(find.text('Non retenu'), findsOneWidget);
    await etat('retenu', 'Retenu');
    expect(find.text('Le client vous a choisi'), findsOneWidget);
    await tester.tap(find.text('Ouvrir le fil'));
    expect(fil, 1);

    // Proposition en attente : « Ouvrir le fil » à côté de « Mes positions ».
    await etat('attente', 'En attente');
    expect(find.text('Proposition envoyée'), findsOneWidget);
    await tester.tap(find.text('Ouvrir le fil'));
    expect(fil, 2);
  });

  test('offre du Radar : budget et adresse après la visite lus dans la liste', () {
    const offre = RadarOffre(data: {'id': 'r1', 'budget': ' 5 000 à 10 000 € ', 'adresseApresVisite': true});
    expect(offre.budget, '5 000 à 10 000 €');
    expect(offre.adresseApresVisite, isTrue);
    const ancienne = RadarOffre(data: {'id': 'r2'});
    expect(ancienne.budget, '');
    expect(ancienne.adresseApresVisite, isFalse);
  });

  testWidgets('me positionner : message, créneaux, devis estimatif, jetons réservés', (tester) async {
    (String, List<String>, bool)? envoye;
    await _ecran(
        tester,
        ProMePositionnerScreen(
          offre: _offre(),
          onEnvoyer: (m, c, d) async {
            envoye = (m, c, d);
            return null;
          },
        ));
    expect(find.text('mar. 17 nov.'), findsOneWidget);
    expect(find.text('8 h 30'), findsOneWidget);
    expect(find.text('Devis estimatif · 6 300 € TTC'), findsOneWidget);
    await expectLater(find.byType(ProMePositionnerScreen), matchesGoldenFile('goldens/pro_radar_positionner.png'));
    await tester.tap(find.text('jeu. 19 nov.'));
    await tester.pump();
    await tester.tap(find.text('Envoyer'));
    await tester.pumpAndSettle();
    expect(envoye!.$2, ['2026-11-17T13:00:00.000Z', '2026-11-18T07:30:00.000Z', '2026-11-19T16:00:00.000Z']);
    expect(envoye!.$3, isTrue);
  });

  testWidgets('mes positions : visite confirmée, statuts, préparer la visite', (tester) async {
    Map<String, dynamic>? prepare;
    await _ecran(
        tester,
        ProMesPositionsView(
          donnees: const {
            'jetons': {'solde': 12},
            'visiteConfirmee': {
              'offerId': 'radar-1',
              'titre': 'Rénovation salle de bain, 5,8 m²',
              'ville': 'Paris 10e',
              'rdvDate': '2026-11-17T13:00:00.000Z',
              'jetons': {'texte': '3 jetons débités'},
            },
            'positions': [
              {'offerId': 'radar-1', 'titre': 'Rénovation salle de bain, 5,8 m²', 'etat': 'rdv', 'libelle': 'RDV confirmé', 'etape': 'Visite confirmée mar. 17 nov. 14 h', 'jetons': {'texte': '3 jetons débités'}},
              {'offerId': 'radar-2', 'titre': 'Peinture séjour et couloir, 42 m²', 'etat': 'attente', 'libelle': 'En attente', 'etape': 'Proposition vue · en attente', 'jetons': {'texte': '3 jetons réservés · rendus le 20 nov. sans réponse'}},
              {'offerId': 'radar-3', 'titre': 'Remplacement tableau électrique', 'etat': 'expiree', 'libelle': 'Expirée', 'etape': 'Expirée · aucune réponse du client', 'termine': true, 'jetons': {'texte': '1 jeton rendu'}},
            ],
          },
          onOuvrir: (_) {},
          onPreparerVisite: (v) => prepare = v,
        ));
    expect(find.text('Visite confirmée · mar. 17 nov. 14 h'), findsOneWidget);
    await expectLater(find.byType(ProMesPositionsView), matchesGoldenFile('goldens/pro_radar_positions.png'));
    await tester.tap(find.text('Préparer la visite'));
    expect(prepare!['offerId'], 'radar-1');
  });
}
