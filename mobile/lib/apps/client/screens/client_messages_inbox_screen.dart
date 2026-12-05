import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/app/koji_web_api_config.dart';
import 'package:koji/apps/client/client_chantier_widgets.dart'
    show clientOuvrirFichierProvider;
import 'package:koji/apps/client/client_dates.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/features/marketplace/agenda_ics.dart';
import 'package:koji/features/marketplace/marketplace_address.dart'
    show adresseExacteManquante;
import 'package:koji/features/marketplace/marketplace_traduction.dart';
import 'package:koji/features/marketplace/marketplace_visite_adresse.dart';
import 'package:koji/features/marketplace/piece_jointe.dart';
import 'package:koji/features/marketplace/providers/marketplace_providers.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';
import 'package:koji/features/moderation/moderation.dart';
import 'package:koji/apps/client/client_prevenir_support.dart';

String _s(dynamic v) => v is String ? v.trim() : '';

/// Clé de blocage et de signalement d'un fil, même forme que le site
/// (« radar:<demande>:<entreprise> », lib/moderation.js).
String cleModeration(Map<String, dynamic> fil) =>
    'radar:${fil['offerId']}:${fil['entrepriseUserId']}';

/// Sorte de fil (/api/client/messages) : « radar » (une demande et une
/// entreprise), « devis » (messages d'un devis signé ou envoyé) ou
/// « kojipage » (demande envoyée depuis la KojiPage d'une entreprise).
/// Sans `type` (ancienne réponse) : un fil du Radar.
String typeFil(Map<String, dynamic> fil) {
  final type = _s(fil['type']);
  return type.isEmpty ? 'radar' : type;
}

/// Clé d'un fil, celle du site : « <demande>:<entreprise> » pour le Radar,
/// « devis:<quoteId> », « kojipage:<leadId> ». C'est aussi le `fil` de
/// /client/messages?fil=… et de l'envoi.
String cleFil(Map<String, dynamic> fil) {
  final cle = _s(fil['cle']);
  return cle.isNotEmpty ? cle : '${fil['offerId']}:${fil['entrepriseUserId']}';
}

String _cle(Map<String, dynamic> fil) => cleFil(fil);

String _nom(Map<String, dynamic> fil) {
  final snapshot = fil['entrepriseSnapshot'];
  final nom = snapshot is Map ? _s(snapshot['raisonSociale']) : '';
  return nom.isEmpty ? 'Entreprise' : nom;
}

List<Map<String, dynamic>> _messages(Map<String, dynamic> fil) =>
    ((fil['messages'] as List?) ?? const [])
        .whereType<Map<String, dynamic>>()
        .toList();

String _demande(Map<String, dynamic> fil) {
  final offre = fil['offre'];
  if (offre is! Map) return '';
  final description = _s(offre['description']);
  return description.isNotEmpty ? description : _s(offre['titre']);
}

/// Pièces jointes d'un message de devis (`pieces` : { nom, url }).
List<Map<dynamic, dynamic>> _pieces(Map<String, dynamic> m) =>
    ((m['pieces'] as List?) ?? const [])
        .whereType<Map>()
        .where((p) => _s(p['nom']).isNotEmpty)
        .toList();

/// « Vu » (audit du 1er déc., ligne 30) : l'identifiant du dernier message
/// envoyé par le client si l'entreprise a ouvert le fil après lui.
String dernierVuClient(Map<String, dynamic> fil) {
  final vuLe = DateTime.tryParse(_s(fil['vuParEntrepriseLe']));
  if (vuLe == null) return '';
  final envoyes = _messages(fil).where((m) => m['senderType'] == 'particulier').toList();
  if (envoyes.isEmpty) return '';
  final dernier = envoyes.reduce((a, b) => _s(a['createdAt']).compareTo(_s(b['createdAt'])) >= 0 ? a : b);
  final le = DateTime.tryParse(_s(dernier['createdAt']));
  return le != null && !le.isAfter(vuLe) ? _s(dernier['id']) : '';
}

