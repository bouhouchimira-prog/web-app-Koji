import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_dates.dart';
import 'package:koji/apps/client/client_prevenir_support.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/features/marketplace/marketplace_address.dart'
    show adresseExacteManquante;
import 'package:koji/features/marketplace/marketplace_traduction.dart';
import 'package:koji/features/marketplace/marketplace_visite_adresse.dart';
import 'package:koji/features/marketplace/piece_jointe.dart';
import 'package:koji/features/marketplace/providers/marketplace_providers.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';
import 'package:koji/features/moderation/moderation.dart';

// Koji Client · fiche d'une demande publiée (app Koji seulement : l'écran
// n'est routé que par client_router.dart). Charte Client (audit messagerie
// n° 55) : riz, marine, coins carrés, sans ombre, titres en Shippori Mincho.
// Même contenu que le site, app/client/radar/[id]/page.jsx : la demande, les
// entreprises qui ont écrit, puis le fil avec l'une d'elles (messages,
// pièces jointes, rendez-vous, photos débloquées, paiement échelonné).
// L'ancien PDF « Carte de visite Koji », réservé aux comptes payants, est
// remplacé par la KojiPage et la carte de l'entreprise (audit n° 10).

const _stepLabel = {
  'acompte': 'Acompte',
  'avancement': 'Avancement',
  'solde': 'Solde',
};
const _paiementStatusLabel = {
  'pending': 'À payer',
  'paid_platform': "Payé — en attente des photos de l'entreprise",
  'released': 'Débloqué',
};
const _statusLabel = {
  'Publiee': 'Publiée',
  'En attente': 'En attente',
  'Terminee': 'Terminée',
  'SansSuite': 'Sans suite',
  'Attribuee': 'Entreprise choisie',
  'Retiree': 'Retirée',
};

String _s(dynamic v) => v is String ? v.trim() : '';

String _euro(num value) {
  final whole = value.round().toString();
  final buf = StringBuffer();
  for (var i = 0; i < whole.length; i++) {
    if (i > 0 && (whole.length - i) % 3 == 0) buf.write(' ');
    buf.write(whole[i]);
  }
  return '$buf €';
}

const _mois = [
  'janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin',
  'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.',
];

/// « 3 déc. 2026 », comme shortDate du site.
String _dateCourte(dynamic valeur) {
  final d = lireDate(valeur);
  return d == null ? '' : '${d.day} ${_mois[d.month - 1]} ${d.year}';
}

/// One thread per entreprise — built client-side by grouping the offer's
/// messages by entrepriseUserId, exactly like the web (there is no separate
/// "conversations" endpoint, see app/client/radar/[id]/page.jsx).
class _Conversation {
  _Conversation(this.entrepriseUserId);
  final String entrepriseUserId;
  Map<String, dynamic>? snapshot;
  final List<Map<String, dynamic>> messages = [];
}

List<_Conversation> _groupConversations(List<Map<String, dynamic>> messages) {
  final byEntreprise = <String, _Conversation>{};
  for (final m in messages) {
    final id = m['entrepriseUserId'] as String;
    final conv = byEntreprise.putIfAbsent(id, () => _Conversation(id));
    conv.messages.add(m);
    if (m['entrepriseSnapshot'] != null) {
      conv.snapshot = m['entrepriseSnapshot'] as Map<String, dynamic>;
    }
  }
  final list = byEntreprise.values.toList();
  list.sort((a, b) {
    final aLast = (a.messages.isEmpty ? '' : a.messages.last['createdAt']) as String? ?? '';
    final bLast = (b.messages.isEmpty ? '' : b.messages.last['createdAt']) as String? ?? '';
    return bLast.compareTo(aLast);
  });
  return list;
}

/// Retour : la page précédente, sinon Mes projets (sans routeur : rien).
void _retourPage(BuildContext context) {
  final routeur = GoRouter.maybeOf(context);
  if (routeur == null) {
    Navigator.of(context).maybePop();
  } else if (routeur.canPop()) {
    routeur.pop();
  } else {
    routeur.go('/client-home');
  }
}

