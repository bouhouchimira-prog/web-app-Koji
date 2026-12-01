import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:koji/app/koji_app_config.dart';
import 'package:koji/app/koji_pro_api.dart';
import 'package:koji/app/koji_web_api_client.dart'
    show KojiWebApiClient, KojiWebApiException, kojiWebApiClientProvider;

/// Report / block for content written by other users (App Store guideline
/// 1.2): client messages on a devis and particulier offers on the Radar.
///
/// • Report → POST /api/support/report (existing route: saved in
///   technicalReports and e-mailed to the Koji team), tagged
///   « [Signalement contenu] » so it stands out from technical reports.
/// • Block → hidden on the device at once and, for Radar conversations,
///   kept by the server since 30 Nov 2026 (lib/blocages.js) so it holds on
///   every device and after a reinstall: Koji → /api/client/blocages (the
///   whole entreprise, for all the particulier's requests), Koji Pro →
///   /api/marketplace/blocages (the whole client). The server refuses their
///   messages and hides them. Devis, KojiPage and Réseau pro conversations
///   stay blocked on the device only. « Bloquer cette annonce » (Koji Pro)
///   also takes the offer off the Radar server-side (« masquer »). The Koji
///   team is told of every block (same report route).
class ModerationState {
  const ModerationState({
    this.blockedQuotes = const {},
    this.hiddenOffers = const {},
    this.blockedThreads = const {},
  });

  /// Devis whose client conversation is blocked.
  final Set<String> blockedQuotes;

  /// Radar offers hidden by the pro.
  final Set<String> hiddenOffers;

  /// Conversations of the Messages tab blocked by the pro (key of the thread:
  /// devis, Radar, KojiPage request or Réseau pro exchange), or by the
  /// particulier in Koji (« radar:<demande>:<entreprise> »).
  final Set<String> blockedThreads;

  ModerationState copyWith({
    Set<String>? blockedQuotes,
    Set<String>? hiddenOffers,
    Set<String>? blockedThreads,
  }) =>
      ModerationState(
        blockedQuotes: blockedQuotes ?? this.blockedQuotes,
        hiddenOffers: hiddenOffers ?? this.hiddenOffers,
        blockedThreads: blockedThreads ?? this.blockedThreads,
      );
}

/// Where blocks are kept on the server. [gere] says which keys it holds:
/// Radar conversation keys, and « annonce:<demande> » for Koji Pro.
abstract class BlocagesServeur {
  /// A session is open (otherwise nothing is sent; changes wait).
  bool get pret;

  bool gere(String cle);

  /// Conversation keys blocked on the server (all of them, every device).
  Future<Set<String>> cles();

  Future<void> envoyer(String cle, bool bloque);
}

Set<String> _clesDe(Object? reponse) => reponse is Map && reponse['cles'] is List
    ? (reponse['cles'] as List).map((c) => '$c').toSet()
    : <String>{};

/// Koji (particuliers) : « radar:<demande>:<entreprise> », session du site.
class BlocagesKoji implements BlocagesServeur {
  BlocagesKoji(this._web);
  final KojiWebApiClient _web;
  static final _cle = RegExp(r'^radar:([^:]+):([^:]+)$');

  @override
  bool get pret => _web.isLoggedIn;

  @override
  bool gere(String cle) => _cle.hasMatch(cle);

  @override
  Future<Set<String>> cles() async =>
      _clesDe(await _web.get('/api/client/blocages'));

  @override
  Future<void> envoyer(String cle, bool bloque) async {
    final m = _cle.firstMatch(cle);
    if (m == null) return;
    await _web.postJson('/api/client/blocages', {
      if (!bloque) 'action': 'debloquer',
      'entrepriseUserId': m.group(2),
      'offerId': m.group(1),
    });
  }
}

/// Koji Pro : « radar:<demande> » (le client de cette demande) et
/// « annonce:<demande> » (« Bloquer cette annonce »), session Supabase.
class BlocagesPro implements BlocagesServeur {
  BlocagesPro(this._api);
  final KojiProApi _api;
  static final _fil = RegExp(r'^radar:([^:]+)$');
  static final _annonce = RegExp(r'^annonce:([^:]+)$');

  @override
  bool get pret => true;

  @override
  bool gere(String cle) => _fil.hasMatch(cle) || _annonce.hasMatch(cle);

  @override
  Future<Set<String>> cles() async =>
      _clesDe(await _api.get('/api/marketplace/blocages'));

