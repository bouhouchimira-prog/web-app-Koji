import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:supabase_flutter/supabase_flutter.dart';

import 'package:koji/app/account_provider.dart';
import 'package:koji/app/koji_pro_api.dart';
import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_nav.dart';
import 'package:koji/apps/client/lien_compte_site.dart';
import 'package:koji/features/auth/regles_connexion.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/features/marketplace/providers/marketplace_providers.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';
import 'package:koji/apps/client/client_prevenir_support.dart';

String _s(dynamic v) => v is String ? v.trim() : '';

/// « 06 •• •• 41 18 » : les deux premiers et les quatre derniers chiffres.
String masquerTelephone(String tel) {
  var chiffres = tel.replaceAll(RegExp(r'\D'), '');
  // +33 6… s'écrit 06…
  if (chiffres.length == 11 && chiffres.startsWith('33')) {
    chiffres = '0${chiffres.substring(2)}';
  }
  if (chiffres.length < 8) return chiffres.isEmpty ? '' : '•• ••';
  final fin = chiffres.substring(chiffres.length - 4);
  return '${chiffres.substring(0, 2)} •• •• ${fin.substring(0, 2)} ${fin.substring(2)}';
}

/// « s••••@••••.fr » : la première lettre et l'extension.
String masquerEmail(String email) {
  final at = email.indexOf('@');
  if (at < 1) return '';
  final point = email.lastIndexOf('.');
  final ext = point > at ? email.substring(point) : '';
  return '${email[0]}••••@••••$ext';
}

enum _Vue { liste, coordonnees, logement }

/// Quel mot de passe Profil › Mot de passe change (lot E, audit n° 23 :
/// « un seul compte, un seul mot de passe ») :
/// - [app] : compte de l'app avec e-mail et mot de passe. Celui de l'app
///   (Supabase) change par /api/auth/change-password ; le site recopie le
///   même mot de passe sur l'espace relié (lib/mot-de-passe-compte.js).
/// - [fournisseur] : compte de l'app ouvert avec Google ou Apple, sans mot de
///   passe : rien à changer, la ligne le dit.
/// - [site] : espace du site seul (« Retrouver mon projet ») : son mot de
///   passe, par /api/client/profile (le site le recopie sur un compte de
///   l'app relié).
enum ModeMotDePasse { app, fournisseur, site }

ModeMotDePasse modeMotDePasse({required bool sessionApp, required List<String> fournisseurs}) {
  if (!sessionApp) return ModeMotDePasse.site;
  return fournisseurs.contains('email') ? ModeMotDePasse.app : ModeMotDePasse.fournisseur;
}

ModeMotDePasse _modeCourant() {
  try {
    final session = Supabase.instance.client.auth.currentSession;
    final p = session?.user.appMetadata['providers'];
    final fournisseurs = p is List
        ? p.map((e) => '$e').toList()
        : [(session?.user.appMetadata['provider'] ?? '').toString()];
    return modeMotDePasse(sessionApp: session != null, fournisseurs: fournisseurs);
  } catch (_) {
    return ModeMotDePasse.site; // Supabase non initialisé (tests).
  }
}

/// Mode du mot de passe pour ce téléphone (remplaçable dans les tests).
final modeMotDePasseProvider = Provider<ModeMotDePasse Function()>((ref) => _modeCourant);

/// Change le mot de passe du compte de l'app, puis rouvre l'espace du site
/// (ses anciennes sessions sont fermées par le changement).
final changerMotDePasseAppProvider =
    Provider<Future<void> Function(String actuel, String nouveau)>((ref) =>
        (actuel, nouveau) async {
          await ref.read(kojiProApiProvider).post('/api/auth/change-password',
              {'currentPassword': actuel, 'newPassword': nouveau});
          await renouvelerSessionSite(ref.read(kojiWebApiClientProvider));
        });

/// « Profil » (maquette CLI-03) : Coordonnées masquées, Mon logement (avec
/// son ancienneté, utile pour la TVA), Langue, Notifications, Paramètres,
/// puis Aide. Les champs viennent du compte du site (/api/client/profile,
/// lib/particulier-users.js) : prénom, nom, téléphone, adresse, code
/// postal, ville, ancienneté du logement, mot de passe. Langue et
/// notifications se règlent dans Paramètres (audit du 1er déc., n° 48 à 51).
class ClientProfilScreen extends ConsumerStatefulWidget {
  const ClientProfilScreen({super.key});