/// Fiche d'une demande publiée (maquette CLI-01 / CLI-03).
class MarketplaceOfferDetailScreen extends ConsumerWidget {
  const MarketplaceOfferDetailScreen({super.key, required this.offerId});

  final String offerId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final offerAsync = ref.watch(marketplaceOfferDetailProvider(offerId));

    return offerAsync.when(
      loading: () => ClEcran(
        titre: 'Ma demande',
        onRetour: () => _retourPage(context),
        corps: const Center(
          child: SizedBox(
            width: 22,
            height: 22,
            child: CircularProgressIndicator(
                strokeWidth: 2, color: ClCharte.marine),
          ),
        ),
      ),
      // « Réessayer » et « Prévenir le support » (audit outils n° 67).
      error: (err, _) => ClEcran(
        titre: 'Ma demande',
        onRetour: () => _retourPage(context),
        corps: ClCorps(children: [
          Text("Cette demande n'a pas pu être chargée.",
              style: ClCharte.texte(14, couleur: ClCharte.gris)),
          if (err is KojiWebApiException && err.message.trim().isNotEmpty)
            Text(err.message, style: ClCharte.texte(13, couleur: ClCharte.gris)),
          ClBouton('Réessayer',
              secondaire: true,
              onPressed: () =>
                  ref.invalidate(marketplaceOfferDetailProvider(offerId))),
          ClPrevenirSupport(page: 'app/client/marketplace/$offerId'),
        ]),
      ),
      data: (offer) => _OfferDetailBody(offerId: offerId, offer: offer),
    );
  }
}

class _OfferDetailBody extends ConsumerStatefulWidget {
  const _OfferDetailBody({required this.offerId, required this.offer});

  final String offerId;
  final Map<String, dynamic> offer;

  @override
  ConsumerState<_OfferDetailBody> createState() => _OfferDetailBodyState();
}

class _OfferDetailBodyState extends ConsumerState<_OfferDetailBody> {
  String? _activeEntrepriseId;
  final _draftController = TextEditingController();
  bool _sending = false;
  bool _showRdvForm = false;
  bool _retrait = false;
  DateTime? _rdvDate;
  String? _error;
  String? _info;

  /// Statut changé ici (« Retirer ma demande ») avant la relecture.
  String? _statutLocal;

