import 'package:flutter_test/flutter_test.dart';

import 'package:koji/apps/client/client_chantier_widgets.dart';
import 'package:koji/apps/client/client_push_lien.dart';

// Notification du téléphone touchée (CLI-04) : l'écran de l'app Koji qui
// s'ouvre pour le `lien` joint par le site (donneesPush).

void main() {
  String route(String lien, [String type = '']) =>
      routeClientDuPush({'type': type, 'lien': lien});

  test('devis, facture, réserve : le devis du site et son onglet', () {
    expect(route('/client/chantier/q1?onglet=devis', 'devis.a_signer'),
        '/client/devis/q1?onglet=devis');
    expect(route('/client/chantier/q1?onglet=paiements', 'facture.emise'),
        '/client/devis/q1?onglet=paiements');
    expect(route('/client/chantier/q1', 'task.started'), '/client/devis/q1');
  });

  test('message, proposition, urgence, paiements : même adresse dans l\'app',
      () {
    expect(route('/client/messages?fil=o1%3Ae1', 'radar.message'),
        '/client/messages?fil=o1%3Ae1');
    expect(route('/client/projet/o1', 'radar.positionnement'),
        '/client/projet/o1');
    expect(route('/client/urgence/u1', 'urgence.acceptee'),
        '/client/urgence/u1');
    expect(route('/client/paiements'), '/client/paiements');
    expect(route('/client'), '/client-home');
  });

  test(
      'lien du site vers un fil (« Écrire à l\'entreprise » d\'un chantier, '
      'proposition) : le fil dans Messages', () {
    expect(routeAppDuLienSite('/client/messages?fil=devis%3Aq1'),
        '/client/messages?fil=devis%3Aq1');
    expect(routeAppDuLienSite('https://getkoji.io/client/messages?fil=kojipage:l1'),
        '/client/messages?fil=kojipage%3Al1');
    expect(routeAppDuLienSite('/client/messages'), '/client/messages');
    expect(routeAppDuLienSite('/client/radar/radar-17?entreprise=u1'),
        '/client/messages?fil=radar-17%3Au1');
    expect(routeAppDuLienSite('https://ailleurs.example/client/messages?fil=devis%3Aq1'),
        isNull);
    expect(route('/client/messages?fil=devis%3Aq1', 'company.reply'),
        '/client/messages?fil=devis%3Aq1');
  });

  test(
      'liste des notifications et liens du site : urgence, propositions, '
      'pages du compte (audit n° 44 et 64)', () {
    expect(routeAppDuLienSite('/client/urgence/u1'), '/client/urgence/u1');
    expect(routeAppDuLienSite('/client/urgence'), '/client/urgence');
    expect(routeAppDuLienSite('/client/urgence/nouvelle/fuite'),
        '/client/urgence/nouvelle/fuite');
    expect(routeAppDuLienSite('/client/projet/o1'), '/client/projet/o1');
    expect(routeAppDuLienSite('/client/radar/o1'), '/client/projet/o1');
    expect(routeAppDuLienSite('/client/notifications'),
        '/client/notifications');
    expect(routeAppDuLienSite('/client/parametres'), '/client/parametres');
    expect(routeAppDuLienSite('/client'), '/client-home');
    expect(routeAppDuLienSite('/urgences'), isNull);
  });

  test('lien absent, inconnu ou externe : la liste des notifications', () {
    expect(routeClientDuPush(const {}), '/client/notifications');
    expect(route(''), '/client/notifications');
    expect(route('/client/inconnu/x/y'), '/client/notifications');
    expect(route('https://ailleurs.example/client/projet/o1'),
        '/client/notifications');
    expect(route('/urgences'), '/client/notifications');
  });
}
