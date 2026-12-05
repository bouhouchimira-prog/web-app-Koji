import 'dart:io';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:koji/app/account_provider.dart';
import 'package:koji/app/koji_pro_api.dart';
import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_nav.dart';
import 'package:koji/core/theme_provider.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_icons.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';
import 'package:koji/features/account/revocation_apple.dart';

/// Pages légales du site (confidentialité, conditions, cookies) : la
/// politique de confidentialité, avec le sommaire des autres. Avant, la page
/// des conditions particuliers, encore en attente de l'avocat (revue du
/// 30 nov. : Apple veut une politique lisible).
const pagesLegalesUrl = 'https://getkoji.io/legal/confidentialite';
const pagesLegalesConditionsUrl =
    'https://getkoji.io/legal/conditions-particuliers';
const pagesLegalesCookiesUrl = 'https://getkoji.io/legal/cookies';

/// Page de suppression du site, quand aucune session n'est ouverte dans
/// l'app (accès par code de chantier).
const _suppressionWebUrl = 'https://signature.getkoji.io/legal/delete-account';

/// « Télécharger mes documents » (audit n° 56) : devis signés et factures
/// en PDF, dans une archive ZIP préparée par le site
/// (/api/client/documents), puis proposée au partage. Remplacé dans les
/// tests.
final clientTelechargerDocumentsProvider =
    Provider<Future<void> Function()>((ref) => () async {
          final octets = await ref
              .read(marketplaceRepositoryProvider)
              .getFichierClient('/api/client/documents');
          final dossier = await getTemporaryDirectory();
          final jour = DateTime.now().toIso8601String().substring(0, 10);
          final fichier = File('${dossier.path}/koji-mes-documents-$jour.zip');
          await fichier.writeAsBytes(octets);
          await Share.shareXFiles(
              [XFile(fichier.path, mimeType: 'application/zip')]);
        });

bool _sessionAppOuverte() {
  try {
    return Supabase.instance.client.auth.currentSession != null;
  } catch (_) {
    // Supabase non initialisé (tests) : pas de session d'app.
    return false;
  }
}

/// Envoie la demande de suppression (/api/account/deletion-request) avec la
/// session ouverte : compte de l'app d'abord, sinon compte du site. Renvoie
/// faux quand aucune session n'est ouverte.
final clientDemandeSuppressionProvider =
    Provider<Future<bool> Function()>((ref) => () async {
          if (_sessionAppOuverte()) {
            await ref.read(kojiProApiProvider).post(
                '/api/account/deletion-request', {
              'accountType': 'client',
              'reason': '',
              // Compte ouvert avec Apple : accès révoqué chez Apple.
              ...await champsRevocationApple(),
            });
            return true;
          }
          if (ref.read(kojiWebApiClientProvider).isLoggedIn) {
            await ref
                .read(marketplaceRepositoryProvider)
                .requestAccountDeletion('');
            return true;
          }
          return false;
        });

/// Notifications du téléphone autorisées pour Koji ? Nulle quand on ne sait
/// pas (Firebase absent, tests).
final clientNotificationsTelephoneProvider =
    FutureProvider.autoDispose<bool?>((ref) async {
  try {
    if (Firebase.apps.isEmpty) return null;
    final reglages = await FirebaseMessaging.instance.getNotificationSettings();
    return switch (reglages.authorizationStatus) {
      AuthorizationStatus.authorized || AuthorizationStatus.provisional => true,
      AuthorizationStatus.denied => false,
      _ => null,
    };
  } catch (_) {
    return null;
  }
});

/// « Sur ce téléphone · désactivées » touché (audit outils n° 53) : redemande
/// l'autorisation (Android 13 et plus, iOS jamais décidé) ; sur iPhone, si
/// elle reste refusée, ouvre les réglages de l'app (`app-settings:`). Sans
/// nouveau paquet : Android n'a pas d'adresse publique pour ses réglages,
/// la ligne dit alors où aller. Remplacé dans les tests.
final clientAutoriserNotificationsProvider =
    Provider<Future<void> Function()>((ref) {
  return () async {
    try {
      if (Firebase.apps.isEmpty) return;
      final r = await FirebaseMessaging.instance.requestPermission();
      final refuse = r.authorizationStatus == AuthorizationStatus.denied;
      if (refuse && Platform.isIOS) {
        await launchUrl(Uri.parse('app-settings:'));
      }
    } catch (_) {
      // Rien à faire : la ligne garde son texte.
    }
  };
});

