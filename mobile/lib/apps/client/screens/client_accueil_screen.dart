import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:koji/app/account_provider.dart';
import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_nav.dart';
import 'package:koji/apps/client/lien_compte_site.dart';
import 'package:koji/apps/client/screens/client_notifications_screen.dart'
    show notificationPourClient;
import 'package:koji/apps/client/screens/client_urgence_screen.dart'
    show urgencesClientRepositoryProvider;
import 'package:koji/apps/client/client_widgets.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/features/client/providers/client_providers.dart';
import 'package:koji/features/marketplace/providers/marketplace_providers.dart';
import 'package:koji/apps/client/client_prevenir_support.dart';

String _s(dynamic v) => v is String ? v.trim() : '';

/// Rouvre l'espace du site pour le compte de l'app (« Réessayer » de
/// l'accueil). Vrai si la session du site est ouverte ensuite. Remplacé
/// dans les tests.
final clientRelierSiteProvider = Provider<Future<bool> Function()>((ref) {
  return () async {
    final web = ref.read(kojiWebApiClientProvider);
    try {
      await relierCompteSite(web, apresConnexion: false);
    } catch (_) {
      // Supabase absent ou réseau coupé : l'écran le redit.
    }
    return web.isLoggedIn;
  };
});

/// L'urgence en cours du particulier (`{id, titre}`), ou nulle (audit n° 5,
/// comme UrgenceEntree du site). Une erreur ne bloque pas l'accueil.
final clientUrgenceEnCoursProvider =
    FutureProvider.autoDispose<Map<String, dynamic>?>((ref) async {
  final repo = ref.watch(urgencesClientRepositoryProvider);
  if (!repo.connecte) return null;
  try {
    final d = await repo.accueil();
    final liste = (d['urgences'] as List?) ?? const [];
    for (final u in liste.whereType<Map<String, dynamic>>()) {
      if (u['enCours'] == true) return u;
    }
  } catch (_) {
    // Lecture impossible : « Une urgence ? » reste proposé.
  }
  return null;
});

/// Change quand l'espace du site vient d'être rouvert : l'accueil relit
/// alors `isLoggedIn` (le client du site n'est pas observable).
final _lienSiteRelance = StateProvider<int>((ref) => 0);

/// « Vos projets » (maquette CLI-01), l'accueil du téléphone : les chantiers
/// suivis dans l'app, puis les demandes et les brouillons lus sur le site
/// (/api/client/projets). Une seule action : « Nouveau projet ».
class ClientAccueilScreen extends ConsumerWidget {
  const ClientAccueilScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Le site n'est interrogé qu'avec une session ouverte ; sans elle, seuls
    // les chantiers de l'app s'affichent.
    ref.watch(_lienSiteRelance);
    final connecte = ref.watch(kojiWebApiClientProvider).isLoggedIn;
    final account = ref.watch(currentAccountProvider).valueOrNull;
    final tasksAsync = ref.watch(clientTasksProvider);
    final AsyncValue<Map<String, dynamic>> projetsAsync = connecte
        ? ref.watch(clientProjetsProvider)
        : const AsyncData(<String, dynamic>{});
    final nonLues = !connecte
        ? 0
        : ref
                .watch(clientNotificationsProvider)
                .valueOrNull
                ?.where((n) => n['read'] != true && notificationPourClient(n))
                .length ??
            0;

    final donnees = projetsAsync.valueOrNull ?? const <String, dynamic>{};
    final urgence =
        connecte ? ref.watch(clientUrgenceEnCoursProvider).valueOrNull : null;
    // Un chantier signé sur le site est aussi suivi dans l'app (même
    // identifiant de chantier) : on garde la carte du site, plus complète.
    final duSite = ((donnees['projets'] as List?) ?? const [])
        .whereType<Map<String, dynamic>>()
        .map((p) => _s(p['projectId']))
        .where((id) => id.isNotEmpty)
        .toSet();
    final chantiers = ClientChantier.group(tasksAsync.valueOrNull ?? const [])
        .where((c) => c.id == null || !duSite.contains(c.id))
        .toList();
    // Deux sources distinctes : les chantiers suivis dans l'app (tables
    // chantiers de Koji Pro, écran /client/chantier/:key) et ce que le site
    // connaît du compte (devis à signer et chantiers signés, demandes,
    // brouillons). Les devis du site s'ouvrent sur /client/devis/:quoteId.
    final projets = ((donnees['projets'] as List?) ?? const [])
        .whereType<Map<String, dynamic>>()
        .where((p) => const {'chantier', 'offre', 'brouillon'}
            .contains(p['type']))
        .toList();