  @override
  ConsumerState<ClientProfilScreen> createState() => _ClientProfilScreenState();
}

class _ClientProfilScreenState extends ConsumerState<ClientProfilScreen> {
  final _prenom = TextEditingController();
  final _nom = TextEditingController();
  final _telephone = TextEditingController();
  final _email = TextEditingController();
  final _adresse = TextEditingController();
  final _codePostal = TextEditingController();
  final _ville = TextEditingController();
  final _motDePasse = TextEditingController();
  final _nouveauMotDePasse = TextEditingController();

  _Vue _vue = _Vue.liste;
  bool _rempli = false;
  // Le logement a-t-il plus de 2 ans ? null : « Je ne sais pas ».
  bool? _plusDeDeuxAns;
  bool _logementModifie = false;
  bool _enregistrement = false;
  String? _erreur;

  @override
  void dispose() {
    for (final c in [
      _prenom,
      _nom,
      _telephone,
      _email,
      _adresse,
      _codePostal,
      _ville,
      _motDePasse,
      _nouveauMotDePasse,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  void _remplir(Map<String, dynamic> user) {
    if (_rempli) return;
    _rempli = true;
    final perso = user['personal'] is Map
        ? (user['personal'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    _email.text = _s(user['email']);
    _prenom.text = _s(perso['firstName']);
    _nom.text = _s(perso['lastName']);
    _telephone.text = _s(perso['phone']);
    _adresse.text = _s(perso['address']);
    _codePostal.text = _s(perso['postalCode']);
    _ville.text = _s(perso['city']);
    final logement = user['logement'];
    final v = logement is Map ? logement['plusDeDeuxAns'] : null;
    _plusDeDeuxAns = v is bool ? v : null;
  }

  void _ouvrirVue(_Vue vue) => setState(() {
        _vue = vue;
        _erreur = null;
      });

  /// Enregistre les coordonnées et l'adresse ; le type de compte et la
  /// structure déjà saisis ne sont pas envoyés, donc restent tels quels.
  Future<void> _enregistrer() async {
    // Plus de rognage (audit n° 20) : une espace fait partie du mot de passe.
    final nouveau = _nouveauMotDePasse.text;
    final actuel = _motDePasse.text;
    final mode = ref.read(modeMotDePasseProvider)();
    if (nouveau.isNotEmpty) {
      final regle = regleMotDePasse(nouveau, _email.text.trim());
      if (regle != null) {
        setState(() => _erreur = regle);
        return;
      }
    }
    setState(() {
      _enregistrement = true;
      _erreur = null;
    });
    try {
      final motDePasseApp = mode == ModeMotDePasse.app && nouveau.isNotEmpty;
      if (motDePasseApp) {
        if (actuel.isEmpty) throw KojiWebApiException(400, 'Saisissez votre mot de passe actuel.');
        await ref.read(changerMotDePasseAppProvider)(actuel, nouveau);
      }
      final motDePasseSite = mode == ModeMotDePasse.site && nouveau.isNotEmpty;
      await ref.read(marketplaceRepositoryProvider).updateClientProfile(
            personal: {
              'firstName': _prenom.text.trim(),
              'lastName': _nom.text.trim(),
              'phone': _telephone.text.trim(),
              'address': _adresse.text.trim(),
              'city': _ville.text.trim(),
              'postalCode': _codePostal.text.trim(),
            },
            password: motDePasseSite ? nouveau : null,
            currentPassword: motDePasseSite && actuel.isNotEmpty ? actuel : null,
            plusDeDeuxAns: _plusDeDeuxAns,
            envoyerLogement: _logementModifie,
          );
      _logementModifie = false;
      _motDePasse.clear();
      _nouveauMotDePasse.clear();
      ref.invalidate(clientPortalProfileProvider);
      if (!mounted) return;
      setState(() => _vue = _Vue.liste);
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(nouveau.isNotEmpty && mode != ModeMotDePasse.fournisseur
              ? 'Profil et mot de passe enregistrés. Vos autres appareils sont déconnectés.'
              : 'Profil enregistré.')));
    } catch (err) {
      if (mounted) {
        setState(() => _erreur = err is KojiWebApiException
            ? err.message
            : "Impossible d'enregistrer.");
      }
    } finally {
      if (mounted) setState(() => _enregistrement = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final connecte = ref.watch(kojiWebApiClientProvider).isLoggedIn;
    final account = ref.watch(currentAccountProvider).valueOrNull;
    final AsyncValue<Map<String, dynamic>> async = connecte
        ? ref.watch(clientPortalProfileProvider)
        : const AsyncData(<String, dynamic>{});
    final user = connecte ? async.valueOrNull : null;
    if (user != null) _remplir(user);

    final nomComplet = [_prenom.text.trim(), _nom.text.trim()]
        .where((p) => p.isNotEmpty)
        .join(' ');
    final sousTitre = nomComplet.isNotEmpty
        ? nomComplet
        : (user != null ? _s(user['name']) : (account?.displayName ?? ''));

    return PopScope(
      canPop: _vue == _Vue.liste,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _ouvrirVue(_Vue.liste);
      },
      child: switch (_vue) {
        _Vue.liste => _liste(connecte, async, user, sousTitre),
        _Vue.coordonnees => _coordonnees(sousTitre),
        _Vue.logement => _logement(sousTitre),
      },
    );
  }

  Widget _liste(bool connecte, AsyncValue<Map<String, dynamic>> async,
      Map<String, dynamic>? user, String sousTitre) {
    final coordonnees = [
      masquerTelephone(_telephone.text),
      masquerEmail(_email.text),
    ].where((p) => p.isNotEmpty).join(' · ');
    final logement = [
      _adresse.text.trim(),
      [_codePostal.text.trim(), _ville.text.trim()]
          .where((p) => p.isNotEmpty)
          .join(' '),
    ].where((p) => p.isNotEmpty).join(', ');
    final age = _plusDeDeuxAns == null
        ? ''
        : (_plusDeDeuxAns! ? 'plus de 2 ans' : 'moins de 2 ans');
    final ligneLogement =
        [logement, age].where((p) => p.isNotEmpty).join(' · ');

    final blocs = <Widget>[
      if (!connecte) ...[
        const ClInfo('Connectez-vous à votre espace Koji pour voir et modifier '
            'vos coordonnées.'),
        ClBouton('Se connecter',
            onPressed: () => context.push('/client/marketplace/login')),
      ] else if (user == null && async.isLoading)
        const Padding(
          padding: EdgeInsets.symmetric(vertical: 14),
          child: Center(
            child: SizedBox(
              width: 22,
              height: 22,
              child: CircularProgressIndicator(
                  strokeWidth: 2, color: ClCharte.marine),
            ),
          ),
        )
      else if (user == null) ...[
        Text('Impossible de charger votre profil.',
            style: ClCharte.texte(14, couleur: ClCharte.gris)),
        ClBouton('Réessayer',
            secondaire: true,
            onPressed: () => ref.invalidate(clientPortalProfileProvider)),
        const ClPrevenirSupport(page: 'app/client/profil'),
      ] else ...[
        ClRangee(
          titre: 'Coordonnées',
          detail: coordonnees.isEmpty ? 'à compléter' : coordonnees,
          onTap: () => _ouvrirVue(_Vue.coordonnees),
        ),
        ClRangee(
          titre: 'Mon logement',
          detail: ligneLogement.isEmpty
              ? 'adresse et ancienneté à préciser'
              : ligneLogement,
          onTap: () => _ouvrirVue(_Vue.logement),
        ),
      ],
      // Langue et notifications se règlent dans Paramètres (même écran que
      // la maquette CLI-06).
      ClRangee(
        titre: 'Langue',
        detail: 'français',
        onTap: () => context.push('/client/parametres'),
      ),
      ClRangee(
        titre: 'Notifications',
        detail: 'téléphone et e-mail · régler',
        onTap: () => context.push('/client/parametres'),
      ),
      ClRangee(
        titre: 'Paramètres',
        detail: 'mes données, supprimer mon compte, pages légales',
        onTap: () => context.push('/client/parametres'),
      ),
      ClRangee(
        titre: 'Aide',
        detail: 'questions fréquentes, contacter Koji',
        onTap: () => context.push('/client/aide'),
      ),
      ClBouton('Se déconnecter',
          secondaire: true,
          onPressed: () => openClientNav(context, ref, 'deconnexion')),
    ];

    return ClEcran(
      titre: 'Profil',
      sousTitre: sousTitre,
      onRetour: () => context.go('/client-home'),
      corps: ClCorps(
        onRefresh: connecte
            ? () async => ref.invalidate(clientPortalProfileProvider)
            : null,
        children: blocs,
      ),
    );
  }

  Widget _coordonnees(String sousTitre) {
    return ClEcran(
      titre: 'Coordonnées',
      sousTitre: sousTitre,
      onRetour: () => _ouvrirVue(_Vue.liste),
      corps: ClCorps(children: [
        ClChamp(
            label: 'Prénom',
            controller: _prenom,
            textInputAction: TextInputAction.next),
        ClChamp(
            label: 'Nom',
            controller: _nom,
            textInputAction: TextInputAction.next),
        ClChamp(
            label: 'Téléphone',
            controller: _telephone,
            keyboardType: TextInputType.phone),
        ClChamp(label: 'E-mail', controller: _email, lectureSeule: true),
        const ClSection('Mot de passe'),
        if (ref.read(modeMotDePasseProvider)() == ModeMotDePasse.fournisseur)
          const ClInfo('Vous vous connectez avec Google ou Apple : aucun mot '
              'de passe Koji à changer.')
        else ...[
          ClChamp(
              label: 'Mot de passe actuel', controller: _motDePasse, masque: true),
          ClChamp(
              label: 'Nouveau mot de passe',
              controller: _nouveauMotDePasse,
              masque: true,
              onChanged: (_) => setState(() {})),
          // Les trois règles du site, cochées en direct (audit n° 15).
          if (_nouveauMotDePasse.text.isNotEmpty)
            ClReglesMotDePasse(
                motDePasse: _nouveauMotDePasse.text, email: _email.text),
          Text(
              "Le même pour l'app et le site getkoji.io. Laissez-les vides "
              'pour le garder.',
              style: ClCharte.texte(12, couleur: ClCharte.gris)),
        ],
        if (_erreur != null)
          Text(_erreur!, style: ClCharte.texte(13, graisse: FontWeight.w600)),
        ClBouton('Enregistrer',
            charge: _enregistrement, onPressed: _enregistrer),
        Text(
            "Votre téléphone n'est transmis qu'à l'entreprise avec laquelle un "
            'rendez-vous est confirmé.',
            style: ClCharte.texte(12, couleur: ClCharte.gris)),
      ]),
    );
  }

  Widget _logement(String sousTitre) {
    return ClEcran(
      titre: 'Mon logement',
      sousTitre: sousTitre,
      onRetour: () => _ouvrirVue(_Vue.liste),
      corps: ClCorps(children: [
        ClChamp(
            label: 'Adresse',
            controller: _adresse,
            textInputAction: TextInputAction.next),
        ClChamp(
            label: 'Code postal',
            controller: _codePostal,
            keyboardType: TextInputType.number,
            textInputAction: TextInputAction.next),
        ClChamp(label: 'Ville', controller: _ville),
        Text('Le logement a-t-il plus de 2 ans ?',
            style: ClCharte.texte(14, graisse: FontWeight.w700)),
        for (final (valeur, libelle) in const [
          (true, 'Oui'),
          (false, 'Non, il est neuf'),
          (null, 'Je ne sais pas'),
        ])
          ClCase(
            cochee: _plusDeDeuxAns == valeur,
            label: libelle,
            onChanged: (_) => setState(() {
              _plusDeDeuxAns = valeur;
              _logementModifie = true;
            }),
          ),
        const ClInfo('Dans un logement achevé depuis plus de 2 ans, la plupart '
            'des travaux de rénovation sont à 10 % de TVA au lieu de 20 %. '
            "L'entreprise confirme le taux sur son devis."),
        if (_erreur != null)
          Text(_erreur!, style: ClCharte.texte(13, graisse: FontWeight.w600)),
        ClBouton('Enregistrer',
            charge: _enregistrement, onPressed: _enregistrer),
      ]),
    );
  }
}