/// Le client a ouvert un fil du Radar : l'entreprise voit « vu » (POST
/// /api/client/messages { action: lu }). Remplacé dans les tests.
final clientFilLuProvider = Provider<Future<void> Function(String fil)>(
  (ref) => (fil) async {
    await ref.read(kojiWebApiClientProvider).postJson('/api/client/messages', {'action': 'lu', 'fil': fil});
  },
);

/// Photo ou PDF joint dans un fil du Radar (data URL, 4 Mo au plus, ligne 20).
/// Remplacé dans les tests.
final clientJoindrePieceProvider = Provider<Future<void> Function(Map<String, dynamic> fil, String nom, String dataUrl, String texte)>(
  (ref) => (fil, nom, dataUrl, texte) async {
    await ref.read(kojiWebApiClientProvider).postJson('/api/marketplace/offres/${fil['offerId']}/messages', {
      'entrepriseUserId': fil['entrepriseUserId'],
      'message': texte,
      'piece': {'nom': nom, 'dataUrl': dataUrl},
    });
  },
);

/// « Messages » (maquette CLI-03) : un fil par entreprise et par demande
/// (Radar des Chantiers, /api/client/messages), les fils des devis signés ou
/// envoyés (« devis:<id> ») et des demandes KojiPage (« kojipage:<id> »),
/// puis le fil ouvert avec ses
/// bulles et « Écrire un message… ». Un message traduit par l'entreprise
/// porte `traduction` : « traduit du portugais · voir l'original ». Le nom de
/// la personne n'apparaît que s'il est enregistré avec le message.
/// Rendez-vous et photos se règlent dans le fil ; le reste
/// (proposer une visite, carte de l'entreprise, paiements) sur la demande.
class ClientMessagesInboxScreen extends ConsumerStatefulWidget {
  const ClientMessagesInboxScreen({super.key, this.fil, this.maintenant});

  /// Fil à ouvrir d'emblée (« demande:entreprise », « devis:<id> »,
  /// « kojipage:<id> »), depuis une notification ou un lien du site.
  final String? fil;

  /// Horloge figée des tests.
  final DateTime? maintenant;

  @override
  ConsumerState<ClientMessagesInboxScreen> createState() =>
      _ClientMessagesInboxScreenState();
}

