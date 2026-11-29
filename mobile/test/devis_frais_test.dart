import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:koji/apps/entreprise/devis/devis_guide.dart';
import 'package:koji/apps/entreprise/devis/pro_devis_guide_view.dart';
import 'package:koji/features/bibliotheque/bibliotheque_logic.dart';
import 'package:koji/features/quote/model/devis_line.dart';
import 'package:koji/features/quote/model/frais_calcul.dart';
import 'package:koji/features/quote/services/devis_pdf_service.dart';

// Retours du build 64, sprint 3 : cohérence des devis. Les frais visibles et
// retirables dans le devis guidé, les taux du compte, les montants du PDF, le
// taux de la bibliothèque et le libellé de confiance.

DevisGuideDonnees _devis() => DevisGuideDonnees(
      linesByRoom: {
        'lot1': [
          DevisLine(taskId: 'l1', label: 'Peindre un plafond en 2 couches', unite: 'm²', qty: 10, tempsHU: 0.26, tauxHoraire: 75),
        ],
      },
      roomOrder: ['lot1'],
      lotMeta: {
        'lot1': {'number': 1, 'title': 'Peinture'}
      },
      tauxHoraire: () => 75,
      nouvelId: (p) => '$p-1',
      nomPiece: (r) => r,
    );

List<FraisDevis> _frais(double coord, double aleas, double decennale) => [
      FraisDevis(id: 'coord', titre: 'Coordination de chantier 10 %', montant: 195 * coord / 100, actif: coord > 0),
      FraisDevis(id: 'aleas', titre: 'Provision aléas de chantier 5 %', montant: 195 * aleas / 100, actif: aleas > 0),
      FraisDevis(id: 'decennale', titre: 'Assurance décennale 8 %', montant: 195 * decennale / 100, actif: decennale > 0),
    ];

// Cas rejoués aussi par le site (tests/unit/devis-app-frais.test.js).
final List<Map<String, dynamic>> _cas = (jsonDecode(File('../tests/fixtures/majorations-cas.json').readAsStringSync()) as List)
    .cast<Map<String, dynamic>>();

Future<void> _chargerDmSans() async {
  final loader = FontLoader('DMSans');
  for (final f in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
    loader.addFont(File('assets/fonts/DMSans-$f.ttf').readAsBytes().then((b) => ByteData.view(b.buffer)));
  }
  await loader.load();
}