  @override
  Future<void> envoyer(String cle, bool bloque) async {
    final annonce = _annonce.firstMatch(cle);
    if (annonce != null) {
      final chemin =
          '/api/marketplace/offres/${Uri.encodeComponent(annonce.group(1)!)}/masquer';
      await (bloque ? _api.post(chemin, const {}) : _api.delete(chemin));
      return;
    }
    final fil = _fil.firstMatch(cle);
    if (fil == null) return;
    await (bloque
        ? _api.post('/api/marketplace/blocages', {'offerId': fil.group(1)})
        : _api.delete('/api/marketplace/blocages',
            query: {'offerId': fil.group(1)}));
  }
}

final blocagesServeurProvider = Provider<BlocagesServeur>((ref) =>
    KojiAppConfig.isClient
        ? BlocagesKoji(ref.watch(kojiWebApiClientProvider))
        : BlocagesPro(ref.watch(kojiProApiProvider)));

/// Refused for good (bad request, conversation gone): not sent again.
/// Session, network or server errors: sent again at the next sync.
bool _refusDefinitif(Object e) =>
    e is KojiWebApiException &&
    e.statusCode >= 400 &&
    e.statusCode < 500 &&
    !const {401, 408, 429}.contains(e.statusCode);

class ModerationNotifier extends StateNotifier<ModerationState> {
  ModerationNotifier({BlocagesServeur? Function()? serveur})
      : _serveur = serveur ?? (() => null),
        super(const ModerationState()) {
    _chargement = _load();
  }

  final BlocagesServeur? Function() _serveur;
  late final Future<void> _chargement;

  static const _quotesKey = 'moderation_blocked_quotes';
  static const _offersKey = 'moderation_hidden_offers';
  static const _threadsKey = 'moderation_blocked_threads';
  // Changes the server has not accepted yet (« +clé » / « -clé »), and the
  // one-time sending of the blocks kept on the phone before 30 Nov 2026.
  static const _pendingKey = 'moderation_blocages_a_envoyer';
  static const _migratedKey = 'moderation_blocages_migres';

  List<String> _aEnvoyer = const [];
  bool _migre = false;