  @override
  void initState() {
    super.initState();
    // Blocages tenus par le serveur (lib/blocages.js) : ceux des autres
    // appareils arrivent, puis les messages sont relus.
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted) return;
      await ref.read(moderationProvider.notifier).synchroniser();
      if (mounted) ref.invalidate(marketplaceOfferMessagesProvider(offerId));
    });
  }

  @override
  void dispose() {
    _draftController.dispose();
    super.dispose();
  }

  String get offerId => widget.offerId;
  MarketplaceRepository get _repo => ref.read(marketplaceRepositoryProvider);

  String _messageErreur(Object err, String defaut) =>
      err is KojiWebApiException ? err.message : defaut;

  Future<void> _refresh() async {
    ref.invalidate(marketplaceOfferDetailProvider(offerId));
    ref.invalidate(marketplaceOfferPositionsProvider(offerId));
    ref.invalidate(marketplaceOfferMessagesProvider(offerId));
    ref.invalidate(marketplaceOfferPaiementsProvider(offerId));
  }

  void _ouvrir(String? entrepriseUserId) => setState(() {
        _activeEntrepriseId = entrepriseUserId;
        _error = null;
        _info = null;
        _showRdvForm = false;
      });

  Future<void> _send() async {
    final text = _draftController.text.trim();
    final entrepriseUserId = _activeEntrepriseId;
    if (text.isEmpty || entrepriseUserId == null || _sending) return;
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      await _repo.sendMessage(offerId,
          entrepriseUserId: entrepriseUserId, message: text);
      _draftController.clear();
      ref.invalidate(marketplaceOfferMessagesProvider(offerId));
    } catch (err) {
      if (mounted) setState(() => _error = _messageErreur(err, "Erreur lors de l'envoi."));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  /// « Joindre une photo ou un PDF » (audit messagerie n° 20).
  Future<void> _joindre() async {
    final entrepriseUserId = _activeEntrepriseId;
    if (entrepriseUserId == null || _sending) return;
    setState(() => _error = null);
    final PieceChoisie? piece;
    try {
      piece = await ref.read(choisirPieceProvider)(context);
    } on PieceRefusee catch (e) {
      if (mounted) setState(() => _error = e.message);
      return;
    } catch (_) {
      if (mounted) setState(() => _error = "Le fichier n'a pas pu être lu.");
      return;
    }
    if (piece == null || !mounted) return;
    setState(() => _sending = true);
    try {
      await _repo.sendPiece(offerId,
          entrepriseUserId: entrepriseUserId,
          piece: piece.toJson(),
          message: _draftController.text.trim());
      _draftController.clear();
      ref.invalidate(marketplaceOfferMessagesProvider(offerId));
    } catch (err) {
      if (mounted) {
        setState(() => _error =
            _messageErreur(err, "La pièce jointe n'est pas partie."));
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  /// « Proposer un rendez-vous » : demande publiée avec la ville seule
  /// (maquette PRO-13.5), l'adresse exacte est demandée avant l'envoi,
  /// comme pour accepter une visite ; le site la réclame sinon
  /// (« adresse_requise »).
  Future<void> _proposeRdv() async {
    final entrepriseUserId = _activeEntrepriseId;
    final rdvDate = _rdvDate;
    if (rdvDate == null || entrepriseUserId == null || _sending) return;
    setState(() => _error = null);
    var envoye = false;
    try {
      await confirmerVisite(
        context,
        action: 'Proposer la visite',
        adresseManquante: adresseExacteManquante(widget.offer),
        envoyer: (adresse) async {
          setState(() => _sending = true);
          try {
            await _repo.proposeRdv(
              offerId,
              entrepriseUserId: entrepriseUserId,
              rdvDate: rdvDate,
              adresseExacte: adresse,
            );
            envoye = true;
          } finally {
            if (mounted) setState(() => _sending = false);
          }
        },
      );
      if (!envoye || !mounted) return;
      setState(() {
        _showRdvForm = false;
        _rdvDate = null;
      });
      ref.invalidate(marketplaceOfferDetailProvider(offerId));
      ref.invalidate(marketplaceOfferMessagesProvider(offerId));
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = _messageErreur(err, "Erreur lors de l'envoi."));
    }
  }

  Future<void> _respondRdv(String proposalId, bool accepted) async {
    final entrepriseUserId = _activeEntrepriseId;
    if (entrepriseUserId == null || _sending) return;
    setState(() => _error = null);
    // L'envoi ne commence qu'une fois la fenêtre de l'adresse fermée.
    Future<void> envoyer(String adresse) async {
      setState(() => _sending = true);
      try {
        await _repo.respondRdv(
          offerId,
          entrepriseUserId: entrepriseUserId,
          respondsToId: proposalId,
          accepted: accepted,
          adresseExacte: adresse,
        );
      } finally {
        if (mounted) setState(() => _sending = false);
      }
    }

    try {
      // Demande publiée avec la ville seule (maquette PRO-13.5) : l'adresse
      // exacte est demandée au moment d'accepter la visite.
      if (accepted) {
        await confirmerVisite(
          context,
          adresseManquante: adresseExacteManquante(widget.offer),
          envoyer: envoyer,
        );
      } else {
        await envoyer('');
      }
      // L'adresse donnée à la visite remplace la ville dans l'en-tête.
      if (accepted) ref.invalidate(marketplaceOfferDetailProvider(offerId));
      ref.invalidate(marketplaceOfferMessagesProvider(offerId));
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = _messageErreur(err, "Erreur lors de l'envoi."));
    }
  }

  Future<void> _grantPhotos() async {
    final entrepriseUserId = _activeEntrepriseId;
    if (entrepriseUserId == null || _sending) return;
    setState(() => _sending = true);
    try {
      await _repo.grantPhotos(offerId, entrepriseUserId: entrepriseUserId);
      ref.invalidate(marketplaceOfferMessagesProvider(offerId));
    } catch (err) {
      if (mounted) setState(() => _error = _messageErreur(err, "Erreur lors de l'envoi."));
    } finally {
      if (mounted) setState(() => _sending = false);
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
            onPressed: () => Navigator.of(ctx).pop(false),
            child: Text('Annuler', style: ClCharte.texte(14)),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: Text(bouton,
                style: ClCharte.texte(14, graisse: FontWeight.w700)),
          ),
        ],
      ),
    );
    return ok == true;
  }

  /// « Retirer ma demande » (CLI-01, lot C) : les entreprises positionnées
  /// sont prévenues et leurs jetons réservés leur sont rendus.
  Future<void> _retirer() async {
    if (_retrait) return;
    if (!await _confirmer(
        'Retirer votre demande ?',
        'Elle quitte le Radar et les entreprises qui vous ont répondu sont '
            'prévenues. Vos messages restent consultables.',
        'Retirer')) {
      return;
    }
    setState(() {
      _retrait = true;
      _error = null;
    });
    try {
      await _repo.retirerDemande(offerId);
      if (mounted) setState(() => _statutLocal = 'Retiree');
      ref.invalidate(marketplaceOfferDetailProvider(offerId));
    } catch (err) {
      if (mounted) {
        setState(() => _error =
            _messageErreur(err, "La demande n'a pas pu être retirée."));
      }
    } finally {
      if (mounted) setState(() => _retrait = false);
    }
  }

  Future<void> _payStep(String paiementId) async {
    try {
      final url = await _repo.checkoutPaiement(offerId, paiementId);
      await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
    } catch (err) {
      if (mounted) setState(() => _error = _messageErreur(err, 'Erreur lors du paiement.'));
    }
  }

  Future<void> _validateStep(String paiementId) async {
    try {
      await _repo.validatePaiement(offerId, paiementId);
      ref.invalidate(marketplaceOfferPaiementsProvider(offerId));
    } catch (err) {
      if (mounted) setState(() => _error = _messageErreur(err, 'Erreur lors de la validation.'));
    }
  }

  Future<void> _ouvrirLien(String lien, String nom) async {
    if (!await ouvrirLienPiece(lien) && mounted) {
      setState(() => _error = "Impossible d'ouvrir $nom.");
    }
  }

  @override
  Widget build(BuildContext context) {
    final offer = widget.offer;
    final status = _statutLocal ?? _s(offer['status']);
    final metier = _s(offer['metier']);

    final positionsAsync = ref.watch(marketplaceOfferPositionsProvider(offerId));
    final positions = positionsAsync.valueOrNull ?? const [];
    final messagesAsync = ref.watch(marketplaceOfferMessagesProvider(offerId));
    final messages = messagesAsync.valueOrNull ?? const <Map<String, dynamic>>[];
    final conversations = _groupConversations(messages);
    // Entreprise bloquée (Signaler / Bloquer) : ses messages sont masqués,
    // ici comme dans l'onglet Messages.
    final bloques = ref.watch(moderationProvider.select((m) => m.blockedThreads));
    for (final c in conversations) {
      if (bloques.contains('radar:$offerId:${c.entrepriseUserId}')) {
        c.messages.removeWhere((m) => m['senderType'] == 'entreprise');
      }
    }
    final positionedIds =
        positions.map((p) => p['entrepriseUserId'] as String?).toSet();
    // Lot C : la KojiPage et la carte de chaque entreprise positionnée.
    final kojiPages = <String, Map>{
      for (final p in positions)
        if (p['kojiPage'] is Map && p['entrepriseUserId'] is String)
          p['entrepriseUserId'] as String: p['kojiPage'] as Map,
    };
    _Conversation? active;
    if (_activeEntrepriseId != null) {
      for (final c in conversations) {
        if (c.entrepriseUserId == _activeEntrepriseId) active = c;
      }
    }

    final publiee = _dateCourte(offer['createdAt']);
    final retour = active != null
        ? () => _ouvrir(null)
        : () => _retourPage(context);

    final blocs = <Widget>[
      if (publiee.isNotEmpty)
        Text('Publiée le $publiee',
            style: ClCharte.texte(12,
                graisse: FontWeight.w600, couleur: ClCharte.gris)),
      const ClTitre('Détail de la demande'),
      if (_error != null)
        Semantics(
          liveRegion: true,
          child: Text(_error!, style: ClCharte.texte(13, graisse: FontWeight.w600)),
        ),
      if (_info != null) ClInfo(_info!),
      ..._demande(offer, status),
      if (active == null)
        ..._entreprises(messagesAsync.isLoading && messages.isEmpty,
            conversations, positionedIds)
      else
        ..._conversation(active, kojiPages[active.entrepriseUserId]),
    ];

    return PopScope(
      canPop: active == null,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _ouvrir(null);
      },
      child: ClEcran(
        titre: 'Ma demande',
        sousTitre: metier,
        onRetour: retour,
        corps: ClCorps(onRefresh: _refresh, children: blocs),
        bas: active != null && !bloques.contains('radar:$offerId:${active.entrepriseUserId}')
            ? Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  ClSaisie(
                      controller: _draftController,
                      onEnvoyer: _send,
                      envoi: _sending),
                  const SizedBox(height: 4),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: ClLien(
                        _sending ? 'Envoi…' : 'Joindre une photo ou un PDF',
                        taille: 12,
                        onTap: _joindre),
                  ),
                ],
              )
            : null,
      ),
    );
  }

  /// Colonne « Votre demande » du site.
  List<Widget> _demande(Map<String, dynamic> offer, String status) {
    final photos = ((offer['photos'] as List?) ?? const [])
        .whereType<String>()
        .where((p) => p.isNotEmpty)
        .toList();
    final ouvrages = ((offer['ouvrages'] as List?) ?? const [])
        .whereType<Map>()
        .toList();
    final ville = [_s(offer['postalCode']), _s(offer['city'])]
        .where((x) => x.isNotEmpty)
        .join(' ');
    return [
      const ClSection('Votre demande'),
      if (photos.isNotEmpty)
        SizedBox(
          height: 76,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            itemCount: photos.length,
            separatorBuilder: (_, __) => const SizedBox(width: 6),
            itemBuilder: (_, i) => Container(
              width: 76,
              decoration:
                  BoxDecoration(border: Border.all(color: ClCharte.ligne)),
              child: Image.network(photos[i],
                  fit: BoxFit.cover,
                  semanticLabel: 'Photo ${i + 1}',
                  errorBuilder: (_, __, ___) => const SizedBox.shrink()),
            ),
          ),
        ),
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ClLigne('Statut', _statusLabel[status] ?? (status.isEmpty ? '—' : status)),
          if (_dateCourte(offer['createdAt']).isNotEmpty)
            ClLigne('Publiée le', _dateCourte(offer['createdAt'])),
          ClLigne('Description',
              _s(offer['description']).isEmpty ? '—' : _s(offer['description'])),
          ClLigne('Métier',
              _s(offer['metier']).isEmpty ? 'Non précisé' : _s(offer['metier'])),
          if (adresseExacteManquante(offer))
            ClLigne('Ville', ville.isEmpty ? '—' : ville)
          else
            ClLigne('Adresse', _s(offer['address'])),
          if (_s(offer['budget']).isNotEmpty)
            ClLigne('Budget indiqué', _s(offer['budget'])),
        ],
      ),
      if (ouvrages.isNotEmpty) ...[
        const ClSection('Travaux prévus'),
        for (final lot in ouvrages)
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (_s(lot['room']).isNotEmpty)
                Text(_s(lot['room']),
                    style: ClCharte.texte(14, graisse: FontWeight.w700)),
              for (final poste in (lot['postes'] as List?) ?? const [])
                Text('• ${poste is Map ? (poste['label'] ?? '') : poste}',
                    style: ClCharte.texte(13, couleur: ClCharte.gris)),
            ],
          ),
      ],
      if (status == 'Retiree')
        const ClInfo('Vous avez retiré cette demande. Les entreprises qui '
            'vous avaient répondu ont été prévenues.')
      else if (status == 'Attribuee')
        const ClInfo('Vous avez choisi une entreprise pour ce projet. Les '
            'autres ont été prévenues.')
      else ...[
        const ClInfo("Dès qu'une entreprise dont la zone couvre votre adresse "
            'se positionne, vous recevrez son devis ici.'),
        Align(
          alignment: Alignment.centerLeft,
          child: ClLien(_retrait ? 'Retrait…' : 'Retirer ma demande',
              taille: 13, onTap: _retirer),
        ),
      ],
    ];
  }

  /// Colonne de droite du site : les entreprises qui ont écrit.
  List<Widget> _entreprises(bool chargement, List<_Conversation> conversations,
      Set<String?> positionedIds) {
    return [
      const ClSection('Entreprises qui vous ont contacté'),
      if (chargement)
        Text('Chargement…', style: ClCharte.texte(13, couleur: ClCharte.gris))
      else if (conversations.isEmpty)
        Text('Aucune entreprise ne vous a encore contacté pour ce chantier.',
            style: ClCharte.texte(13, couleur: ClCharte.gris))
      else
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (i, conv) in conversations.indexed) ...[
              if (i > 0) const SizedBox(height: 6),
              ClRangee(
                titre: _s(conv.snapshot?['raisonSociale']).isEmpty
                    ? 'Entreprise'
                    : _s(conv.snapshot?['raisonSociale']),
                detail: conv.messages.isEmpty
                    ? ''
                    : _s(conv.messages.last['message']),
                fin: positionedIds.contains(conv.entrepriseUserId)
                    ? Row(mainAxisSize: MainAxisSize.min, children: [
                        const ClEtiquette('Positionnée', pleine: false),
                        const SizedBox(width: 10),
                        Text('›',
                            style: ClCharte.texte(20,
                                couleur: ClCharte.gris, hauteur: 1)),
                      ])
                    : null,
                onTap: () => _ouvrir(conv.entrepriseUserId),
              ),
            ],
          ],
        ),
    ];
  }

  /// Le fil avec une entreprise.
  List<Widget> _conversation(_Conversation conversation, Map? kojiPage) {
    final snapshot = conversation.snapshot;
    final name = _s(snapshot?['raisonSociale']).isEmpty
        ? 'Entreprise'
        : _s(snapshot?['raisonSociale']);
    final messages = conversation.messages;
    final cle = 'radar:$offerId:${conversation.entrepriseUserId}';
    final bloque = ref.watch(
        moderationProvider.select((m) => m.blockedThreads.contains(cle)));
    final cible = ReportTarget(
      kind: 'conversation',
      id: cle,
      label: 'Conversation avec $name',
      excerpt: messages
          .where((m) => m['senderType'] == 'entreprise')
          .map((m) => _s(m['message']))
          .where((t) => t.isNotEmpty)
          .toList()
          .reversed
          .take(5)
          .toList()
          .reversed
          .join(' / '),
    );
    final respondedIds = messages
        .map((m) => m['respondsToId'] as String?)
        .whereType<String>()
        .toSet();
    final offerPhotos = (widget.offer['photos'] as List? ?? const []);
    final hasPhotoRequest = messages.any((m) => m['kind'] == 'photo_request');
    final hasPhotoGrant = messages.any((m) => m['kind'] == 'photo_grant');
    final paiements =
        (ref.watch(marketplaceOfferPaiementsProvider(offerId)).valueOrNull ??
                const [])
            .where((pmt) => pmt['entrepriseUserId'] == conversation.entrepriseUserId)
            .toList();
    final maintenant = DateTime.now();

    Widget bulle(Map<String, dynamic> m) {
      final envoyee = m['senderType'] == 'particulier';
      final encre = envoyee ? ClCharte.blanc : ClCharte.marine;
      final traduction = traductionDuMessage(m);
      final aRepondre = m['kind'] == 'rdv_proposal' &&
          m['senderType'] == 'entreprise' &&
          !respondedIds.contains(m['id']);
      final date = lireDate(m['createdAt']);
      final sous = <Widget>[
        for (final p in piecesDuMessage(m))
          Semantics(
            link: _s(p['url']).isNotEmpty,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: _s(p['url']).isEmpty
                  ? null
                  : () => _ouvrirLien(_s(p['url']), _s(p['nom'])),
              child: Row(children: [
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
              ]),
            ),
          ),
        if (traduction != null)
          MentionTraduction(traduction: traduction, envoyee: envoyee),
        if (m['kind'] == 'rdv_proposal' && envoyee && !respondedIds.contains(m['id']))
          Text("En attente de la réponse de l'entreprise",
              style: ClCharte.texte(11, couleur: ClCharte.clair)),
        if (aRepondre)
          Row(children: [
            Expanded(
              child: ClBouton(
                  adresseExacteManquante(widget.offer)
                      ? 'Confirmer la visite'
                      : 'Accepter',
                  compact: true,
                  onPressed: _sending
                      ? null
                      : () => _respondRdv(m['id'] as String, true)),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: ClBouton('Refuser',
                  secondaire: true,
                  compact: true,
                  onPressed: _sending
                      ? null
                      : () => _respondRdv(m['id'] as String, false)),
            ),
          ]),
      ];
      return ClBulle(
        texte: _s(m['message']),
        envoyee: envoyee,
        auteur: envoyee ? '' : _s(m['auteur']),
        note: date == null ? '' : horodatage(date, maintenant),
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

    return [
      Align(
        alignment: Alignment.centerLeft,
        child: ClLien('‹ Toutes les entreprises',
            taille: 13, onTap: () => _ouvrir(null)),
      ),
      Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: ClCharte.blanc,
          border: Border.all(color: ClCharte.ligne),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(name, style: ClCharte.titre(19)),
            if (_s(snapshot?['address']).isNotEmpty)
              Text(_s(snapshot?['address']),
                  style: ClCharte.texte(12, couleur: ClCharte.gris)),
            if (_s(snapshot?['website']).isNotEmpty)
              ClLien(_s(snapshot?['website']),
                  taille: 12,
                  onTap: () {
                    final site = _s(snapshot?['website']);
                    _ouvrirLien(
                        site.startsWith('http') ? site : 'https://$site', site);
                  }),
          ],
        ),
      ),
      // Lot C : la KojiPage et la carte de visite de l'entreprise (plus
      // l'ancien PDF réservé aux comptes payants).
      if (kojiPage != null && _s(kojiPage['page']).isNotEmpty)
        ClRangee(
          titre: 'Sa page Koji',
          detail: "Réalisations, avis et informations de l'entreprise",
          icone: ClIcones.document,
          onTap: () => _ouvrirLien(_s(kojiPage['page']), 'sa page Koji'),
        ),
      if (kojiPage != null && _s(kojiPage['carte']).isNotEmpty)
        ClRangee(
          titre: 'Sa carte de visite',
          detail: 'Appeler, enregistrer le contact',
          icone: ClIcones.paiement,
          onTap: () => _ouvrirLien(_s(kojiPage['carte']), 'sa carte de visite'),
        ),
      if (paiements.isNotEmpty) ...[
        const ClSection('Paiement échelonné'),
        for (final pmt in paiements)
          _PaiementRow(
            paiement: pmt,
            onPay: () => _payStep(pmt['id'] as String),
            onValidate: () => _validateStep(pmt['id'] as String),
          ),
      ],
      const ClSection('Discussion interne Koji'),
      Text(
          "Vos échanges restent sur Koji tant que le rendez-vous n'est pas "
          'confirmé.',
          style: ClCharte.texte(12, couleur: ClCharte.gris)),
      for (final m in messages) bulle(m),
      if (bloque)
        ClInfo('Vous avez bloqué $name : ses messages sont masqués et elle '
            'ne peut plus vous écrire. Vous pouvez la débloquer ici.')
      else ...[
        if (offerPhotos.isNotEmpty && hasPhotoRequest && !hasPhotoGrant)
          ClBouton('Débloquer mes photos pour $name',
              secondaire: true, onPressed: _sending ? null : _grantPhotos),
        if (_showRdvForm)
          _RdvForm(
            value: _rdvDate,
            onChanged: (d) => setState(() => _rdvDate = d),
            onSubmit: _rdvDate == null || _sending ? null : _proposeRdv,
            onCancel: () => setState(() => _showRdvForm = false),
          )
        else
          Align(
            alignment: Alignment.centerLeft,
            child: ClLien('Proposer un rendez-vous',
                taille: 13, onTap: () => setState(() => _showRdvForm = true)),
          ),
      ],
      // Signaler / Bloquer (App Store, règle 1.2), comme sur le site.
      Wrap(
        spacing: 16,
        children: [
          ClLien('Signaler la conversation',
              taille: 12,
              onTap: () =>
                  showReportDialog(context, ref, cible, depuisKoji: true)),
          ClLien(bloque ? 'Débloquer cette entreprise' : 'Bloquer cette entreprise',
              taille: 12, onTap: () async {
            final moderation = ref.read(moderationProvider.notifier);
            if (bloque) {
              await moderation.setThreadBlocked(cle, false);
            } else if (!await confirmBlock(
              context,
              ref,
              target: cible,
              depuisKoji: true,
              title: 'Bloquer $name ?',
              explanation: 'Ses messages seront masqués et elle ne pourra '
                  'plus vous écrire, pour toutes vos demandes. '
                  "L'équipe Koji est prévenue. "
                  'Vous pourrez la débloquer ici.',
              apply: () => moderation.setThreadBlocked(cle, true),
            )) {
              return;
            }
            // Le serveur garde le blocage et masque les messages.
            await moderation.synchroniser();
            if (mounted) {
              ref.invalidate(marketplaceOfferMessagesProvider(offerId));
            }
          }),
        ],
      ),
    ];
  }
}

