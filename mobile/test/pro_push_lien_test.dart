import 'package:flutter_test/flutter_test.dart';

import 'package:koji/apps/entreprise/pro_push_lien.dart';
import 'package:koji/features/koji/koji_assistant.dart' show routeApp;

// Notification de Koji Pro touchée (push `{type, lien}` du site) : l'écran
// de l'app qui s'ouvre. Rien n'est envoyé.

void main() {
  String route(String lien) => routeProDuPush({'type': 'x', 'lien': lien});

  test('Radar, fil, demande KojiPage : leur écran dans l\'app', () {
    expect(route('/marketplace/radar-17'), '/marketplace/radar-17');
    expect(route('/messages?fil=radar%3Aradar-17'), '/messages/fil/radar%3Aradar-17');
    expect(route('/messages?fil=devis:q1'), '/messages/fil/devis%3Aq1');
    expect(route('/messages'), '/messages');
    expect(route('/kojipage/demandes?id=l1'), '/kojipage/demandes/l1');
    expect(route('/kojipage/demandes'), '/kojipage/demandes');
    expect(route('/calendrier'), '/calendrier');
  });

  test('lien absent, inconnu ou externe : le centre des notifications', () {
    expect(routeProDuPush(const {}), '/notifications');
    expect(route(''), '/notifications');
    expect(route('/marketplace/positions'), '/notifications');
    expect(route('/inconnu/x'), '/notifications');
    expect(route('https://ailleurs.example/marketplace/radar-17'), '/notifications');
  });

  test('les boutons des notifications suivent la même table', () {
    expect(routeApp('/marketplace/radar-17'), '/marketplace/radar-17');
    expect(routeApp('/kojipage/demandes/l1'), '/kojipage/demandes/l1');
  });
}
