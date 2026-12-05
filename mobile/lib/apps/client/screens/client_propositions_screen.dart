import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/app/koji_web_api_config.dart';
import 'package:koji/apps/client/client_chantier_widgets.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/features/marketplace/providers/marketplace_providers.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';
import 'package:koji/apps/client/client_prevenir_support.dart';

String _s(dynamic v) => v is String ? v.trim() : '';

/// « Propositions reçues » (maquette CLI-01) pour une demande : une carte par
/// entreprise, dans l'ordre donné par le site (/api/client/projets/{id}), et
/// en bas l'action de la carte choisie. Aucun prix n'est calculé ici : ils
/// s'affichent tels que le site les écrit. « Choisir cette entreprise » et
/// « Retirer ma demande » passent par le site (PATCH
/// /api/client/projets/{id}), qui prévient les entreprises et rend leurs
/// jetons.
class ClientPropositionsScreen extends ConsumerStatefulWidget {
  const ClientPropositionsScreen({super.key, required this.offerId});

  final String offerId;

  @override
  ConsumerState<ClientPropositionsScreen> createState() =>
      _ClientPropositionsScreenState();
}

class _ClientPropositionsScreenState
    extends ConsumerState<ClientPropositionsScreen> {
  /// La première proposition est sélectionnée à l'ouverture.
  int _choisie = 0;
  bool _envoi = false;
  String? _erreur;

  void _retour() {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/client-home');
    }
  }

  /// Action de la proposition choisie. Un lien `/client/chantier/{id}`
  /// (« Voir et signer », « Voir le chantier ») ouvre la page du devis dans
  /// l'app (CLI-02) ; `/client/radar/{id}?entreprise=…` (« Prendre
  /// rendez-vous », « Voir la proposition ») le fil de cette entreprise dans
  /// Messages ; un autre lien de signature, le navigateur ; sinon le détail
  /// de la demande.
  Future<void> _ouvrir(Map<String, dynamic> proposition) async {
    final action = proposition['action'];
    final type = action is Map ? action['type'] : null;
    final lien = action is Map ? _s(action['lien']) : '';
    final route = routeAppDuLienSite(lien);
    if (route != null) {
      context.push(route);
      return;
    }
    if (type == 'signer' && lien.isNotEmpty) {
      final uri = Uri.tryParse(
          lien.startsWith('/') ? '${KojiWebApiConfig.baseUrl}$lien' : lien);
      if (uri != null && (uri.scheme == 'https' || uri.scheme == 'http')) {
        try {
          final ouvert =
              await launchUrl(uri, mode: LaunchMode.externalApplication);
          if (ouvert) return;
        } catch (_) {
          // Pas de navigateur : on retombe sur le détail de la demande.
        }
      }
    }
    if (!mounted) return;
    context.push('/client/marketplace/${Uri.encodeComponent(widget.offerId)}');
  }

  /// KojiPage de l'entreprise (page publique du site), dans le navigateur.
  Future<void> _ouvrirSite(String chemin) async {
    final uri = Uri.tryParse(
        chemin.startsWith('/') ? '${KojiWebApiConfig.baseUrl}$chemin' : chemin);
    if (uri == null || (uri.scheme != 'https' && uri.scheme != 'http')) return;
    try {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {
      // Pas de navigateur : rien à faire de plus.
    }
  }

  Future<bool> _confirmer(String titre, String texte, String bouton) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: const RoundedRectangleBorder(),
        backgroundColor: ClCharte.riz,
        title: Text(titre, style: ClCharte.titre(19)),
        content: Text(texte, style: ClCharte.texte(14, hauteur: 1.45)),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text('Annuler', style: ClCharte.texte(14)),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(bouton,
                style: ClCharte.texte(14, graisse: FontWeight.w700)),
          ),
        ],
      ),
    );
    return ok == true;
  }

  /// Choisir ou retirer : le site répond avec la comparaison à jour, relue.
  Future<void> _agir(
      Future<Map<String, dynamic>> Function(MarketplaceRepository) appel) async {
    if (_envoi) return;
    setState(() {
      _envoi = true;
      _erreur = null;
    });
    try {
      await appel(ref.read(marketplaceRepositoryProvider));
      ref.invalidate(clientPropositionsProvider(widget.offerId));
      ref.invalidate(clientProjetsProvider);
    } catch (err) {
      if (mounted) {
        setState(() => _erreur = err is KojiWebApiException
            ? err.message
            : "L'action n'a pas abouti. Vérifiez la connexion.");
      }
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  Future<void> _choisirEntreprise(Map<String, dynamic> proposition) async {
    final nom = _s(proposition['nom']);
    final id = _s(proposition['entrepriseId']).isNotEmpty
        ? _s(proposition['entrepriseId'])
        : _s(proposition['entrepriseUserId']);
    if (id.isEmpty) return;
    if (!await _confirmer(
      'Choisir ${nom.isEmpty ? 'cette entreprise' : nom} ?',
      'Les autres entreprises seront prévenues que vous avez fait votre '
          'choix. Vous continuez avec celle-ci dans Koji.',
      'Choisir',
    )) {
      return;
    }
    await _agir((repo) => repo.choisirEntreprise(widget.offerId, id));
  }

  Future<void> _retirerDemande() async {
    if (_envoi) return;
    if (!await _confirmer(
      'Retirer ma demande ?',
      'Elle quitte le Radar des Chantiers : plus aucune entreprise ne pourra '
          "s'y positionner, et celles qui l'ont fait seront prévenues.",
      'Retirer',
    )) {
      return;
    }
    await _agir((repo) => repo.retirerDemande(widget.offerId));
  }

  @override
  Widget build(BuildContext context) {
    final api = ref.watch(kojiWebApiClientProvider);
    if (!api.isLoggedIn) {
      // Ouvert sans session du site (lien direct) : la connexion d'abord.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (context.mounted) context.go('/client/marketplace/login');
      });
      return const Scaffold(
        backgroundColor: ClCharte.riz,
        body: Center(
          child: CircularProgressIndicator(
              strokeWidth: 2, color: ClCharte.marine),
        ),
      );
    }

    final provider = clientPropositionsProvider(widget.offerId);
    final async = ref.watch(provider);
    final donnees = async.valueOrNull;
    final projet = donnees?['projet'];
    final propositions = ((donnees?['propositions'] as List?) ?? const [])
        .whereType<Map<String, dynamic>>()
        .toList();
    final choisie = propositions.isEmpty
        ? null
        : propositions[_choisie < propositions.length ? _choisie : 0];
    final titre = _s(donnees?['titre']);
    final note = _s(donnees?['note']);
    final etat = projet is Map ? _s(projet['etat']) : '';
    final peutChoisir = donnees?['peutChoisir'] == true;
    final peutRetirer = donnees?['peutRetirer'] == true;
    final kojiPage =
        choisie?['kojiPage'] is Map ? choisie!['kojiPage'] as Map : const {};
    final infoEtat = switch (etat) {
      'retiree' => 'Vous avez retiré cette demande.',
      'choisie' => 'Vous avez choisi une entreprise pour cette demande.',
      _ => '',
    };
    final retirer = peutRetirer
        ? Align(
            alignment: Alignment.centerLeft,
            child: ClLien('Retirer ma demande',
                taille: 12, onTap: _retirerDemande),
          )
        : null;
    final erreur = _erreur == null
        ? null
        : Text(_erreur!, style: ClCharte.texte(13, couleur: ClCharte.gris));
    // La demande elle-même, toujours accessible (comme sur le site) : une
    // demande en attente, sans proposition, ou expirée s'ouvre aussi.
    final voirDemande = Align(
      alignment: Alignment.centerLeft,
      child: ClLien(
        propositions.isEmpty
            ? 'Voir ma demande'
            : 'Voir ma demande et mes échanges avec les entreprises',
        taille: 12,
        onTap: () => context
            .push('/client/marketplace/${Uri.encodeComponent(widget.offerId)}'),
      ),
    );

    final Widget corps;
    if (donnees == null && async.hasError) {
      corps = ClCorps(children: [
        Text('Impossible de charger les propositions.',
            style: ClCharte.texte(14, couleur: ClCharte.gris)),
        ClBouton('Réessayer',
            secondaire: true, onPressed: () => ref.invalidate(provider)),
        ClPrevenirSupport(page: 'app/client/projet/${widget.offerId}'),
      ]);
    } else if (donnees == null) {
      corps = const Center(
        child: SizedBox(
          width: 22,
          height: 22,
          child: CircularProgressIndicator(
              strokeWidth: 2, color: ClCharte.marine),
        ),
      );
    } else if (propositions.isEmpty) {
      corps = ClCorps(
        onRefresh: () async => ref.invalidate(provider),
        children: [
          if (infoEtat.isNotEmpty) ClInfo(infoEtat),
          ClInfo(_s(donnees['vide'])),
          voirDemande,
          if (erreur != null) erreur,
          if (retirer != null) retirer,
        ],
      );
    } else {
      corps = ClCorps(
        onRefresh: () async => ref.invalidate(provider),
        children: [
          if (infoEtat.isNotEmpty) ClInfo(infoEtat),
          for (final (i, p) in propositions.indexed)
            ClCarteOffre(
              nom: _s(p['nom']),
              prix: _s(p['prix']),
              etiquette: p['choisie'] == true ? 'Choisie' : '',
              lignes: [
                if (_s(p['prixNote']).isNotEmpty) _s(p['prixNote']),
                for (final l in (p['resume'] as List?) ?? const [])
                  if (_s(l).isNotEmpty) _s(l),
                if (_s(p['delaiReponse']).isNotEmpty) _s(p['delaiReponse']),
              ],
              choisie: identical(p, choisie),
              onTap: () => setState(() => _choisie = i),
            ),
          // KojiPage de l'entreprise sélectionnée : sa page et sa carte.
          if (_s(kojiPage['page']).isNotEmpty ||
              _s(kojiPage['carte']).isNotEmpty)
            Wrap(
              spacing: 16,
              children: [
                if (_s(kojiPage['page']).isNotEmpty)
                  ClLien('Voir sa page Koji',
                      taille: 12,
                      onTap: () => _ouvrirSite(_s(kojiPage['page']))),
                if (_s(kojiPage['carte']).isNotEmpty)
                  ClLien('Sa carte de visite',
                      taille: 12,
                      onTap: () => _ouvrirSite(_s(kojiPage['carte']))),
              ],
            ),
          if (erreur != null) erreur,
          if (note.isNotEmpty)
            Text(note, style: ClCharte.texte(12, couleur: ClCharte.gris)),
          voirDemande,
          if (retirer != null) retirer,
        ],
      );
    }

    return Scaffold(
      backgroundColor: ClCharte.riz,
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ClBarre(
            titre: titre.isEmpty ? 'Propositions reçues' : titre,
            sousTitre: projet is Map ? _s(projet['titre']) : '',
            onRetour: _retour,
          ),
          Expanded(
            child: MediaQuery.removePadding(
              context: context,
              removeTop: true,
              // Tablette : largeur de lecture (audit outils n° 69).
              child: ClLargeur(child: corps),
            ),
          ),
          if (choisie != null)
            SafeArea(
              top: false,
              minimum: const EdgeInsets.fromLTRB(16, 10, 16, 20),
              child: ClLargeur(
                  child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (peutChoisir && choisie['choisie'] != true) ...[
                    ClBouton('Choisir cette entreprise',
                        secondaire: true,
                        onPressed:
                            _envoi ? null : () => _choisirEntreprise(choisie)),
                    const SizedBox(height: 8),
                  ],
                  ClBouton(_libelle(choisie),
                      onPressed: () => _ouvrir(choisie)),
                ],
              )),
            ),
        ],
      ),
    );
  }

  /// Texte du bouton : celui du site, sinon le libellé de l'action.
  String _libelle(Map<String, dynamic> proposition) {
    final voir = _s(proposition['voir']);
    if (voir.isNotEmpty) return voir;
    final action = proposition['action'];
    final libelle = action is Map ? _s(action['libelle']) : '';
    return libelle.isEmpty ? 'Voir la proposition' : libelle;
  }
}
