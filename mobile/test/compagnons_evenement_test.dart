import 'package:flutter_test/flutter_test.dart';
import 'package:koji/features/calendar/data/compagnons_evenement.dart';

// T-54 : les compagnons d'un événement sont ceux de la page Équipe, lus par
// l'API du site (mêmes formes que tests/unit/calendrier-compagnons.test.js).
void main() {
  test('un compagnon de la page Équipe, pour le choix du formulaire', () {
    expect(compagnonPourChoix({'id': 'w1', 'nom': 'Rui Costa', 'metier': 'Carreleur', 'statut': 'arrive'}),
        {'id': 'w1', 'first_name': 'Rui Costa', 'last_name': '', 'profession': 'Carreleur'});
    expect(compagnonPourChoix({'id': 'w2'})['first_name'], 'Compagnon');
  });

  test("les compagnons d'un événement renvoyés par le site", () {
    final w = compagnonsDeLEvenement({
      'id': 'e1',
      'workers': [
        {'id': 'w2', 'nom': 'Léa Martin', 'metier': 'Peintre', 'chef': false},
        {'id': 'w1', 'nom': 'Rui Costa', 'metier': 'Carreleur', 'chef': true},
      ],
    });
    expect([for (final x in w) (x.workerId, x.firstName, x.profession, x.isChef, x.eventId)], [
      ('w2', 'Léa Martin', 'Peintre', false, 'e1'),
      ('w1', 'Rui Costa', 'Carreleur', true, 'e1'),
    ]);
    expect(compagnonsDeLEvenement(null), isEmpty);
    expect(compagnonsDeLEvenement({'id': 'e2', 'workers': []}), isEmpty);
    expect(compagnonsDeLEvenement({'id': 'e3'}), isEmpty, reason: 'ancien site sans compagnons');
  });
}
