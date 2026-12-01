import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:koji/apps/client/signature_lien/signature_lien_api.dart';
import 'package:koji/apps/entreprise/devis/devis_envoi.dart';
import 'package:koji/apps/entreprise/pro_home/pro_home_data.dart';

// Lot A1 (1er déc. 2026) : un devis envoyé depuis l'app Koji Pro se signe
// exactement comme un devis du site. L'app n'envoie ni lien ni mot de passe ;
// le serveur (POST /api/quotes/envoi-app) les crée et les rend une fois.

const _lien = 'https://getkoji.io/signature/login?signatureToken=sig-1-abc&identifier=Koji-7K2M9Q';
const _signature = {'lien': _lien, 'identifiant': 'Koji-7K2M9Q', 'motDePasse': 'Koji-AB12-CD34'};

/// Faux serveur : garde la requête reçue, répond comme envoi-app.
({ProKojiWebClient api, List<http.Request> recues}) _serveur({Map<String, dynamic>? signature, int statut = 200}) {
  final recues = <http.Request>[];
  final client = MockClient((req) async {
    recues.add(req);
    if (statut >= 400) {
      return http.Response(jsonEncode({'error': 'Devis introuvable.'}), statut,
          headers: {'content-type': 'application/json; charset=utf-8'});
    }
    return http.Response(
      jsonEncode({'ok': true, 'sentAt': '2026-12-01T10:00:00.000Z', 'emailSent': null, 'emailError': '', 'signature': signature}),
      200,
      headers: {'content-type': 'application/json; charset=utf-8'},
    );
  });
  return (api: ProKojiWebClient(httpClient: client, accessToken: () => 'jeton-pro'), recues: recues);
}

void main() {
  test("l'envoi passe par le serveur, sans lien ni mot de passe venant de l'app", () async {
    final s = _serveur(signature: _signature);
    final acces = await envoyerPourPartage(s.api.envoyerDevisApp,
        quoteId: 'q-app-1', adresse: ' marie@exemple.fr ', telephone: '06 11 22 33 44');

    expect(s.recues, hasLength(1));
    final req = s.recues.single;
    expect(req.method, 'POST');
    expect(req.url.path, '/api/quotes/envoi-app');
    expect(req.headers['Authorization'], 'Bearer jeton-pro');
    final corps = jsonDecode(req.body) as Map<String, dynamic>;
    expect(corps['quoteId'], 'q-app-1');
    expect(corps['to'], 'marie@exemple.fr');
    expect(corps['kojiClient'], true);
    expect(corps['envoyerEmail'], false);
    for (final cle in ['lien', 'signatureUrl', 'signature_url', 'motDePasse', 'password', 'accessPassword', 'access_password', 'accessCode']) {
      expect(corps.containsKey(cle), isFalse, reason: cle);
    }
    expect(req.body.contains('koji-signature'), isFalse);

    expect(acces.lien, _lien);
    expect(acces.identifiant, 'Koji-7K2M9Q');
    expect(acces.motDePasse, 'Koji-AB12-CD34');
  });

  test('le message partagé et le SMS portent le lien et les identifiants du serveur', () {
    const acces = AccesSignatureEnvoye(lien: _lien, identifiant: 'Koji-7K2M9Q', motDePasse: 'Koji-AB12-CD34');
    final message = messagePartageSignature(client: 'Marie Lefèvre', numero: '2026-0042', montant: '5798.54 €', acces: acces);
    expect(message, contains('Bonjour Marie Lefèvre,'));
    expect(message, contains('Identifiant : Koji-7K2M9Q'));
    expect(message, contains('Mot de passe : Koji-AB12-CD34'));
    expect(message, contains(_lien));
    expect(message, isNot(contains('koji-signature')));

    final lu = AccesSignatureEnvoye.depuisReponse({'signature': _signature});
    final sms = texteSms(message: 'Bonjour', lien: lu.lien, identifiant: lu.identifiant, motDePasse: lu.motDePasse);
    expect(sms, 'Bonjour\nLien : $_lien\nIdentifiant : Koji-7K2M9Q · Mot de passe : Koji-AB12-CD34');
  });

  test("sans accès dans la réponse, rien n'est inventé et le partage échoue", () async {
    expect(AccesSignatureEnvoye.depuisReponse({'signature': null}).complet, isFalse);
    expect(AccesSignatureEnvoye.depuisReponse(const {}).lien, '');
    final s = _serveur(signature: null);
    await expectLater(envoyerPourPartage(s.api.envoyerDevisApp, quoteId: 'q1'), throwsA(isA<StateError>()));
  });

  test("l'erreur du serveur remonte telle quelle", () async {
    final s = _serveur(statut: 404);
    await expectLater(
      envoyerPourPartage(s.api.envoyerDevisApp, quoteId: 'q1'),
      throwsA(isA<ProKojiWebException>().having((e) => e.message, 'message', 'Devis introuvable.')),
    );
  });

  test("l'écran « lien de signature » de l'app Koji lit le lien et les deux formats d'identifiant", () {
    final l = lireLienSignature(_lien);
    expect(l.jeton, 'sig-1-abc');
    expect(l.identifiant, 'Koji-7K2M9Q');
    // Ancien identifiant d'un devis de l'app, accepté une fois par le serveur.
    expect(lireLienSignature('KOJI-7F3A2B').identifiant, 'KOJI-7F3A2B');
  });
}