class _RdvForm extends StatelessWidget {
  const _RdvForm({
    required this.value,
    required this.onChanged,
    required this.onSubmit,
    required this.onCancel,
  });

  final DateTime? value;
  final ValueChanged<DateTime> onChanged;
  final VoidCallback? onSubmit;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        ClBouton(
          value == null
              ? 'Choisir une date'
              : '${value!.day}/${value!.month}/${value!.year} '
                  '${value!.hour.toString().padLeft(2, '0')}:'
                  '${value!.minute.toString().padLeft(2, '0')}',
          secondaire: true,
          onPressed: () async {
            final now = DateTime.now();
            final date = await showDatePicker(
              context: context,
              initialDate: value ?? now,
              firstDate: now,
              lastDate: now.add(const Duration(days: 365)),
            );
            if (date == null || !context.mounted) return;
            final time = await showTimePicker(
              context: context,
              initialTime: TimeOfDay.fromDateTime(value ?? now),
            );
            if (time == null) return;
            onChanged(
                DateTime(date.year, date.month, date.day, time.hour, time.minute));
          },
        ),
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(child: ClBouton('Proposer', compact: true, onPressed: onSubmit)),
            const SizedBox(width: 12),
            ClLien('Annuler', taille: 13, onTap: onCancel),
          ],
        ),
      ],
    );
  }
}