void main() {
  setUpAll(_chargerDmSans);

  // Décisions D-5 et D-7 (28 nov.) : les règles du site, dans l'app.
  for (final cas in _cas) {
    test('même calcul que le site : ${cas['nom']}', () {
      final liste = majorationsDuRecap({'surcharges': cas['majorations']})!;
      final calcul = calculerMajorations((cas['itemsHt'] as num).toDouble(), liste);
      expect([for (final l in calcul.lignes) l.montant], [for (final m in cas['montants'] as List) (m as num).toDouble()]);
      expect(calcul.totalHt, (cas['totalHt'] as num).toDouble());
    });
  }

  test('frais du compte : la liste de « Mes prix », comme sur le site', () {
    expect(majorationsDuCompte(null), isNull, reason: 'rien de réglé');
    expect(majorationsDuCompte('x'), isNull);
    final liste = majorationsDuCompte([
      {'id': 'sc-alea', 'label': 'Provision aléas de chantier', 'percent': 5, 'mode': 'client'},
      {'id': 'sc-dep', 'label': 'Déplacement', 'kind': 'fixe', 'montant': 40, 'mode': 'internal'},
      {'label': 'Assurance décennale', 'percent': '7,5', 'mode': '?', 'cumulative': true},
      {'id': 'vide', 'label': ' '},
    ])!;
    expect(liste, const [
      Majoration(id: 'sc-alea', label: 'Provision aléas de chantier', percent: 5, mode: 'client'),
      Majoration(id: 'sc-dep', label: 'Déplacement', kind: 'fixe', montant: 40, mode: 'internal'),
      Majoration(id: 'sc-compte-2', label: 'Assurance décennale', percent: 7.5, base: baseCumul),
    ]);
    expect(liste[1].enJson(), {'id': 'sc-dep', 'label': 'Déplacement', 'percent': 0, 'mode': 'internal', 'calculationBase': 'total_lots', 'kind': 'fixe', 'montant': 40.0});
    expect(majorationsDuCompte(const []), isEmpty);
  });

  test('devis neuf sans réglage : frais proposés, aucun compté (D-7)', () {
    expect(majorationsProposees.any((m) => m.comptee), isFalse);
    expect(calculerMajorations(195, majorationsProposees).totalHt, 195);
  });

  test('devis enregistré : liste complète, ou trois anciens pourcentages sur les lignes', () {
    expect(majorationsDuRecap(null), isNull);
    expect(majorationsDuRecap({'tvaRate': 10}), isNull, reason: 'le recap ne dit rien des frais');
    final ancien = majorationsDuRecap({'coordPct': 10, 'aleasPct': 0, 'decennalePct': 8})!;
    expect([for (final m in ancien) (m.id, m.percent, m.mode, m.base)], [('sc-coord', 10.0, 'client', baseLignes), ('sc-assur', 8.0, 'client', baseLignes)]);
    expect(calculerMajorations(195, majorationsDuRecap({'coordPct': 10, 'aleasPct': 5, 'decennalePct': 8})!).totalHt, 239.85);

    final liste = [
      const Majoration(id: 'sc-coord', label: 'Coordination de chantier', percent: 10, mode: 'internal'),
      const Majoration(id: 'sc-dep', label: 'Déplacement', kind: 'fixe', montant: 40, mode: 'client'),
      const Majoration(id: 'sc-assur', label: 'Assurance décennale', percent: 8, mode: 'excluded', base: baseCumul),
    ];
    expect(majorationsDuRecap({'surcharges': [for (final m in liste) m.enJson()]}), liste, reason: 'aller-retour sans perte');
    expect(anciensPourcentages(liste), {'coordPct': 10.0, 'aleasPct': 0.0, 'decennalePct': 0.0});
    final calcul = calculerMajorations(100, liste);
    expect(majorationsPourPdf(calcul.lignes), [
      {'label': 'Déplacement', 'montant': 40.0}
    ], reason: 'un frais caché ou non compté ne paraît pas sur le PDF');
    expect(calcul.totalHt, 150, reason: 'le frais caché compte quand même');
  });

  test('« Mes prix » : lecture et enregistrement comme le site', () {
    final vide = lireMesPrix(null);
    expect(vide.reglages.values.any((r) => r.coche), isFalse, reason: 'rien de coché par défaut (D-7)');
    expect(vide.reglages['sc-assur']!.cumul, isTrue);
    expect(vide.afficher, isTrue);

    final lu = lireMesPrix([
      {'id': 'sc-coord', 'label': 'Coordination', 'percent': 7, 'mode': 'internal'},
      {'id': 'sc-assur', 'label': 'Assurance décennale', 'percent': 6, 'mode': 'internal', 'calculationBase': 'total_lots'},
      {'id': 'x', 'label': 'Nettoyage', 'percent': 2, 'mode': 'client'},
    ]);
    expect(lu.reglages['sc-coord'], (coche: true, valeur: 7.0, cumul: false, label: 'Coordination'));
    expect(lu.reglages['sc-assur']!.cumul, isFalse);
    expect(lu.reglages['sc-dep']!.coche, isFalse);
    expect(lu.afficher, isTrue, reason: 'un frais montré au client');
    expect([for (final a in lu.autres) a.id], ['x']);

    final reglages = Map.of(lu.reglages)..['sc-dep'] = (coche: true, valeur: 35.0, cumul: false, label: 'Déplacement');
    final ecrit = ecrireMesPrix(reglages, afficher: false, autres: lu.autres);
    expect([for (final m in ecrit) m.id], ['sc-coord', 'sc-alea', 'sc-dep', 'sc-min', 'sc-assur', 'x'], reason: 'décennale après les autres frais de « Mes prix »');
    expect([for (final m in ecrit) m.mode], ['internal', 'excluded', 'internal', 'excluded', 'internal', 'internal']);
    expect(ecrit[0].label, 'Coordination', reason: "le nom choisi par l'entreprise est gardé");
    expect(ecrit[2].enJson(), {'id': 'sc-dep', 'label': 'Déplacement', 'percent': 0, 'mode': 'internal', 'calculationBase': 'total_lots', 'kind': 'fixe', 'montant': 35.0});
    expect(ecrit[4].base, baseLignes);
  });

  test('libellés des frais et montants à la française', () {
    final [coord, aleas, _] = _frais(10, 0, 8);
    expect(coord.titre, 'Coordination de chantier 10 %');
    expect(coord.actif, isTrue);
    expect(aleas.actif, isFalse);
    expect(libelleMajoration(const Majoration(id: 'a', label: 'Aléas', percent: 5.5)), 'Aléas 5,5 %');
    expect(libelleMajoration(const Majoration(id: 'd', label: 'Déplacement', kind: 'fixe', montant: 40)), 'Déplacement');
    expect(libelleMajoration(const Majoration(id: 'm', label: 'Intervention minimum', kind: 'minimum', montant: 150)), 'Intervention minimum (complément)');
    expect(pourcent(5.5), '5,5 %');
    expect(montantPdf(1866.22), '1 866,22 €');
    expect(montantPdf(239.85), '239,85 €');
    expect(montantPdf(19.5), '19,50 €');
    expect(montantPdf(1234567), '1 234 567,00 €');
    expect(montantPdf(-40), '-40,00 €');
  });

  test('bibliothèque : taux du profil avant la référence de la famille, confiance en clair', () {
    // « Peindre un plafond en 2 couches » : 0,26 h. 13,00 € à 50 €/h dans la
    // bibliothèque, 19,50 € à 75 €/h dans le devis : un seul taux désormais.
    final o = {'normativeTime': 0.26, 'coefficient': 1};
    final taux = tauxOuvrage(o, tauxDefaut: tauxParDefaut(tauxProfil: 75, defautFamille: 50));
    expect(taux, 75);
    expect(moOuvrage(o, taux).parUnite, 19.5);
    expect(tauxParDefaut(tauxProfil: 0, defautFamille: 50), 50);
    expect(tauxOuvrage({...o, 'hourlyRate': 60}, tauxFamille: 55, tauxDefaut: 75), 60, reason: "le taux propre à l'ouvrage passe d'abord");
    expect(tauxOuvrage(o, tauxFamille: 55, tauxDefaut: 75), 55, reason: 'puis le taux du métier');
    expect(libelleConfiance('A'), 'temps chronométré');
    expect(libelleConfiance('B'), 'temps recalé');
    expect(libelleConfiance('C'), 'temps estimé');
    expect(libelleConfiance(null), 'temps estimé');
  });

  testWidgets('le résumé du devis montre les frais, et permet de les retirer', (tester) async {
    tester.view.physicalSize = const Size(390 * 3, 844 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final d = _devis();
    var frais = _frais(10, 5, 8);
    final demandes = <(String, bool)>[];
    double total() => 195 + frais.fold<double>(0, (s, f) => s + f.montant);
    final c = DevisGuideConversation(
      flux: (_) => const Stream.empty(),
      instantane: () => d.instantane(client: const {}, sousTotal: 195, majorations: const [], totalHt: total(), totalTtc: total() * 1.1),
      appliquer: d.appliquer,
      enregistrer: () async => (id: 'q1', le: '2026-11-24T10:00:00Z'),
      resultat: d.resultat,
    );
    late StateSetter maj;
    await tester.pumpWidget(MaterialApp(
      debugShowCheckedModeBanner: false,
      home: StatefulBuilder(builder: (context, setState) {
        maj = setState;
        return ProDevisGuideView(
          titre: 'Devis 2026-0002',
          sousTitre: 'Brouillon',
          conversation: c,
          donnees: d,
          totalHt: total(),
          totalTtc: total() * 1.1,
          sousTotal: 195,
          frais: frais,
          onFrais: (id, actif) {
            demandes.add((id, actif));
            maj(() => frais = _frais(id == 'coord' && !actif ? 0 : 10, 5, 8));
          },
          onRetour: () {},
          onEnvoyer: () {},
          onChange: () {},
          onAjouterOuvrage: (_) async {},
          onAjouterFourniture: (_, {String parentTaskId = ''}) async {},
          onAjouterLot: () async {},
          onSupprimer: (_, __) {},
          onEditionDetaillee: () {},
          feuilleOuverte: true,
          tauxTva: 'TVA 10 %',
        );
      }),
    ));
    await tester.pumpAndSettle();
    expect(find.text('Sous-total des lignes'), findsOneWidget);
    expect(find.text('Coordination de chantier 10 %'), findsOneWidget);
    expect(find.text('Provision aléas de chantier 5 %'), findsOneWidget);
    expect(find.text('Assurance décennale 8 %'), findsOneWidget);
    expect(find.text('Retirer'), findsNWidgets(3));
    await expectLater(find.byType(ProDevisGuideView), matchesGoldenFile('goldens/pro_devis_frais.png'));

    await tester.ensureVisible(find.text('Retirer').first);
    await tester.tap(find.text('Retirer').first);
    await tester.pumpAndSettle();
    expect(demandes, [('coord', false)]);
    expect(find.text('Ajouter'), findsOneWidget);
    expect(find.text('non compté'), findsOneWidget);
    expect(find.text('Retirer'), findsNWidgets(2));
  });
}