    final attendus = ((donnees['attendus'] as List?) ?? const [])
        .map(_s)
        .where((l) => l.isNotEmpty)
        .toList();
    final grandEcran = MediaQuery.sizeOf(context).width > 760;

    final bonjour = _s(donnees['bonjour']);
    final nom = bonjour.isNotEmpty ? bonjour : _s(account?.firstName);

    final chargement = (tasksAsync.isLoading && !tasksAsync.hasValue) ||
        (projetsAsync.isLoading && !projetsAsync.hasValue);
    final erreur = tasksAsync.hasError || projetsAsync.hasError;
    final vide = chantiers.isEmpty && projets.isEmpty;

    void recharger() {
      ref.invalidate(clientTasksProvider);
      if (!connecte) return;
      ref.invalidate(clientProjetsProvider);
      ref.invalidate(clientNotificationsProvider);
      ref.invalidate(clientUrgenceEnCoursProvider);
    }

    final blocs = <Widget>[
      const ClTitre('Vos projets'),
      for (final c in chantiers) _carteChantier(context, c),
      for (final p in projets) _carteProjet(context, p),
      if (chargement)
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
      // Audit n° 6 : l'espace du site n'a pas pu être ouvert. Avant, la liste
      // disait « Vous n'avez pas encore de projet », ce qui était faux.
      else if (!connecte)
        const _SiteNonRelie()
      else if (erreur) ...[
        Text('Impossible de charger vos projets.',
            style: ClCharte.texte(14, couleur: ClCharte.gris)),
        ClBouton('Réessayer', secondaire: true, onPressed: recharger),
        const ClPrevenirSupport(page: 'app/client/projets'),
      ] else if (vide)
        // Liste vide expliquée (maquette PRO-19, comme le site).
        Text(
            "Vous n'avez pas encore de projet. Décrivez vos travaux : votre "
            'demande et les propositions des entreprises arriveront ici.',
            style: ClCharte.texte(14, couleur: ClCharte.gris, hauteur: 1.45)),
      // « Ce qui vous attend » (à payer, à signer, visite confirmée) : sur
      // grand écran seulement, comme la maquette (audit outils n° 3).
      if (grandEcran && attendus.isNotEmpty) _CeQuiVousAttend(attendus),
      ClBouton('Nouveau projet',
          onPressed: () => ouvrirNouveauProjet(context, ref)),
      const ClInfo(
          "Décrivez vos travaux avec l'assistant Koji : il pose les bonnes "
          'questions et prépare votre demande pour les entreprises.'),
      // Urgences (maquette PRO-17, Koji Client › Urgence) : l'urgence en
      // cours à suivre, sinon « Une urgence ? ».
      if (urgence != null && _s(urgence['id']).isNotEmpty)
        ClRangee(
          titre: 'Urgence en cours',
          detail: _s(urgence['titre']),
          fin: const ClEtiquette('Suivre'),
          onTap: () => context.push(
              '/client/urgence/${Uri.encodeComponent(_s(urgence['id']))}'),
        )
      else
        ClRangee(
          titre: 'Une urgence ?',
          detail: 'Fuite, panne, serrure, vitre : un artisan chez vous '
              'rapidement',
          onTap: () => context.push('/client/urgence'),
        ),
    ];

    Future<void> actualiser() async => recharger();