/// Familles de notifications envoyées sur le téléphone (maquette CLI-06),
/// dans l'ordre et avec les mots du site (FAMILLES_NOTIFICATIONS,
/// lib/notifications-particulier-envoi.js).
const clientFamillesNotifications = [
  ('devis', 'Devis et propositions',
      'devis à signer, nouvelle version, devis bientôt expiré, devis signé, '
          'rétractation enregistrée, entreprise positionnée'),
  ('chantier', 'Chantier',
      'démarrage, ouvrage à valider, photo du jour, signalement pris en compte, réserve levée, fin de chantier et avis'),
  ('messages', 'Messages', "message ou réponse d'une entreprise"),
  ('paiements', 'Paiements', 'facture à payer, paiement reçu'),
];

/// Réglages par défaut (PREFERENCES_DEFAUT du site) : chaque famille sur le
/// téléphone (l'autorisation du téléphone vaut accord), e-mail coupé.
const clientPreferencesNotificationsDefaut = {
  'devis': true,
  'chantier': true,
  'messages': true,
  'paiements': true,
  'email': false,
  'masquerContenu': false,
};

/// Interrupteur d'une ligne de réglage (`.kc3-sw` du site).
class ClientInterrupteur extends StatelessWidget {
  const ClientInterrupteur({super.key, required this.actif});

  final bool actif;

  @override
  Widget build(BuildContext context) => AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        width: 40,
        height: 24,
        padding: const EdgeInsets.all(3),
        alignment: actif ? Alignment.centerRight : Alignment.centerLeft,
        decoration: BoxDecoration(
          color: actif ? ClCharte.marine : ClCharte.ligne,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Container(
          width: 18,
          height: 18,
          decoration: const BoxDecoration(
              color: ClCharte.blanc, shape: BoxShape.circle),
        ),
      );
}

/// « Paramètres » (maquette CLI-06) : notifications (Dans Koji, l'autorisation
/// du téléphone, les quatre familles, « Par e-mail aussi », « Masquer le
/// contenu sur l'écran verrouillé », enregistrés sur le site :
/// /api/client/notifications/preferences), langue, affichage (thème), Mes
/// données (télécharger : /api/account/export ; supprimer :
/// /api/account/deletion-request), déconnexion, pages légales. « Supprimer
/// mon compte » est le second écran de la maquette.
class ClientParametresScreen extends ConsumerStatefulWidget {
  const ClientParametresScreen({super.key});

  @override
  ConsumerState<ClientParametresScreen> createState() =>
      _ClientParametresScreenState();
}