class _PaiementRow extends StatelessWidget {
  const _PaiementRow({
    required this.paiement,
    required this.onPay,
    required this.onValidate,
  });

  final Map<String, dynamic> paiement;
  final VoidCallback onPay;
  final VoidCallback onValidate;

  @override
  Widget build(BuildContext context) {
    final step = paiement['step'] as String?;
    final amount = (paiement['amountTtc'] as num?) ?? 0;
    final status = paiement['status'] as String?;
    final photos = (paiement['photos'] as List?) ?? const [];
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: ClCharte.blanc,
        border: Border.all(
            color: status == 'pending' ? ClCharte.marine : ClCharte.ligne),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(_stepLabel[step] ?? step ?? '',
                    style: ClCharte.texte(14, graisse: FontWeight.w700)),
                Text(
                    '${_euro(amount)} · ${_paiementStatusLabel[status] ?? status ?? ''}',
                    style: ClCharte.texte(12, couleur: ClCharte.gris)),
              ],
            ),
          ),
          if (status == 'pending')
            SizedBox(
                width: 96,
                child: ClBouton('Payer', compact: true, onPressed: onPay)),
          if (status == 'paid_platform' && photos.isNotEmpty)
            SizedBox(
                width: 150,
                child: ClBouton('Valider cette étape',
                    compact: true, onPressed: onValidate)),
        ],
      ),
    );
  }
}