class _ClientMessagesInboxScreenState
    extends ConsumerState<ClientMessagesInboxScreen> {
  String? _ouvert;
  final _brouillon = TextEditingController();
  final _marques = <String>{};
  final _vus = <String>{};
  bool _envoi = false;
  String? _erreur;

  @override
  void initState() {
    super.initState();
    _ouvert = widget.fil;
    // Les blocages sont tenus par le serveur (lib/blocages.js) : ceux posés
    // sur un autre appareil arrivent ici, ceux gardés sur ce téléphone
    // partent une fois au serveur.
    WidgetsBinding.instance.addPostFrameCallback((_) => _synchroniser());
  }

  /// Après un blocage ou à l'ouverture : l'état du serveur, puis les fils
  /// relus (le serveur masque les messages d'une entreprise bloquée).
  Future<void> _synchroniser() async {
    if (!mounted) return;
    await ref.read(moderationProvider.notifier).synchroniser();
    if (mounted) ref.invalidate(clientMessagesInboxProvider);
  }

  @override
  void didUpdateWidget(covariant ClientMessagesInboxScreen old) {
    super.didUpdateWidget(old);
    if (widget.fil != null && widget.fil != old.fil) _ouvert = widget.fil;
  }

  @override
  void dispose() {
    _brouillon.dispose();
    super.dispose();
  }

  MarketplaceRepository get _repo => ref.read(marketplaceRepositoryProvider);

  void _ouvrir(Map<String, dynamic> fil) => setState(() {
        _ouvert = _cle(fil);
        _erreur = null;
      });

  void _fermer() => setState(() {
        _ouvert = null;
        _erreur = null;
      });

  /// Ouvrir un fil le lit : ses notifications passent en lues, comme sur le
  /// site (« radar.message » pour le Radar, « company.reply » du devis ou de
  /// la demande KojiPage sinon). Jamais bloquant.
  Future<void> _marquerLu(Map<String, dynamic> fil) async {
    if (!_marques.add(_cle(fil))) return;
    final type = typeFil(fil);
    bool duFil(Map<String, dynamic> n) => switch (type) {
          'devis' => n['type'] == 'company.reply' &&
              _s(fil['quoteId']).isNotEmpty &&
              n['quoteId'] == fil['quoteId'],
          'kojipage' => n['type'] == 'company.reply' &&
              _s(fil['leadId']).isNotEmpty &&
              n['leadId'] == fil['leadId'],
          _ => n['type'] == 'radar.message' &&
              n['offerId'] == fil['offerId'] &&
              n['entrepriseUserId'] == fil['entrepriseUserId'],
        };
    try {
      final notifications = await _repo.getNotifications();
      final aMarquer =
          notifications.where((n) => n['read'] != true && duFil(n));
      for (final n in aMarquer) {
        await _repo.markNotificationRead(n['id'] as String);
      }
      ref.invalidate(clientMessagesInboxProvider);
      ref.invalidate(clientNotificationsProvider);
    } catch (_) {
      // Comme sur le site : la lecture n'empêche rien.
    }
  }

  /// Fil du Radar ouvert : l'entreprise verra « vu » (une fois par
  /// ouverture de l'écran). Jamais bloquant.
  Future<void> _signalerLu(Map<String, dynamic> fil) async {
    try {
      await ref.read(clientFilLuProvider)(_cle(fil));
    } catch (_) {
      // « Vu » n'empêche rien.
    }
  }

  /// « Joindre une photo ou un PDF » (ligne 20) : photo de la galerie
  /// réduite, ou PDF de 3 Mo au plus. Fil Radar : la route de la demande ;
  /// fils devis et KojiPage : /api/client/messages.
  Future<void> _joindrePiece(Map<String, dynamic> fil) async {
    if (_envoi) return;
    final PieceChoisie? piece;
    try {
      piece = await ref.read(choisirPieceProvider)(context);
    } on PieceRefusee catch (e) {
      if (mounted) setState(() => _erreur = e.message);
      return;
    } catch (_) {
      if (mounted) setState(() => _erreur = "Le fichier n'a pas pu être lu.");
      return;
    }
    if (piece == null || !mounted) return;
    final texte = _brouillon.text.trim();
    await _poster(() async {
      if (typeFil(fil) == 'radar') {
        await ref.read(clientJoindrePieceProvider)(fil, piece!.nom, piece.dataUrl, texte);
      } else {
        await _repo.sendFilPiece(_cle(fil), piece!.toJson(), message: texte);
      }
      _brouillon.clear();
    });
  }

  /// « Ajouter à mon agenda » : la visite confirmée en fichier .ics.
  Future<void> _ajouterAgenda(Map<String, dynamic> fil, Map<String, String> visite) async {
    final offre = fil['offre'] is Map ? fil['offre'] as Map : const {};
    final contenu = visiteIcs(
      debut: visite['rdvDate']!,
      uid: '${fil['offerId']}-${fil['entrepriseUserId']}-${visite['id']}',
      titre: 'Visite · ${_nom(fil)}',
      lieu: _s(offre['address']),
      description: _demande(fil),
    );
    try {
      await ref.read(ajouterAgendaProvider)(contenu, nomFichierIcs(visite['rdvDate']!));
    } catch (_) {
      if (mounted) setState(() => _erreur = "L'agenda n'a pas pu s'ouvrir.");
    }
  }

  /// Envoi d'un message, d'une réponse à un rendez-vous ou de l'accès aux
  /// photos : même route, même gestion d'erreur.
  Future<void> _poster(Future<void> Function() envoi) async {
    if (_envoi) return;
    setState(() {
      _envoi = true;
      _erreur = null;
    });
    try {
      await envoi();
      ref.invalidate(clientMessagesInboxProvider);
    } catch (err) {
      if (mounted) {
        setState(() => _erreur = err is KojiWebApiException
            ? err.message
            : "Erreur lors de l'envoi.");
      }
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  /// Accepter une visite. Demande publiée avec la ville seule : l'adresse
  /// exacte est demandée d'abord (maquette PRO-13.5) ; l'envoi ne commence
  /// qu'une fois la fenêtre fermée.
  Future<void> _accepterVisite(
      Map<String, dynamic> fil, String propositionId) async {
    if (_envoi) return;
    setState(() => _erreur = null);
    final radar = typeFil(fil) == 'radar';
    try {
      await confirmerVisite(
        context,
        // Fil KojiPage : le site dit lui-même si l'adresse exacte manque.
        adresseManquante: radar
            ? adresseExacteManquante(
                fil['offre'] is Map ? fil['offre'] as Map : null)
            : fil['demanderAdresse'] == true,
        envoyer: (adresse) async {
          setState(() => _envoi = true);
          try {
            if (radar) {
              await _repo.respondRdv(
                _s(fil['offerId']),
                entrepriseUserId: _s(fil['entrepriseUserId']),
                respondsToId: propositionId,
                accepted: true,
                adresseExacte: adresse,
              );
            } else {
              await _repo.respondRdvFil(
                _cle(fil),
                respondsToId: propositionId,
                accepted: true,
                adresseExacte: adresse,
              );
            }
          } finally {
            if (mounted) setState(() => _envoi = false);
          }
        },
      );
      ref.invalidate(clientMessagesInboxProvider);
    } catch (err) {
      if (mounted) {
        setState(() => _erreur = err is KojiWebApiException
            ? err.message
            : "Erreur lors de l'envoi.");
      }
    }
  }

  void _envoyer(Map<String, dynamic> fil) {
    final texte = _brouillon.text.trim();
    if (texte.isEmpty) return;
    _poster(() async {
      if (typeFil(fil) == 'radar') {
        await _repo.sendMessage(
          fil['offerId'] as String,
          entrepriseUserId: fil['entrepriseUserId'] as String,
          message: texte,
        );
      } else {
        await _repo.sendFilMessage(_cle(fil), texte);
      }
      _brouillon.clear();
    });
  }

  /// Pièce jointe d'un message de devis : un fichier de l'espace client se
  /// télécharge avec la session ; une adresse du site ou un lien signé
  /// s'ouvre dans le navigateur.
  Future<void> _ouvrirPiece(String url, String nom) async {
    try {
      if (url.startsWith('/api/client/')) {
        await ref.read(clientOuvrirFichierProvider)(url, nom);
        return;
      }
      final uri = Uri.tryParse(
          url.startsWith('/') ? '${KojiWebApiConfig.baseUrl}$url' : url);
      if (uri == null || (uri.scheme != 'https' && uri.scheme != 'http')) {
        throw const FormatException();
      }
      if (!await launchUrl(uri, mode: LaunchMode.externalApplication)) {
        throw const FormatException();
      }
    } catch (_) {
      if (mounted) setState(() => _erreur = "Impossible d'ouvrir $nom.");
    }
  }

  @override
  Widget build(BuildContext context) {
    final api = ref.watch(kojiWebApiClientProvider);
    if (!api.isLoggedIn) {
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

    final async = ref.watch(clientMessagesInboxProvider);
    // La liste montre « Entreprise bloquée » dès qu'un fil est bloqué.
    ref.watch(moderationProvider.select((m) => m.blockedThreads));
    final fils = (async.valueOrNull ?? const [])
        .whereType<Map<String, dynamic>>()
        .toList();
    Map<String, dynamic>? ouvert;
    for (final f in fils) {
      if (_cle(f) == _ouvert) ouvert = f;
    }
    // « Écrire à l'entreprise » depuis un devis sans message encore : le fil
    // s'ouvre vide, le premier message le crée.
    final demande = _ouvert;
    if (ouvert == null &&
        demande != null &&
        demande.startsWith('devis:') &&
        demande.length > 6 &&
        async.hasValue &&
        !async.isLoading) {
      ouvert = {
        'type': 'devis',
        'cle': demande,
        'quoteId': demande.substring(6),
        'messages': const <Map<String, dynamic>>[],
      };
    }
    if (ouvert != null && ouvert['unread'] == true) {
      final fil = ouvert;
      WidgetsBinding.instance.addPostFrameCallback((_) => _marquerLu(fil));
    }
    if (ouvert != null && typeFil(ouvert) == 'radar' && _s(ouvert['offerId']).isNotEmpty && _vus.add(_cle(ouvert))) {
      final fil = ouvert;
      WidgetsBinding.instance.addPostFrameCallback((_) => _signalerLu(fil));
    }
    final maintenant = widget.maintenant ?? DateTime.now();

    return PopScope(
      canPop: ouvert == null,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _fermer();
      },
      child: ouvert == null
          ? _liste(async, fils, maintenant)
          : _fil(ouvert, maintenant),
    );
  }

  Widget _liste(AsyncValue<List<Map<String, dynamic>>> async,
      List<Map<String, dynamic>> fils, DateTime maintenant) {
    final nonLus = fils.where((f) => f['unread'] == true).length;
    Future<void> actualiser() async =>
        ref.invalidate(clientMessagesInboxProvider);

    final Widget corps;
    if (fils.isEmpty && async.isLoading) {
      corps = const Center(
        child: SizedBox(
          width: 22,
          height: 22,
          child: CircularProgressIndicator(
              strokeWidth: 2, color: ClCharte.marine),
        ),
      );
    } else if (fils.isEmpty && async.hasError) {
      corps = ClCorps(children: [
        Text('Impossible de charger vos messages.',
            style: ClCharte.texte(14, couleur: ClCharte.gris)),
        ClBouton('Réessayer', secondaire: true, onPressed: actualiser),
        const ClPrevenirSupport(page: 'app/client/messages'),
      ]);
    } else if (fils.isEmpty) {
      corps = ClCorps(onRefresh: actualiser, children: [
        Text("Aucun message pour l'instant.",
            style: ClCharte.texte(14, couleur: ClCharte.gris)),
        const ClInfo('Les entreprises qui vous écrivent au sujet de vos '
            'demandes apparaîtront ici, un fil par entreprise.'),
      ]);
    } else {
      corps = ClCorps(onRefresh: actualiser, children: [
        DecoratedBox(
          decoration: BoxDecoration(
            color: ClCharte.blanc,
            border: Border.all(color: ClCharte.ligne),
          ),
          child: Column(
            children: [
              for (final (i, f) in fils.indexed)
                _LigneFil(
                  nom: _nom(f),
                  apercu: _apercu(f),
                  date: _derniereDate(f, maintenant),
                  nonLu: f['unread'] == true,
                  separee: i > 0,
                  onTap: () => _ouvrir(f),
                ),
            ],
          ),
        ),
      ]);
    }

    return ClEcran(
      titre: 'Messages',
      sousTitre: switch (nonLus) {
        0 => '',
        1 => '1 fil non lu',
        _ => '$nonLus fils non lus',
      },
      corps: corps,
    );
  }

  String _apercu(Map<String, dynamic> fil) {
    if (typeFil(fil) == 'radar' &&
        ref.read(moderationProvider).blockedThreads.contains(cleModeration(fil))) {
      return 'Entreprise bloquée';
    }
    final messages = _messages(fil);
    if (messages.isEmpty) return _demande(fil);
    final dernier = messages.last;
    final texte = _s(dernier['message']);
    return dernier['senderType'] == 'particulier' ? 'Vous · $texte' : texte;
  }

  String _derniereDate(Map<String, dynamic> fil, DateTime maintenant) {
    final messages = _messages(fil);
    final d = messages.isEmpty ? null : lireDate(messages.last['createdAt']);
    return d == null ? '' : dateDeListe(d, maintenant);
  }

  /// Ce qui est signalé : le fil avec cette entreprise, et un extrait de ses
  /// derniers messages pour l'équipe Koji.
  ReportTarget _cible(Map<String, dynamic> fil) {
    final radar = typeFil(fil) == 'radar';
    final recus = _messages(fil)
        .where((m) => m['senderType'] == 'entreprise')
        .map((m) => _s(m['message']))
        .where((t) => t.isNotEmpty)
        .toList();
    final demande = _demande(fil);
    final court =
        demande.length > 40 ? '${demande.substring(0, 40)}…' : demande;
    return ReportTarget(
      kind: 'conversation',
      id: radar ? cleModeration(fil) : _cle(fil),
      label:
          'Conversation avec ${_nom(fil)}${court.isEmpty ? '' : ' · $court'}',
      excerpt: recus.reversed.take(5).toList().reversed.join(' / '),
    );
  }

  Future<void> _moderer(String action, Map<String, dynamic> fil) async {
    final moderation = ref.read(moderationProvider.notifier);
    final cle = cleModeration(fil);
    switch (action) {
      case 'signaler':
        await showReportDialog(context, ref, _cible(fil), depuisKoji: true);
      case 'bloquer':
        final bloquee = await confirmBlock(
          context,
          ref,
          target: _cible(fil),
          depuisKoji: true,
          title: 'Bloquer ${_nom(fil)} ?',
          explanation: 'Ses messages seront masqués et elle ne pourra plus '
              'vous écrire, pour toutes vos demandes. '
              "L'équipe Koji est prévenue. Vous pourrez la débloquer depuis "
              'cet écran.',
          apply: () => moderation.setThreadBlocked(cle, true),
        );
        if (bloquee) await _synchroniser();
      case 'debloquer':
        await moderation.setThreadBlocked(cle, false);
        await _synchroniser();
    }
  }

  /// Bloquer n'existe que dans le Radar (blocage tenu par le serveur) ;
  /// Signaler, dans tous les fils.
  Widget _menu(Map<String, dynamic> fil, bool bloque) {
    final radar = typeFil(fil) == 'radar';
    return PopupMenuButton<String>(
      tooltip: radar ? 'Signaler ou bloquer' : 'Signaler la conversation',
      icon: const Icon(Icons.more_vert, color: ClCharte.blanc),
      onSelected: (a) => _moderer(a, fil),
      itemBuilder: (_) => [
        const PopupMenuItem(
            value: 'signaler', child: Text('Signaler la conversation')),
        if (radar)
          bloque
              ? const PopupMenuItem(
                  value: 'debloquer', child: Text('Débloquer cette entreprise'))
              : const PopupMenuItem(
                  value: 'bloquer', child: Text('Bloquer cette entreprise')),
      ],
    );
  }

  Widget _fil(Map<String, dynamic> fil, DateTime maintenant) {
    final nom = _nom(fil);
    final type = typeFil(fil);
    final radar = type == 'radar';
    // Blocage, photos, « Voir la demande » : fils du Radar seulement.
    final bloque = radar &&
        ref.watch(moderationProvider
            .select((m) => m.blockedThreads.contains(cleModeration(fil))));
    // Bloquée : les messages de l'entreprise sont masqués, la réponse fermée.
    final messages = _messages(fil)
        .where((m) => !bloque || m['senderType'] != 'entreprise')
        .toList();
    final offerId = _s(fil['offerId']);
    final entrepriseUserId = _s(fil['entrepriseUserId']);
    final repondus = messages
        .map((m) => m['respondsToId'])
        .whereType<String>()
        .toSet();
    final photosDemandees =
        radar && messages.any((m) => m['kind'] == 'photo_request');
    final photosMontrees = messages.any((m) => m['kind'] == 'photo_grant');
    final quoteId = _s(fil['quoteId']);
    final vuId = radar ? dernierVuClient(fil) : '';
    final visites = radar && !bloque ? visitesConfirmees(messages, maintenant) : const <Map<String, String>>[];

    Widget bulle(Map<String, dynamic> m) {
      final date = lireDate(m['createdAt']);
      // Visite proposée par l'entreprise (Radar ou KojiPage), sans réponse.
      final aRepondre = type != 'devis' &&
          m['kind'] == 'rdv_proposal' &&
          m['senderType'] == 'entreprise' &&
          !repondus.contains(m['id']);
      void repondre(bool accepte) => accepte
          ? _accepterVisite(fil, m['id'] as String)
          : _poster(() => radar
              ? _repo.respondRdv(
                  offerId,
                  entrepriseUserId: entrepriseUserId,
                  respondsToId: m['id'] as String,
                  accepted: false,
                )
              : _repo.respondRdvFil(
                  _cle(fil),
                  respondsToId: m['id'] as String,
                  accepted: false,
                ));
      final envoyee = m['senderType'] == 'particulier';
      // Traduit par l'entreprise avant l'envoi (CLI-03) : « traduit du
      // portugais · voir l'original » ; un appui montre l'original.
      final traduction = traductionDuMessage(m);
      final encre = envoyee ? ClCharte.blanc : ClCharte.marine;
      final sous = <Widget>[
        // Pièces jointes d'un message de devis : le nom, ouvrable s'il a
        // une adresse.
        for (final p in _pieces(m))
          Semantics(
            link: _s(p['url']).isNotEmpty,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: _s(p['url']).isEmpty
                  ? null
                  : () => _ouvrirPiece(_s(p['url']), _s(p['nom'])),
              child: Row(
                children: [
                  Icon(Icons.attach_file, size: 15, color: encre),
                  const SizedBox(width: 4),
                  Expanded(
                    child: Text(_s(p['nom']),
                        style: ClCharte.texte(13, couleur: encre).copyWith(
                            decoration: _s(p['url']).isEmpty
                                ? null
                                : TextDecoration.underline,
                            decorationColor: encre)),
                  ),
                ],
              ),
            ),
          ),
        if (traduction != null)
          MentionTraduction(
              key: ValueKey('traduction-${_s(m['id'])}'),
              traduction: traduction,
              envoyee: envoyee),
        if (aRepondre)
          Row(
            children: [
              Expanded(
                child: ClBouton('Accepter',
                    compact: true,
                    onPressed: _envoi ? null : () => repondre(true)),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: ClBouton('Refuser',
                    secondaire: true,
                    compact: true,
                    onPressed: _envoi ? null : () => repondre(false)),
              ),
            ],
          ),
      ];
      return ClBulle(
        texte: _s(m['message']),
        envoyee: envoyee,
        // Nom de la personne seulement s'il est enregistré avec le message.
        auteur: _s(m['auteur']),
        note: date == null ? '' : '${horodatage(date, maintenant)}${_s(m['id']).isNotEmpty && _s(m['id']) == vuId ? ' · vu' : ''}',
        actions: switch (sous.length) {
          0 => null,
          1 => sous.first,
          _ => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                for (final (i, w) in sous.indexed) ...[
                  if (i > 0) const SizedBox(height: 6),
                  w,
                ],
              ],
            ),
        },
      );
    }

    // Du plus récent au plus ancien : la liste part du bas, comme un fil.
    // Liste inversée : le premier bloc est en bas, près de la saisie.
    final blocs = <Widget>[
      // Photo ou PDF joint (tous les fils), juste au-dessus de la saisie.
      if (!bloque)
        Align(
          alignment: Alignment.centerLeft,
          child: ClLien('Joindre une photo ou un PDF', taille: 12, onTap: () => _joindrePiece(fil)),
        ),
      // CLI-03 : comme sur le site, sous le fil.
      Text('Vos messages sont traduits pour les compagnons qui le souhaitent ; en cas de doute, le texte original fait foi.',
          style: ClCharte.texte(11.5, couleur: ClCharte.gris)),
      // Visite confirmée : « Ajouter à mon agenda » (.ics).
      for (final v in visites)
        Align(
          alignment: Alignment.centerLeft,
          child: ClLien('Visite confirmée · ${dateAVenir(DateTime.parse(v['rdvDate']!).toLocal(), maintenant)} · Ajouter à mon agenda',
              taille: 12, onTap: () => _ajouterAgenda(fil, v)),
        ),
      if (_erreur != null)
        Text(_erreur!, style: ClCharte.texte(13, couleur: ClCharte.gris)),
      if (bloque)
        ClInfo('Vous avez bloqué $nom : ses messages sont masqués et elle '
            'ne peut plus vous écrire. Débloquez-la avec le menu ⋮ pour '
            'échanger de nouveau.'),
      if (!bloque && photosDemandees && !photosMontrees)
        ClBouton('Montrer mes photos à $nom',
            secondaire: true,
            onPressed: _envoi
                ? null
                : () => _poster(() => _repo.grantPhotos(offerId,
                    entrepriseUserId: entrepriseUserId))),
      for (final m in messages.reversed) bulle(m),
      if (messages.isEmpty && !radar)
        Text('Votre message arrive à $nom, dans Koji.',
            style: ClCharte.texte(13, couleur: ClCharte.gris)),
      if (radar)
        Align(
          alignment: Alignment.centerLeft,
          child: ClLien('Voir la demande : visite, photos, paiements',
              taille: 12,
              onTap: () => context.push(
                  '/client/marketplace/${Uri.encodeComponent(offerId)}')),
        )
      else if (type == 'devis' && quoteId.isNotEmpty)
        Align(
          alignment: Alignment.centerLeft,
          child: ClLien('Voir le devis et le chantier',
              taille: 12,
              onTap: () => context
                  .push('/client/devis/${Uri.encodeComponent(quoteId)}')),
        ),
    ];

    return ClEcran(
      titre: nom,
      sousTitre: _demande(fil),
      onRetour: _fermer,
      action: _menu(fil, bloque),
      // Court, le fil reste en haut (maquette) ; long, il s'ouvre en bas.
      corps: Align(
        alignment: Alignment.topCenter,
        child: ListView(
          reverse: true,
          shrinkWrap: true,
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 10),
          children: [
            for (final (i, b) in blocs.indexed) ...[
              if (i > 0) const SizedBox(height: ClCharte.ecart),
              b,
            ],
          ],
        ),
      ),
      bas: bloque
          ? null
          : ClSaisie(
              controller: _brouillon,
              envoi: _envoi,
              onEnvoyer: () => _envoyer(fil),
            ),
    );
  }
}

/// Un fil de la liste (`.cw-mt`) : entreprise, dernier message, date ; non
/// lu, un point marine.
class _LigneFil extends StatelessWidget {
  const _LigneFil({
    required this.nom,
    required this.apercu,
    required this.date,
    required this.nonLu,
    required this.separee,
    required this.onTap,
  });

  final String nom;
  final String apercu;
  final String date;
  final bool nonLu;
  final bool separee;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: nonLu ? 'Non lu' : null,
      child: InkWell(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
          decoration: BoxDecoration(
            border: separee
                ? const Border(top: BorderSide(color: Color(0xFFEFEBE3)))
                : null,
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(nom,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: ClCharte.texte(14, graisse: FontWeight.w700)),
                    const SizedBox(height: 3),
                    Text(apercu,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: ClCharte.texte(12,
                            couleur: nonLu ? ClCharte.marine : ClCharte.gris)),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(date, style: ClCharte.texte(11, couleur: ClCharte.gris)),
                  if (nonLu) ...[
                    const SizedBox(height: 6),
                    Container(
                      width: 8,
                      height: 8,
                      decoration: const BoxDecoration(
                        color: ClCharte.marine,
                        shape: BoxShape.circle,
                      ),
                    ),
                  ],
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