class _ClientParametresScreenState
    extends ConsumerState<ClientParametresScreen> {
  bool _suppression = false;
  bool _compris = false;
  bool _envoi = false;
  bool _demandeEnvoyee = false;
  bool _export = false;
  bool _exportDocuments = false;

  /// Réglages des notifications lus sur le site ; nuls tant qu'ils ne sont
  /// pas lus (interrupteurs inactifs).
  Map<String, bool>? _prefs;
  String? _erreurPrefs;

  @override
  void initState() {
    super.initState();
    _chargerPreferences();
  }

  Future<void> _chargerPreferences() async {
    if (!ref.read(kojiWebApiClientProvider).isLoggedIn) {
      _erreurPrefs = 'Connectez-vous à votre espace Koji pour régler '
          'les notifications.';
      return;
    }
    try {
      final lues = await ref
          .read(marketplaceRepositoryProvider)
          .getNotificationPreferences();
      if (mounted) {
        setState(() =>
            _prefs = {...clientPreferencesNotificationsDefaut, ...lues});
      }
    } catch (_) {
      if (mounted) {
        setState(() => _erreurPrefs =
            'Impossible de lire vos réglages de notifications.');
      }
    }
  }

  /// Enregistré dès que l'interrupteur change ; en cas d'échec, il revient
  /// où il était et le dit.
  Future<void> _changer(String cle, bool valeur) async {
    final avant = _prefs;
    if (avant == null) return;
    setState(() {
      _prefs = {...avant, cle: valeur};
      _erreurPrefs = null;
    });
    try {
      final enregistrees = await ref
          .read(marketplaceRepositoryProvider)
          .updateNotificationPreferences({cle: valeur});
      if (mounted) {
        setState(() => _prefs = {
              ...clientPreferencesNotificationsDefaut,
              ...enregistrees
            });
      }
    } catch (err) {
      if (mounted) {
        setState(() {
          _prefs = avant;
          _erreurPrefs = err is KojiWebApiException
              ? err.message
              : 'Réglage non enregistré. Réessayez.';
        });
      }
    }
  }

  Widget _bascule(String cle, String titre, String detail) {
    final p = _prefs ?? clientPreferencesNotificationsDefaut;
    final actif = p[cle] ?? false;
    return Semantics(
      toggled: actif,
      child: ClRangee(
        titre: titre,
        detail: detail,
        fin: ClientInterrupteur(actif: actif),
        onTap: _prefs == null ? null : () => _changer(cle, !actif),
      ),
    );
  }

  void _retour() {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/client/profil');
    }
  }

  void _voirSuppression(bool ouvert) => setState(() {
        _suppression = ouvert;
        _compris = false;
      });

  void _message(String texte) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(texte)));
  }

  Future<void> _telecharger() async {
    if (_export) return;
    setState(() => _export = true);
    try {
      final octets =
          await ref.read(marketplaceRepositoryProvider).getAccountExportJson();
      final dossier = await getTemporaryDirectory();
      final jour = DateTime.now().toIso8601String().substring(0, 10);
      final fichier = File('${dossier.path}/koji-donnees-$jour.json');
      await fichier.writeAsBytes(octets);
      await Share.shareXFiles([XFile(fichier.path)]);
    } catch (err) {
      _message(err is KojiWebApiException
          ? err.message
          : "Impossible d'exporter vos données.");
    } finally {
      if (mounted) setState(() => _export = false);
    }
  }

  Future<void> _telechargerDocuments() async {
    if (_exportDocuments) return;
    setState(() => _exportDocuments = true);
    try {
      await ref.read(clientTelechargerDocumentsProvider)();
    } catch (err) {
      _message(err is KojiWebApiException
          ? err.message
          : "Impossible de préparer vos documents.");
    } finally {
      if (mounted) setState(() => _exportDocuments = false);
    }
  }

  Future<void> _supprimer() async {
    setState(() => _envoi = true);
    try {
      final envoyee = await ref.read(clientDemandeSuppressionProvider)();
      if (!envoyee) {
        await launchUrl(Uri.parse(_suppressionWebUrl),
            mode: LaunchMode.externalApplication);
        return;
      }
      if (mounted) setState(() => _demandeEnvoyee = true);
    } catch (err) {
      _message(err is KojiWebApiException
          ? err.message
          : "Impossible d'envoyer la demande. Réessayez ou écrivez à "
              'contact@getkoji.io.');
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  Future<void> _ouvrirPagesLegales([String url = pagesLegalesUrl]) async {
    try {
      await launchUrl(Uri.parse(url),
          mode: LaunchMode.externalApplication);
    } catch (_) {
      _message("Impossible d'ouvrir les pages légales.");
    }
  }

  @override
  Widget build(BuildContext context) {
    final account = ref.watch(currentAccountProvider).valueOrNull;
    final nom = account?.displayName ?? '';
    return PopScope(
      canPop: !_suppression,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _voirSuppression(false);
      },
      child: _suppression
          ? _ecranSuppression(nom)
          : _ecranParametres(nom, account?.email ?? ''),
    );
  }

  /// Pictogramme document sur l'écran de suppression seulement (maquette).
  Widget _telechargement({bool icone = false}) => ClRangee(
        icone: icone ? ClIcones.document : null,
        titre: 'Télécharger mes données',
        // Audit n° 57 : même libellé que le site.
        detail: 'projets, devis, messages, en un fichier',
        fin: _export
            ? const SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(
                    strokeWidth: 2, color: ClCharte.marine),
              )
            : null,
        onTap: _telecharger,
      );

  /// Devis signés et factures en PDF (archive ZIP), avant de supprimer.
  Widget _documents({bool icone = false}) => ClRangee(
        icone: icone ? ClIcones.document : null,
        titre: 'Télécharger mes documents',
        detail: 'devis signés et factures en PDF',
        fin: _exportDocuments
            ? const SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(
                    strokeWidth: 2, color: ClCharte.marine),
              )
            : null,
        onTap: _telechargerDocuments,
      );

  Widget _ecranParametres(String nom, String email) {
    final mode = ref.watch(themeProvider);
    Widget theme(ThemeMode m, String titre, [String detail = '']) => ClRangee(
          titre: titre,
          detail: detail,
          fin: mode == m
              ? const KojiIcon(KojiIcons.check,
                  size: 18, color: ClCharte.marine, strokeWidth: 2.4)
              : const SizedBox(width: 18),
          onTap: () => ref.read(themeProvider.notifier).setTheme(m),
        );

    return ClEcran(
      titre: 'Paramètres',
      sousTitre: nom,
      onRetour: _retour,
      corps: ClCorps(children: [
        const ClSection('Notifications'),
        ClRangee(
          titre: 'Dans Koji',
          detail: "toujours : ici et sur la cloche de l'écran Projets",
          onTap: () => context.push('/client/notifications'),
        ),
        ClRangee(
          titre: 'Sur ce téléphone',
          detail: switch (ref.watch(clientNotificationsTelephoneProvider).valueOrNull) {
            true => 'autorisées dans les réglages du téléphone',
            false => 'désactivées : à autoriser dans les réglages du téléphone',
            null => 'selon les réglages du téléphone',
          },
          onTap: ref.watch(clientNotificationsTelephoneProvider).valueOrNull ==
                  false
              ? () async {
                  await ref.read(clientAutoriserNotificationsProvider)();
                  ref.invalidate(clientNotificationsTelephoneProvider);
                }
              : null,
        ),
        for (final (cle, titre, detail) in clientFamillesNotifications)
          _bascule(cle, titre, detail),
        _bascule(
            'email',
            'Par e-mail aussi',
            email.isEmpty
                ? 'les familles activées, aussi par e-mail'
                : 'les familles activées, aussi à $email'),
        _bascule('masquerContenu', "Masquer le contenu sur l'écran verrouillé",
            'le téléphone affiche seulement « Vous avez une nouvelle notification. »'),
        if (_erreurPrefs != null) ClInfo(_erreurPrefs!),
        const ClInfo('Une urgence arrive toujours sur le téléphone. '
            'Jamais de publicité.'),
        const ClSection('Langue'),
        const ClRangee(
          titre: 'Français',
          detail: 'les messages des compagnons vous arrivent en français',
        ),
        const ClSection('Affichage'),
        theme(ThemeMode.light, 'Clair'),
        theme(ThemeMode.dark, 'Sombre'),
        theme(ThemeMode.system, 'Automatique', 'comme le téléphone'),
        const ClSection('Mes données'),
        _telechargement(),
        _documents(),
        ClRangee(
          titre: 'Supprimer mon compte',
          detail: "sous 30 jours ; les factures restent chez l'entreprise",
          onTap: () => _voirSuppression(true),
        ),
        const ClSection('Compte'),
        ClRangee(
          titre: 'Se déconnecter',
          detail: email,
          onTap: () => openClientNav(context, ref, 'deconnexion'),
        ),
        Wrap(
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            // Trois liens comme le site (audit outils n° 54) ; le contenu
            // des pages attend l'avocat.
            ClLien('Conditions particuliers',
                taille: 12,
                onTap: () =>
                    _ouvrirPagesLegales(pagesLegalesConditionsUrl)),
            Text(', ', style: ClCharte.texte(12, couleur: ClCharte.gris)),
            ClLien('confidentialité', taille: 12, onTap: _ouvrirPagesLegales),
            Text(' et ', style: ClCharte.texte(12, couleur: ClCharte.gris)),
            ClLien('cookies',
                taille: 12,
                onTap: () => _ouvrirPagesLegales(pagesLegalesCookiesUrl)),
            Text(' : pages légales.',
                style: ClCharte.texte(12, couleur: ClCharte.gris)),
          ],
        ),
      ]),
    );
  }

  Widget _ecranSuppression(String nom) {
    final blocs = _demandeEnvoyee
        ? <Widget>[
            Text('Votre demande est envoyée.', style: ClCharte.titre(22)),
            Text(
                "L'équipe Koji supprime votre compte et vos données sous 30 "
                'jours et vous le confirme par e-mail.',
                style: ClCharte.texte(14, hauteur: 1.5)),
            ClBouton('Retour aux paramètres',
                secondaire: true, onPressed: () => _voirSuppression(false)),
          ]
        : <Widget>[
            Text(
                'Vos projets, messages et photos seront effacés sous 30 jours ; '
                "l'équipe Koji vous le confirme par e-mail.",
                style: ClCharte.texte(14, hauteur: 1.5)),
            const ClInfo('Les devis signés et les factures sont conservés par '
                'chaque entreprise pendant la durée légale. Vous pouvez '
                'les télécharger avant, avec vos données.'),
            _documents(icone: true),
            _telechargement(icone: true),
            ClCase(
              cochee: _compris,
              onChanged: (v) => setState(() => _compris = v),
              label:
                  'Je comprends que mon compte et mes projets seront supprimés',
            ),
            ClBouton('Supprimer mon compte',
                contour: true,
                charge: _envoi,
                onPressed: _compris ? _supprimer : null),
            ClBouton('Garder mon compte',
                secondaire: true, onPressed: () => _voirSuppression(false)),
          ];
    return ClEcran(
      titre: 'Supprimer mon compte',
      sousTitre: nom,
      onRetour: () => _voirSuppression(false),
      corps: ClCorps(children: blocs),
    );
  }
}