  Future<void> _load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (!mounted) return;
      _aEnvoyer = prefs.getStringList(_pendingKey) ?? const [];
      _migre = prefs.getBool(_migratedKey) ?? false;
      state = ModerationState(
        blockedQuotes: (prefs.getStringList(_quotesKey) ?? const []).toSet(),
        hiddenOffers: (prefs.getStringList(_offersKey) ?? const []).toSet(),
        blockedThreads: (prefs.getStringList(_threadsKey) ?? const []).toSet(),
      );
    } catch (_) {
      // Storage unavailable: start with nothing blocked.
    }
  }

  Future<void> _save() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setStringList(_quotesKey, state.blockedQuotes.toList());
      await prefs.setStringList(_offersKey, state.hiddenOffers.toList());
      await prefs.setStringList(_threadsKey, state.blockedThreads.toList());
      await prefs.setStringList(_pendingKey, _aEnvoyer);
      await prefs.setBool(_migratedKey, _migre);
    } catch (_) {}
  }

  /// Notes a change for the server (the last one for a key wins).
  void _noter(String cle, bool bloque) {
    _aEnvoyer = [
      for (final op in _aEnvoyer)
        if (op.substring(1) != cle) op,
      '${bloque ? '+' : '-'}$cle',
    ];
  }

  /// Hides (or shows) at once, then tells the server in the background.
  Future<void> _changer(ModerationState suivant, String cle, bool bloque) async {
    state = suivant;
    final serveur = _serveur();
    final aEnvoyer = serveur != null && serveur.gere(cle);
    if (aEnvoyer) _noter(cle, bloque);
    await _save();
    if (aEnvoyer) unawaited(synchroniser());
  }

  Future<void> _file = Future.value();
  Future<void>? _enAttente;

  /// Sends the waiting changes (and, once, the blocks kept on the phone
  /// before the server kept them), then reads the server's blocks: they
  /// hold on every device. Called when a conversations screen opens and
  /// after each change. Never throws.
  Future<void> synchroniser() => _enAttente ??= _file = _file.then((_) {
        _enAttente = null;
        return _synchroniser();
      });

  Future<void> _synchroniser() async {
    try {
      await _chargement;
      final serveur = _serveur();
      if (serveur == null || !serveur.pret || !mounted) return;
      if (!_migre) {
        final deja = _aEnvoyer.map((op) => op.substring(1)).toSet();
        for (final cle in [
          ...state.blockedThreads,
          ...state.hiddenOffers.map((id) => 'annonce:$id'),
        ]) {
          if (serveur.gere(cle) && !deja.contains(cle)) _noter(cle, true);
        }
        _migre = true;
        await _save();
      }

      final envoyes = <String>{};
      for (final op in [..._aEnvoyer]) {
        try {
          await serveur.envoyer(op.substring(1), op.startsWith('+'));
        } catch (e) {
          // Offline or signed out: kept, in order, for next time.
          if (!_refusDefinitif(e)) break;
        }
        envoyes.add(op);
      }
      // A change made meanwhile stays in the list.
      _aEnvoyer = _aEnvoyer.where((op) => !envoyes.contains(op)).toList();

      final duServeur = await serveur.cles();
      if (!mounted) return;
      final fils = {
        ...state.blockedThreads.where((c) => !serveur.gere(c)),
        ...duServeur,
      };
      // Changes still waiting win over the server's answer.
      for (final op in _aEnvoyer) {
        final cle = op.substring(1);
        if (cle.startsWith('annonce:')) continue;
        op.startsWith('+') ? fils.add(cle) : fils.remove(cle);
      }
      state = state.copyWith(blockedThreads: fils);
    } catch (_) {
      // Offline or signed out: the device keeps its blocks until next time.
    }
    if (mounted) await _save();
  }

  /// Blocks a Messages-tab conversation. A devis conversation is also blocked
  /// by its devis, so the older devis screen and its notifications agree.
  Future<void> setThreadBlocked(String threadKey, bool blocked, {String quoteId = ''}) async {
    await _chargement;
    final threads = {...state.blockedThreads};
    blocked ? threads.add(threadKey) : threads.remove(threadKey);
    final quotes = {...state.blockedQuotes};
    if (quoteId.isNotEmpty) blocked ? quotes.add(quoteId) : quotes.remove(quoteId);
    await _changer(state.copyWith(blockedThreads: threads, blockedQuotes: quotes), threadKey, blocked);
  }

  Future<void> setQuoteBlocked(String quoteId, bool blocked) async {
    await _chargement;
    final next = {...state.blockedQuotes};
    blocked ? next.add(quoteId) : next.remove(quoteId);
    state = state.copyWith(blockedQuotes: next);
    await _save();
  }

  Future<void> setOfferHidden(String offerId, bool hidden) async {
    await _chargement;
    final next = {...state.hiddenOffers};
    hidden ? next.add(offerId) : next.remove(offerId);
    await _changer(state.copyWith(hiddenOffers: next), 'annonce:$offerId', hidden);
  }
}

final moderationProvider =
    StateNotifierProvider<ModerationNotifier, ModerationState>((ref) =>
        ModerationNotifier(serveur: () => ref.read(blocagesServeurProvider)));

/// Reads the blocked devis straight from storage, for code that runs outside
/// the widget tree's lifetime (the activity watcher's timers).
Future<Set<String>> readBlockedQuotes() async {
  try {
    final prefs = await SharedPreferences.getInstance();
    return (prefs.getStringList(ModerationNotifier._quotesKey) ?? const [])
        .toSet();
  } catch (_) {
    return const {};
  }
}

const reportReasons = [
  'Contenu offensant ou injurieux',
  'Harcèlement ou menace',
  'Arnaque ou fraude',
  'Spam ou publicité',
  'Contenu inapproprié (photos, propos)',
  'Autre',
];

/// What is being reported, for the team's e-mail.
class ReportTarget {
  const ReportTarget({
    required this.kind,
    required this.id,
    required this.label,
    this.excerpt = '',
  });

  /// 'message_devis' | 'offre_radar' | 'conversation'
  final String kind;
  final String id;

  /// Human label, e.g. « Conversation du devis avec Dupont ».
  final String label;

  /// The reported text (trimmed), so the team sees it without looking it up.
  final String excerpt;
}

/// Corps de POST /api/support/report pour un signalement (« contenu ») ou un
/// blocage. `cible` permet au back-office (page Signalements) de retrouver
/// le fil et son auteur ; la ligne « Type : … · id : … » reste pour les
/// e-mails et les anciennes versions du site.
@visibleForTesting
Map<String, dynamic> corpsSignalement({
  required String tag,
  required ReportTarget target,
  required String details,
  bool depuisKoji = false,
}) {
  final excerpt = target.excerpt.trim();
  final message = [
    '[$tag] ${target.label}',
    'Type : ${target.kind} · id : ${target.id}',
    if (details.isNotEmpty) details,
    if (excerpt.isNotEmpty)
      'Contenu : « ${excerpt.length > 500 ? '${excerpt.substring(0, 500)}…' : excerpt} »',
  ].join('\n');
  return {
    'message': message,
    'accountType': depuisKoji ? 'particulier' : 'entreprise',
    'page': '${depuisKoji ? 'koji' : 'koji-pro'}/${target.kind}/${target.id}',
    'nature': tag == 'Blocage' ? 'blocage' : 'contenu',
    'cible': {'type': target.kind, 'id': target.id},
  };
}

