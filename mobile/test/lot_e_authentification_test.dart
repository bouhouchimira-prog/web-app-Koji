import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/lien_compte_site.dart';
import 'package:koji/apps/client/liens_entrants.dart';
import 'package:koji/apps/client/screens/client_profil_screen.dart';
import 'package:koji/apps/client/screens/client_retrouver_screen.dart';
import 'package:koji/features/auth/provider/auth_provider.dart';
import 'package:koji/features/auth/regles_connexion.dart';

// Lot E (audit du 1er déc. 2026) : démarrage sans session, liens du site
// ouverts dans l'app, règles du mot de passe, un seul mot de passe,
// suspension.
void main() {
  group('Liens du site ouverts dans l\'app (n° 11)', () {
    String? r(String chemin) => routeAppDuLienEntrant(Uri.parse(chemin));

    test('devis ou chantier du site : écran CLI-02 de l\'app', () {
      expect(r('/client/chantier/q1?onglet=devis'), '/client/devis/q1?onglet=devis');
      // Route interne ouverte avec ses données : gardée.
      expect(
          routeAppDuLienEntrant(Uri.parse('/client/chantier/k1'), chantierCharge: true),
          isNull);
    });

    test('pages du site sans équivalent direct', () {
      expect(r('/client'), '/client-home');
      expect(r('/client/chantiers'), '/client-home');
      expect(r('/client/radar/new'), '/client/marketplace/new');
      expect(r('/client/radar/o1'), '/client/projet/o1');
      expect(r('/client/radar/o1?entreprise=p1'),
          '/client/messages?fil=${Uri.encodeQueryComponent('o1:p1')}');
      expect(r('/client/notifications/n1'), '/client/notifications');
    });

    test('pages de l\'app gardées telles quelles', () {
      for (final c in ['/client-home', '/client/messages', '/client/projet/o1', '/client/devis/q1', '/client/signature-lien', '/client/marketplace/new']) {
        expect(r(c), isNull, reason: c);
      }
    });

    test('lien de signature : l\'écran de signature de l\'app, avec le lien entier', () {
      expect(r('/signature/AbC_12-x'),
          '/client/signature-lien?lien=${Uri.encodeQueryComponent('https://getkoji.io/signature/AbC_12-x')}');
      expect(r('/signature/login?signatureToken=t1&identifier=Koji-AB12CD'),
          startsWith('/client/signature-lien?lien='));
      expect(r('/signature'), '/client/signature-lien');
      // Les avenants restent sur le site.
      expect(r('/signature/avenant/t1'), isNull);
    });
  });

  group('Démarrage et garde de session (n° 3)', () {
    test('sans aucune session : « Retrouver mon projet », la page demandée ensuite', () {
      expect(redirectionClient(Uri.parse('/client-home'), sessionApp: false, sessionSite: false),
          '/client/marketplace/login');
      expect(redirectionClient(Uri.parse('/client/messages?fil=a:b'), sessionApp: false, sessionSite: false),
          '/client/marketplace/login?next=${Uri.encodeQueryComponent('/client/messages?fil=a:b')}');
    });

    test('un espace retrouvé par code suffit (sans compte de l\'app)', () {
      expect(redirectionClient(Uri.parse('/client-home'), sessionApp: false, sessionSite: true), isNull);
      expect(redirectionClient(Uri.parse('/client/profil'), sessionApp: true, sessionSite: false), isNull);
    });

    test('pages publiques ouvertes sans session', () {
      for (final c in pagesPubliquesClient) {
        expect(redirectionClient(Uri.parse(c), sessionApp: false, sessionSite: false), isNull, reason: c);
      }
    });

    test('?next= : une page de l\'app seulement', () {
      expect(cheminRetourApp('/client/devis/q1'), '/client/devis/q1');
      for (final v in ['https://evil.example', '//evil.example', '/login', '/client/marketplace/login', 'client', '', null]) {
        expect(cheminRetourApp(v), isNull, reason: '$v');
      }
    });

    test('« Décrire un projet » reste dans l\'app (n° 9)', () {
      expect(cheminDecrireProjet(sessionOuverte: true), '/client/marketplace/new');
      // Messagerie n° 3 : l'assistant s'ouvre sans compte, l'espace se crée
      // à l'analyse ou à la publication.
      expect(cheminDecrireProjet(sessionOuverte: false), '/client/marketplace/new');
      expect(redirectionClient(Uri.parse('/client/marketplace/new'), sessionApp: false, sessionSite: false), isNull);
    });
  });

  group('Mot de passe et connexion (n° 14, 15, 16, 23, 34)', () {
    test('trois règles, comme le site', () {
      expect(regleMotDePasse('court1'), contains('8 caractères'));
      expect(regleMotDePasse('seulementdeslettres'), contains('une lettre et un chiffre'));
      expect(regleMotDePasse('12345678'), contains('une lettre et un chiffre'));
      expect(regleMotDePasse('monkoji2026'), contains('koji'));
      expect(regleMotDePasse('camille2026', 'camille@exemple.fr'), contains('e-mail'));
      expect(regleMotDePasse('Bonjour2026'), isNull);
    });

    test('erreurs de Supabase reconnues', () {
      expect(identifiantsRefuses(const AuthException('Invalid login credentials')), isTrue);
      expect(adresseNonConfirmee(const AuthException('Email not confirmed')), isTrue);
      expect(authErrorMessage(const AuthException('User is banned', code: 'user_banned')),
          contains('suspendu'));
    });

    test('quel mot de passe le Profil change', () {
      expect(modeMotDePasse(sessionApp: false, fournisseurs: const []), ModeMotDePasse.site);
      expect(modeMotDePasse(sessionApp: true, fournisseurs: const ['email', 'google']), ModeMotDePasse.app);
      expect(modeMotDePasse(sessionApp: true, fournisseurs: const ['apple']), ModeMotDePasse.fournisseur);
    });

    test('compte suspendu : message du site reconnu (403)', () {
      expect(messageSuspension(KojiWebApiException(403, 'Ce compte est suspendu. Écrivez à contact@getkoji.io.')),
          contains('suspendu'));
      expect(messageSuspension(KojiWebApiException(403, 'Confirmez votre adresse')), isNull);
      expect(messageSuspension(KojiWebApiException(500, 'suspendu')), isNull);
    });

    test('échéance lue dans les jetons d\'avant et d\'après le lot E', () {
      String jeton(String texte) => base64Url.encode(utf8.encode(texte)).replaceAll('=', '');
      expect(echeanceJetonPortail(jeton('c1.1767225600000.sig'))?.millisecondsSinceEpoch, 1767225600000);
      expect(echeanceJetonPortail(jeton('c1.1767225600000.2.sid.sig'))?.millisecondsSinceEpoch, 1767225600000);
    });
  });
}