    return Scaffold(
      backgroundColor: ClCharte.riz,
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ClBandeau(
            nom: nom,
            nonLues: nonLues,
            onNotifications: () => context.push('/client/notifications'),
          ),
          // Tablette : largeur de lecture, comme les écrans en ClEcran
          // (audit outils n° 69).
          Expanded(
            child: ClLargeur(
              child: ClCorps(onRefresh: actualiser, children: blocs),
            ),
          ),
        ],
      ),
    );
  }

  /// Chantier suivi dans l'app : avancement des tâches et état.
  Widget _carteChantier(BuildContext context, ClientChantier c) {
    final (etat, _) = c.status;
    return ClCarteProjet(
      titre: c.reference,
      detail: '${c.done} / ${c.total} tâches · $etat',
      etiquette: etat,
      onTap: () => context.push(
        '/client/chantier/${Uri.encodeComponent(c.id ?? c.reference)}',
        extra: c,
      ),
    );
  }

  /// Devis, demande ou brouillon du site : titre, détail et étiquette tels
  /// quels.
  Widget _carteProjet(BuildContext context, Map<String, dynamic> p) {
    final id = _s(p['id']);
    final route = switch (p['type']) {
      // Le brouillon se reprend dans l'assistant, avec son identifiant.
      'brouillon' =>
        '/client/marketplace/new?draftId=${Uri.encodeQueryComponent(id)}',
      // Devis à signer ou chantier du site : la page CLI-02.
      'chantier' => '/client/devis/${Uri.encodeComponent(id)}',
      _ => '/client/projet/${Uri.encodeComponent(id)}',
    };
    return ClCarteProjet(
      titre: _s(p['titre']),
      detail: _s(p['detail']),
      etiquette: _s(p['etiquette']),
      etiquettePleine: p['etiquettePleine'] != false,
      attenue: p['attenue'] == true,
      onTap: id.isEmpty ? null : () => context.push(route),
    );
  }
}

/// Encadré « Ce qui vous attend » (aside `.kc-a` du site) : les lignes
/// servies par /api/client/projets, telles quelles.
class _CeQuiVousAttend extends StatelessWidget {
  const _CeQuiVousAttend(this.lignes);

  final List<String> lignes;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: ClCharte.blanc,
        border: Border.all(color: ClCharte.ligne),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Ce qui vous attend',
              style: ClCharte.texte(14, graisse: FontWeight.w700)),
          for (final l in lignes)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(l,
                  style: ClCharte.texte(13,
                      couleur: ClCharte.gris, hauteur: 1.4)),
            ),
        ],
      ),
    );
  }
}

/// Session du site absente alors que l'app est connectée : on le dit, avec
/// « Réessayer » (relier le compte) et « Retrouver mon projet » (code).
class _SiteNonRelie extends ConsumerStatefulWidget {
  const _SiteNonRelie();

  @override
  ConsumerState<_SiteNonRelie> createState() => _SiteNonRelieState();
}

class _SiteNonRelieState extends ConsumerState<_SiteNonRelie> {
  bool _envoi = false;
  bool _echec = false;

  Future<void> _reessayer() async {
    if (_envoi) return;
    setState(() {
      _envoi = true;
      _echec = false;
    });
    final ouvert = await ref.read(clientRelierSiteProvider)();
    if (!mounted) return;
    setState(() {
      _envoi = false;
      _echec = !ouvert;
    });
    if (ouvert) {
      ref.invalidate(clientProjetsProvider);
      ref.invalidate(clientNotificationsProvider);
      ref.read(_lienSiteRelance.notifier).state++;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text("Vos projets n'ont pas pu être chargés.",
            style: ClCharte.texte(14, graisse: FontWeight.w700)),
        const SizedBox(height: 4),
        Text(
            _echec
                ? 'Toujours impossible de joindre Koji. Vérifiez la connexion, '
                    'ou retrouvez votre projet avec le code reçu par e-mail.'
                : "Votre compte n'a pas pu être relié à votre espace Koji. "
                    'Vos projets ne sont pas perdus.',
            style: ClCharte.texte(13, couleur: ClCharte.gris, hauteur: 1.45)),
        const SizedBox(height: 10),
        ClBouton('Réessayer',
            secondaire: true, charge: _envoi, onPressed: _reessayer),
        const SizedBox(height: 8),
        Align(
          alignment: Alignment.centerLeft,
          child: ClLien('Retrouver mon projet',
              taille: 13,
              onTap: () => context.push('/client/marketplace/login')),
        ),
      ],
    );
  }
}