/// Envoi à l'équipe Koji. Koji Pro : session Supabase de l'entreprise.
/// Koji (particuliers) : session du Radar (cookie) quand elle existe, sinon
/// la session Supabase de l'app (messages des devis).
Future<void> _sendToTeam(
  WidgetRef ref, {
  required String tag,
  required ReportTarget target,
  required String details,
  bool depuisKoji = false,
}) async {
  final corps = corpsSignalement(tag: tag, target: target, details: details, depuisKoji: depuisKoji);
  if (depuisKoji) {
    final web = ref.read(kojiWebApiClientProvider);
    if (web.isLoggedIn) {
      await web.postJson('/api/support/report', corps);
      return;
    }
  }
  await ref.read(kojiProApiProvider).post('/api/support/report', corps);
}

/// Asks for a reason and sends the report. Returns true when sent.
/// [depuisKoji] : appelé depuis l'app Koji (particuliers).
Future<bool> showReportDialog(
  BuildContext context,
  WidgetRef ref,
  ReportTarget target, {
  bool depuisKoji = false,
}) async {
  final messenger = ScaffoldMessenger.maybeOf(context);
  final commentController = TextEditingController();
  String? reason;

  final confirmed = await showDialog<bool>(
    context: context,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setLocal) => AlertDialog(
        title: const Text('Signaler ce contenu'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'L\'équipe Koji examine chaque signalement sous 24 heures et '
                'retire le contenu et son auteur s\'il enfreint nos règles.',
              ),
              const SizedBox(height: 8),
              for (final r in reportReasons)
                ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  leading: Icon(reason == r
                      ? Icons.radio_button_checked
                      : Icons.radio_button_unchecked),
                  title: Text(r),
                  onTap: () => setLocal(() => reason = r),
                ),
              TextField(
                controller: commentController,
                maxLines: 3,
                decoration: const InputDecoration(
                  hintText: 'Précisions (facultatif)',
                ),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Annuler'),
          ),
          TextButton(
            onPressed: reason == null ? null : () => Navigator.pop(ctx, true),
            child: const Text('Signaler'),
          ),
        ],
      ),
    ),
  );
  // Not disposed: the dialog's closing animation still uses it (see
  // account_deletion.dart).
  final comment = commentController.text.trim();
  if (confirmed != true || reason == null) return false;

  try {
    await _sendToTeam(
      ref,
      depuisKoji: depuisKoji,
      tag: 'Signalement contenu',
      target: target,
      details: [
        'Motif : $reason',
        if (comment.isNotEmpty) 'Précisions : $comment',
      ].join('\n'),
    );
    messenger?.showSnackBar(const SnackBar(
      content: Text('Signalement envoyé. Merci, l\'équipe Koji va l\'examiner.'),
    ));
    return true;
  } catch (err) {
    messenger?.showSnackBar(SnackBar(
      content: Text(err is KojiWebApiException
          ? err.message
          : 'Impossible d\'envoyer le signalement. Écrivez à ${KojiAppConfig.supportEmail}.'),
    ));
    return false;
  }
}

/// Confirms, then blocks (hides on the device and tells the Koji team).
/// Returns true when blocked.
Future<bool> confirmBlock(
  BuildContext context,
  WidgetRef ref, {
  required ReportTarget target,
  required String title,
  required String explanation,
  required Future<void> Function() apply,
  bool depuisKoji = false,
}) async {
  final messenger = ScaffoldMessenger.maybeOf(context);
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(title),
      content: Text(explanation),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx, false),
          child: const Text('Annuler'),
        ),
        TextButton(
          onPressed: () => Navigator.pop(ctx, true),
          child: const Text('Bloquer'),
        ),
      ],
    ),
  );
  if (confirmed != true) return false;

  await apply();
  messenger?.showSnackBar(const SnackBar(content: Text('Bloqué.')));
  // Best effort: the block already applies on the device.
  _sendToTeam(ref, tag: 'Blocage', target: target, details: '', depuisKoji: depuisKoji)
      .catchError((_) {});
  return true;
}
