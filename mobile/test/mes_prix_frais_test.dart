import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:koji/app/koji_app_config.dart';
import 'package:koji/app/koji_pro_api.dart';
import 'package:koji/design/koji_theme.dart';
import 'package:koji/features/bibliotheque/bibliotheque_repository.dart';
import 'package:koji/features/bibliotheque/mes_prix_frais.dart';

// « Mes prix » › Frais ajoutés aux devis (décision D-7 du 28 nov. 2026) :
// chaque entreprise règle ses frais, comme sur le site.

class _FakeRepo extends BibliothequeRepository {
  _FakeRepo() : super(KojiProApi(tokenProvider: () async => 'test'));
  final enregistres = <List<Map<String, dynamic>>>[];

  @override
  Future<void> enregistrerMajorations(List<Map<String, dynamic>> liste) async => enregistres.add(liste);
}

Future<_FakeRepo> _pump(WidgetTester tester, double largeur, List<dynamic>? compte) async {
  tester.view.physicalSize = Size(largeur, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final repo = _FakeRepo();
  await tester.pumpWidget(ProviderScope(
    overrides: [
      bibliothequeRepositoryProvider.overrideWithValue(repo),
      majorationsCompteProvider.overrideWith((ref) async => compte),
    ],
    child: MaterialApp(
      theme: KojiTheme.light(KojiAppKind.entreprise),
      home: const Scaffold(body: SingleChildScrollView(padding: EdgeInsets.all(16), child: MesPrixFrais())),
    ),
  ));
  await tester.pumpAndSettle();
  return repo;
}

void main() {
  for (final largeur in [320.0, 390.0]) {
    testWidgets('rien de coché par défaut, sans débordement à $largeur px', (tester) async {
      await _pump(tester, largeur, null);
      expect(tester.takeException(), isNull);
      expect(find.text('Frais ajoutés aux devis'), findsOneWidget);
      for (final nom in ['Coordination de chantier', 'Provision aléas de chantier', 'Déplacement', 'Intervention minimum', 'Assurance décennale']) {
        expect(find.text(nom), findsOneWidget);
      }
      final cases = tester.widgetList<Checkbox>(find.byType(Checkbox));
      expect(cases.length, 5);
      expect(cases.every((c) => c.value == false), isTrue);
    });
  }

  testWidgets("l'entreprise coche ses frais, règle son pourcentage et enregistre", (tester) async {
    final repo = await _pump(tester, 390, [
      {'id': 'sc-assur', 'label': 'Assurance décennale', 'percent': 8, 'mode': 'client', 'calculationBase': 'chiffrage_cumule'},
    ]);
    await tester.tap(find.byType(Checkbox).first);
    await tester.enterText(find.byType(TextFormField).first, '12,5');
    await tester.pump();
    await tester.ensureVisible(find.text('Enregistrer mes frais'));
    await tester.tap(find.text('Enregistrer mes frais'));
    await tester.pumpAndSettle();
    expect(repo.enregistres, hasLength(1));
    final liste = repo.enregistres.single;
    expect([for (final m in liste) m['id']], ['sc-coord', 'sc-alea', 'sc-dep', 'sc-min', 'sc-assur']);
    expect(liste.first, {'id': 'sc-coord', 'label': 'Coordination de chantier', 'percent': 12.5, 'mode': 'client', 'calculationBase': 'total_lots'});
    expect(liste.last, {'id': 'sc-assur', 'label': 'Assurance décennale', 'percent': 8.0, 'mode': 'client', 'calculationBase': 'chiffrage_cumule'});
    expect(liste[1]['mode'], 'excluded');
  });

  testWidgets("comme sur le site : un compte dont aucun frais n'est montré garde ses frais cachés", (tester) async {
    final cache = await _pump(tester, 390, [
      {'id': 'sc-coord', 'label': 'Coordination de chantier', 'percent': 10, 'mode': 'internal'},
    ]);
    await tester.ensureVisible(find.text('Enregistrer mes frais'));
    await tester.tap(find.text('Enregistrer mes frais'));
    await tester.pumpAndSettle();
    expect(cache.enregistres.single.first['mode'], 'internal');
  });
}
