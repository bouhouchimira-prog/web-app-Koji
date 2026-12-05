import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:koji/app/koji_pro_api.dart';
import 'package:koji/design/koji_icons.dart';
import 'package:koji/design/koji_page.dart';
import 'package:koji/design/koji_tokens.dart';
import 'package:koji/design/koji_widgets.dart';
import 'package:koji/features/depenses/depenses_logic.dart' show Json, num2;
import 'package:koji/features/factures/factures_widgets.dart' show errorText, showFacturesMessage;
import 'package:koji/features/marketplace/piece_jointe.dart' show PieceChoisie, PieceRefusee, choisirPieceProvider;
import 'package:koji/features/moderation/moderation.dart';

// Messages de Koji Pro (maquette PRO-12, téléphone) sur l'API du site
// (/api/messages) : conversations des devis et du Radar, non lus, fil avec
// le contexte du chantier, Koji qui propose de reporter une information
// (l'artisan valide), réponses enregistrées.
const messagesProRoute = '/messages';
String filRoute(String cle) => '/messages/fil/${Uri.encodeComponent(cle)}';

final messagesRepositoryProvider = Provider<MessagesRepository>((ref) => MessagesRepository(ref.watch(kojiProApiProvider)));
final conversationsProvider = FutureProvider.autoDispose<Json>((ref) => ref.watch(messagesRepositoryProvider).liste());
final filProvider = FutureProvider.autoDispose.family<Json, String>((ref, cle) => ref.watch(messagesRepositoryProvider).fil(cle));

class MessagesRepository {
  MessagesRepository(this._api);
  final KojiProApi _api;

  Future<Json> liste() => _api.get('/api/messages');
  Future<Json> fil(String cle) => _api.get('/api/messages', query: {'fil': cle});
  /// [original] : texte tapé dans la langue de l'artisan avant la
  /// traduction ([langueOriginale], « pt »…), gardé avec un message du Radar
  /// pour que le client puisse « voir l'original » (CLI-03), comme
  /// app/messages/page.jsx du site.
  Future<Json> envoyer(Json fil, String texte, {String original = '', String langueOriginale = ''}) => _s(fil['echangeId']).isNotEmpty
      ? _api.post('/api/reseau', {'action': 'message', 'echangeId': fil['echangeId'], 'text': texte})
      : _s(fil['leadId']).isNotEmpty
      ? _api.post('/api/kojipage/demandes', {'action': 'repondre', 'id': fil['leadId'], 'texte': texte})
      : _s(fil['quoteId']).isNotEmpty
      ? _api.post('/api/quotes/${fil['quoteId']}/messages', {'texte': texte})
      : _api.post('/api/marketplace/offres/${fil['offreId']}/messages', {
          'message': texte,
          if (original.trim().isNotEmpty && original.trim() != texte.trim() && langueOriginale.isNotEmpty) ...{'original': original.trim(), 'langueOriginale': langueOriginale},
        });
  /// Visite proposée par le client dans un fil du Radar : Accepter la
  /// confirme (jetons débités, calendrier, client prévenu), Refuser la
  /// décline.
  Future<Json> repondreVisite(String offreId, String propositionId, bool accepte) => _api.post('/api/marketplace/offres/$offreId/messages', {'kind': 'rdv_response', 'respondsToId': propositionId, 'rdvStatus': accepte ? 'accepted' : 'declined'});
  /// « Relancer » le client depuis Mes positions (une fois, 48 h après le
  /// dernier message, tant qu'il n'a pas répondu ; vérifié par le serveur).
  Future<Json> relancer(String offreId, String texte) => _api.post('/api/marketplace/offres/$offreId/messages', {'message': texte, 'relance': true});
  /// « Proposer un autre créneau » dans un fil du Radar (maquette PRO-04).
  Future<Json> proposerCreneau(String offreId, DateTime quand) => _api.post('/api/marketplace/offres/$offreId/messages', {'kind': 'rdv_proposal', 'rdvDate': quand.toUtc().toIso8601String()});
  /// Photo ou PDF joint (data URL, 4 Mo au plus), lu par le client dans
  /// Koji (audit du 1er déc., ligne 20) : fil du Radar, d'un devis, ou d'une
  /// demande KojiPage reliée à un espace Koji ; mêmes routes que l'envoi.
  Future<Json> joindre(Json fil, {required String nom, required String dataUrl, String texte = ''}) {
    final piece = {'nom': nom, 'dataUrl': dataUrl};
    if (_s(fil['leadId']).isNotEmpty) return _api.post('/api/kojipage/demandes', {'action': 'repondre', 'id': fil['leadId'], 'texte': texte, 'piece': piece});
    if (_s(fil['quoteId']).isNotEmpty) return _api.post('/api/quotes/${fil['quoteId']}/messages', {'texte': texte, 'piece': piece});
    return _api.post('/api/marketplace/offres/${fil['offreId']}/messages', {'message': texte, 'piece': piece});
  }
  /// « Réécrire avec Koji » (maquette PRO-04, audit n° 37) : le message au
  /// client reformulé par /api/marketplace/reecrire (réservé aux comptes
  /// Koji Pro) ; l'artisan relit et envoie lui-même.
  Future<String> reecrire(String texte, {String metier = '', String ville = ''}) async {
    final r = await _api.post('/api/marketplace/reecrire', {'texte': texte, if (metier.isNotEmpty) 'metier': metier, if (ville.isNotEmpty) 'ville': ville});
    return _s(r['texte']);
  }
  Future<Json> traduire(List<String> textes, String vers, {String depuis = ''}) => _api.post('/api/traduire', {'textes': textes, 'vers': vers, if (depuis.isNotEmpty) 'depuis': depuis, 'genre': 'message'});
  Future<Json> suggestion(String cle, String decision) => _api.patch('/api/messages', {'action': 'suggestion', 'fil': cle, 'decision': decision});
}

/// Pièces jointes d'un message du Radar : { nom, type, url }.
List<Json> piecesDuMessage(Json m) => _liste(m['pieces']).where((p) => _s(p['nom']).isNotEmpty).toList();

/// Heure du message, et « vu » sous le dernier message lu par le client.
String heureEtVu(Json m, Json fil) => '${_s(m['heure'])}${_s(fil['vuId']).isNotEmpty && _s(m['id']) == _s(fil['vuId']) ? ' · vu' : ''}';

List<Json> _liste(Object? v) => (v as List? ?? const []).whereType<Map>().map((x) => Map<String, dynamic>.from(x)).toList();
String _s(Object? v) => v == null ? '' : '$v';

// Signaler / Bloquer (règle App Store 1.2) : un fil est bloqué par sa clé, ou
// par son devis quand il a été bloqué depuis l'écran des messages du devis.
bool filBloque(ModerationState m, Json fil) =>
    m.blockedThreads.contains(_s(fil['cle'])) || (_s(fil['quoteId']).isNotEmpty && m.blockedQuotes.contains(_s(fil['quoteId'])));

/// Les blocages des fils Radar sont tenus par le serveur (tout le client,
/// toutes ses demandes) : état du serveur, puis l'écran relu (le serveur
/// masque les messages d'un client bloqué).
Future<void> synchroniserBlocages(WidgetRef ref, bool Function() monte, ProviderOrFamily aRelire) async {
  if (!monte()) return;
  await ref.read(moderationProvider.notifier).synchroniser();
  if (monte()) ref.invalidate(aRelire);
}

class MessagesProScreen extends ConsumerStatefulWidget {
  const MessagesProScreen({super.key});

  @override
  ConsumerState<MessagesProScreen> createState() => _MessagesProScreenState();
}

class _MessagesProScreenState extends ConsumerState<MessagesProScreen> {
  String _filtre = 'tous';
  String _q = '';

  @override
  void initState() {
    super.initState();
    // Blocages des fils Radar tenus par le serveur (lib/blocages.js).
    WidgetsBinding.instance.addPostFrameCallback((_) => synchroniserBlocages(ref, () => mounted, conversationsProvider));
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(conversationsProvider);
    final moderation = ref.watch(moderationProvider);
    if (async.hasError && !async.hasValue) return KojiPage(title: 'Messages', appBarOnPhone: true, main: [KojiEmptyState(title: 'Messages indisponibles', subtitle: errorText(async.error!), icon: KojiIcons.messages)]);
    if (!async.hasValue) return const KojiPage(title: 'Messages', appBarOnPhone: true, main: [Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator()))]);
    final p = context.koji;
    final d = async.value!;
    final k = Map<String, dynamic>.from(d['compteurs'] as Map? ?? const {});
    final q = _q.trim().toLowerCase();
    final fils = _liste(d['fils']).where((f) {
      final ok = _filtre == 'tous' || (_filtre == 'nonlus' && num2(f['nonLus']) > 0) || (_filtre == 'clients' && f['pro'] != true) || (_filtre == 'pros' && f['pro'] == true);
      return ok && (q.isEmpty || '${f['titre']} ${f['sousTitre']} ${(f['dernier'] as Map?)?['texte'] ?? ''}'.toLowerCase().contains(q));
    }).toList()
      ..sort((a, b) => _s((b['dernier'] as Map?)?['le']).compareTo(_s((a['dernier'] as Map?)?['le'])));
    final nonLus = num2(k['nonLus']).round();
    return KojiPage(
      title: 'Messages',
      subtitle: nonLus > 0 ? '$nonLus non lu${nonLus > 1 ? 's' : ''}' : 'tout est lu',
      appBarOnPhone: true,
      onRefresh: () async {
        ref.invalidate(conversationsProvider);
        await ref.read(conversationsProvider.future);
      },
      main: [
        TextField(decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'Nom, chantier, mot', isDense: true), onChanged: (v) => setState(() => _q = v)),
        KojiFilterChips<String>(
          options: {'tous': 'Tous', 'nonlus': 'Non lus${num2(k['filsNonLus']) > 0 ? ' ${num2(k['filsNonLus']).round()}' : ''}', 'clients': 'Clients', 'pros': 'Pros'},
          value: _filtre,
          onChanged: (v) => setState(() => _filtre = v),
        ),
        if (fils.isEmpty)
          KojiEmptyState(compact: true, icon: KojiIcons.messages, title: 'Aucune conversation', subtitle: _filtre == 'pros' ? "Pas encore d'échange avec un pro. Répondez à un besoin ou contactez un pro dans le Réseau pro." : 'Vos clients vous écrivent depuis leur devis ; les demandes du Radar arrivent ici aussi.'),
        for (final f in fils)
          if (filBloque(moderation, f))
            InkWell(
              onTap: () async {
                await context.push(filRoute(_s(f['cle'])));
                ref.invalidate(conversationsProvider);
              },
              child: Container(
                padding: const EdgeInsets.symmetric(vertical: 10),
                decoration: BoxDecoration(border: Border(top: BorderSide(color: p.lineSoft))),
                child: Row(children: [
                  Container(width: 36, height: 36, alignment: Alignment.center, decoration: BoxDecoration(color: p.lineSoft, borderRadius: BorderRadius.circular(4)), child: Icon(Icons.block, size: 18, color: p.faint)),
                  const SizedBox(width: 10),
                  Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(_s(f['titre']), overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w500, color: p.muted)),
                    Text('Conversation bloquée', style: TextStyle(fontSize: 13, color: p.faint)),
                  ])),
                ]),
              ),
            )
          else
          InkWell(
            onTap: () async {
              await context.push(filRoute(_s(f['cle'])));
              ref.invalidate(conversationsProvider);
            },
            child: Container(
              padding: const EdgeInsets.symmetric(vertical: 10),
              decoration: BoxDecoration(border: Border(top: BorderSide(color: p.lineSoft))),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Container(width: 36, height: 36, alignment: Alignment.center, decoration: BoxDecoration(color: p.lineSoft, borderRadius: BorderRadius.circular(4)), child: Text(_s(f['initiales']), style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: p.heading))),
                const SizedBox(width: 10),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(child: Text(_s(f['titre']), overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 14.5, fontWeight: num2(f['nonLus']) > 0 ? FontWeight.w800 : FontWeight.w500, color: p.heading))),
                    Text(_s((f['dernier'] as Map?)?['quand']), style: TextStyle(fontSize: 11.5, fontWeight: num2(f['nonLus']) > 0 ? FontWeight.w800 : FontWeight.w400, color: num2(f['nonLus']) > 0 ? p.heading : p.faint)),
                  ]),
                  Text('${(f['dernier'] as Map?)?['entreprise'] == true ? 'Vous : ' : ''}${(f['dernier'] as Map?)?['texte'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, color: num2(f['nonLus']) > 0 ? p.heading : p.muted)),
                  Text(_s(f['sousTitre']), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11.5, color: p.faint)),
                ])),
              ]),
            ),
          ),
      ],
    );
  }
}

class FilScreen extends ConsumerStatefulWidget {
  const FilScreen({super.key, required this.cle});
  final String cle;

  @override
  ConsumerState<FilScreen> createState() => _FilScreenState();
}

class _FilScreenState extends ConsumerState<FilScreen> {
  final _texte = TextEditingController();
  bool _busy = false;
  // Traduction (PRO-15.1).
  final Map<String, String> _trad = {};
  final Set<String> _originaux = {};
  bool _tradEnCours = false;
  String? _apercu;
  // Texte tapé avant la traduction montrée dans l'aperçu.
  String _apercuOriginal = '';

  Future<void> _traduireRecus(Json langue, List<Json> recus) async {
    final manquants = recus.map((m) => _s(m['texte'])).where((t) => t.isNotEmpty && !_trad.containsKey(t)).toSet().toList();
    if (manquants.isEmpty || _tradEnCours) return;
    _tradEnCours = true;
    try {
      final r = await ref.read(messagesRepositoryProvider).traduire(manquants, _s(langue['langue']), depuis: 'fr');
      final t = (r['traductions'] as List? ?? const []).map((x) => '$x').toList();
      if (mounted) setState(() { for (var i = 0; i < manquants.length && i < t.length; i++) { _trad[manquants[i]] = t[i]; } });
    } catch (_) {
    } finally {
      _tradEnCours = false;
    }
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => synchroniserBlocages(ref, () => mounted, filProvider(widget.cle)));
  }

  @override
  void dispose() {
    _texte.dispose();
    super.dispose();
  }

  ReportTarget _cible(Json fil, Json d) {
    final recus = _liste(d['jours']).expand((j) => _liste(j['messages'])).where((m) => m['entreprise'] != true).map((m) => _s(m['texte'])).where((t) => t.isNotEmpty).toList();
    final sous = _s(fil['sousTitre']);
    return ReportTarget(
      kind: _s(fil['quoteId']).isNotEmpty ? 'message_devis' : 'conversation',
      id: _s(fil['quoteId']).isNotEmpty ? _s(fil['quoteId']) : widget.cle,
      label: 'Conversation avec ${_s(fil['titre'])}${sous.isEmpty ? '' : ' · $sous'}',
      excerpt: recus.reversed.take(5).toList().reversed.join(' / '),
    );
  }

  Future<void> _moderer(String action, Json fil, Json d) async {
    final moderation = ref.read(moderationProvider.notifier);
    final quoteId = _s(fil['quoteId']);
    switch (action) {
      case 'signaler':
        await showReportDialog(context, ref, _cible(fil, d));
      case 'bloquer':
        // Fil Radar : tenu par le serveur, pour toutes les demandes du client.
        final radar = widget.cle.startsWith('radar:');
        final bloque = await confirmBlock(
          context,
          ref,
          target: _cible(fil, d),
          title: 'Bloquer ce contact ?',
          explanation: radar
              ? 'Ses messages seront masqués et vous ne pourrez plus vous écrire, pour toutes ses demandes du Radar. '
                  "L'équipe Koji est prévenue. Vous pourrez le débloquer depuis cet écran."
              : 'Ses messages seront masqués dans cette conversation et vous ne pourrez plus lui écrire. '
                  "L'équipe Koji est prévenue. Vous pourrez le débloquer depuis cet écran.",
          apply: () => moderation.setThreadBlocked(widget.cle, true, quoteId: quoteId),
        );
        if (bloque) await synchroniserBlocages(ref, () => mounted, filProvider(widget.cle));
      case 'debloquer':
        await moderation.setThreadBlocked(widget.cle, false, quoteId: quoteId);
        await synchroniserBlocages(ref, () => mounted, filProvider(widget.cle));
    }
  }

  /// Choisit un jour puis une heure à venir.
  Future<DateTime?> _choisirCreneau() async {
    final maintenant = DateTime.now();
    final jour = await showDatePicker(context: context, firstDate: maintenant, lastDate: maintenant.add(const Duration(days: 60)), initialDate: maintenant.add(const Duration(days: 1)), helpText: 'Jour de la visite');
    if (jour == null || !mounted) return null;
    final heure = await showTimePicker(context: context, initialTime: const TimeOfDay(hour: 9, minute: 0), helpText: 'Heure de la visite');
    if (heure == null) return null;
    final quand = DateTime(jour.year, jour.month, jour.day, heure.hour, heure.minute);
    if (!quand.isAfter(DateTime.now())) {
      if (mounted) showFacturesMessage(context, 'Choisissez une date et une heure à venir.');
      return null;
    }
    return quand;
  }

  /// Photo de la galerie (réduite) ou PDF de 3 Mo au plus (limite de 4 Mo
  /// du serveur).
  Future<void> _joindrePiece(Json fil) async {
    final PieceChoisie? piece;
    try {
      piece = await ref.read(choisirPieceProvider)(context);
    } on PieceRefusee catch (e) {
      if (mounted) showFacturesMessage(context, e.message);
      return;
    } catch (_) {
      if (mounted) showFacturesMessage(context, "Le fichier n'a pas pu être lu.");
      return;
    }
    if (piece == null || !mounted) return;
    final texte = _texte.text.trim();
    await _faire(() => ref.read(messagesRepositoryProvider).joindre(fil, nom: piece!.nom, dataUrl: piece.dataUrl, texte: texte), ok: 'Pièce jointe envoyée.');
    if (texte.isNotEmpty) _texte.clear();
  }

  bool _reecriture = false;

  /// « Réécrire avec Koji » : le brouillon remplacé par la version de Koji,
  /// à relire avant l'envoi. Rien ne part sans l'artisan.
  Future<void> _reecrire(Json fil, Json ctx) async {
    final texte = _texte.text.trim();
    if (texte.isEmpty || _reecriture) return;
    setState(() => _reecriture = true);
    try {
      final propre = await ref.read(messagesRepositoryProvider).reecrire(texte, metier: _s(ctx['chantier']));
      if (mounted && propre.trim().isNotEmpty) setState(() => _texte.text = propre);
    } catch (e) {
      if (mounted) showFacturesMessage(context, errorText(e));
    } finally {
      if (mounted) setState(() => _reecriture = false);
    }
  }

  Future<void> _faire(Future<Json> Function() appel, {String? ok}) async {
    setState(() => _busy = true);
    try {
      await appel();
      ref.invalidate(filProvider(widget.cle));
      if (ok != null && mounted) showFacturesMessage(context, ok);
    } catch (e) {
      if (mounted) showFacturesMessage(context, errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(filProvider(widget.cle));
    final moderation = ref.watch(moderationProvider);
    if (async.hasError && !async.hasValue) return KojiPage(title: 'Conversation', appBarOnPhone: true, main: [KojiEmptyState(title: 'Conversation indisponible', subtitle: errorText(async.error!), icon: KojiIcons.messages)]);
    if (!async.hasValue) return const KojiPage(title: 'Conversation', appBarOnPhone: true, main: [Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator()))]);
    final p = context.koji;
    final d = async.value!;
    final fil = Map<String, dynamic>.from(d['fil'] as Map);
    final bloque = filBloque(moderation, {...fil, 'cle': widget.cle});
    final ctx = Map<String, dynamic>.from(d['contexte'] as Map? ?? const {});
    final s = d['suggestion'] as Map?;
    final rapides = <String>[...((s?['reponses'] as List?) ?? const []).map((x) => '$x'), ...((d['reponses'] as List?) ?? const []).map((x) => '$x')].take(4).toList();
    final repo = ref.read(messagesRepositoryProvider);
    final langue = d['langue'] is Map ? Map<String, dynamic>.from(d['langue'] as Map) : <String, dynamic>{};
    final traduit = _s(langue['langue']).isNotEmpty && langue['langue'] != 'fr';
    if (traduit && langue['entrant'] == true) {
      final recus = _liste(d['jours']).expand((j) => _liste(j['messages'])).where((m) => m['entreprise'] != true).toList();
      WidgetsBinding.instance.addPostFrameCallback((_) => _traduireRecus(langue, recus));
    }
    return KojiPage(
      title: _s(fil['titre']),
      subtitle: _s(fil['sousTitre']),
      appBarOnPhone: true,
      actions: [
        PopupMenuButton<String>(
          tooltip: 'Signaler ou bloquer',
          icon: const Icon(Icons.more_vert),
          onSelected: (a) => _moderer(a, fil, d),
          itemBuilder: (_) => [
            const PopupMenuItem(value: 'signaler', child: ListTile(leading: Icon(Icons.flag_outlined), title: Text('Signaler la conversation'), contentPadding: EdgeInsets.zero)),
            PopupMenuItem(value: bloque ? 'debloquer' : 'bloquer', child: ListTile(leading: const Icon(Icons.block), title: Text(bloque ? 'Débloquer ce contact' : 'Bloquer ce contact'), contentPadding: EdgeInsets.zero)),
          ],
        ),
      ],
      main: [
        if (bloque) ...[
          const KojiAlertBox(title: 'Contact bloqué', message: 'Ses messages sont masqués dans cette conversation.', tone: KojiTone.amber),
          Align(alignment: Alignment.centerLeft, child: TextButton(onPressed: () => _moderer('debloquer', fil, d), child: const Text('Débloquer'))),
        ],
        Wrap(spacing: 6, runSpacing: 6, children: [
          for (final e in _liste(ctx['etiquettes'])) KojiPill(_s(e['texte']), tone: e['alerte'] == true ? KojiTone.coral : KojiTone.grey),
        ]),
        for (final j in _liste(d['jours'])) ...[
          Center(child: Text(_s(j['titre']), style: TextStyle(fontSize: 11.5, color: p.faint))),
          for (final m in _liste(j['messages']).where((m) => !bloque || m['entreprise'] == true)) ...[
            Align(
              alignment: m['entreprise'] == true ? Alignment.centerRight : Alignment.centerLeft,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 300),
                child: Column(crossAxisAlignment: m['entreprise'] == true ? CrossAxisAlignment.end : CrossAxisAlignment.start, children: [
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                    decoration: BoxDecoration(color: m['entreprise'] == true ? p.heading : p.lineSoft, borderRadius: BorderRadius.circular(4)),
                    child: Text(
                      (_trad[_s(m['texte'])] ?? '').isNotEmpty && m['entreprise'] != true && traduit
                          ? '${_trad[_s(m['texte'])]}${langue['original'] == true || _originaux.contains(_s(m['id'])) ? '\n\nOriginal en français : ${m['texte']}' : ''}'
                          : _s(m['texte']),
                      style: TextStyle(fontSize: 14, color: m['entreprise'] == true ? p.surface : p.heading),
                    ),
                  ),
                  if ((_trad[_s(m['texte'])] ?? '').isNotEmpty && m['entreprise'] != true && traduit)
                    GestureDetector(
                      onTap: () => setState(() => _originaux.contains(_s(m['id'])) ? _originaux.remove(_s(m['id'])) : _originaux.add(_s(m['id']))),
                      child: Text('${_s(m['heure'])} · traduit du français · ${_originaux.contains(_s(m['id'])) ? 'masquer' : 'voir'} l\'original', style: TextStyle(fontSize: 11, color: p.faint, decoration: TextDecoration.underline)),
                    )
                  else
                    Text(heureEtVu(m, fil), style: TextStyle(fontSize: 11, color: p.faint)),
                  for (final piece in piecesDuMessage(m))
                    TextButton.icon(
                      onPressed: _s(piece['url']).isEmpty ? null : () => launchUrl(Uri.parse(_s(piece['url'])), mode: LaunchMode.externalApplication),
                      icon: Icon(_s(piece['type']).startsWith('image/') ? Icons.image_outlined : Icons.description_outlined, size: 16),
                      label: Text(_s(piece['nom']), overflow: TextOverflow.ellipsis),
                    ),
                ]),
              ),
            ),
            // Visite proposée par le client (Radar), pas encore répondue.
            if (!bloque && m['entreprise'] != true && m['kind'] == 'rdv_proposal' && m['repondu'] != true && _s(fil['offreId']).isNotEmpty)
              Row(children: [
                Expanded(child: KojiButton(label: 'Accepter la visite', onPressed: _busy ? null : () => _faire(() => repo.repondreVisite(_s(fil['offreId']), _s(m['id']), true), ok: 'Visite confirmée.'))),
                const SizedBox(width: 8),
                TextButton(onPressed: _busy ? null : () => _faire(() => repo.repondreVisite(_s(fil['offreId']), _s(m['id']), false), ok: 'Visite refusée.'), child: const Text('Refuser')),
              ]),
          ],
        ],
        if (!bloque && s != null && s['etat'] == 'propose') ...[
          KojiAlertBox(title: 'Koji', message: _s(s['resume']), tone: KojiTone.amber),
          Row(children: [
            Expanded(child: KojiButton(label: s['action'] == 'livraison' ? 'Mettre à jour' : 'Noter sur la fiche', onPressed: _busy ? null : () => _faire(() => repo.suggestion(widget.cle, 'appliquer'), ok: 'Mis à jour.'))),
            TextButton(onPressed: _busy ? null : () => _faire(() => repo.suggestion(widget.cle, 'ignorer')), child: const Text('Ignorer')),
          ]),
        ],
        if (!bloque && rapides.isNotEmpty) Wrap(spacing: 6, runSpacing: 6, children: [for (final r in rapides) ActionChip(label: Text(r), onPressed: () => setState(() => _texte.text = r))]),
        if (!bloque && _apercu != null) ...[
          KojiAlertBox(title: 'Le client va lire', message: '« $_apercu »', tone: KojiTone.info),
          Row(children: [
            Expanded(child: KojiButton(label: 'Envoyer', onPressed: _busy ? null : () { final t = _apercu!; final original = _apercuOriginal; setState(() { _apercu = null; _apercuOriginal = ''; }); _faire(() => repo.envoyer(fil, t, original: original, langueOriginale: _s(langue['langue']))); })),
            TextButton(onPressed: () => setState(() { _texte.text = _apercu!; _apercu = null; _apercuOriginal = ''; }), child: const Text('Corriger la traduction')),
          ]),
        ],
        // Fil du Radar : autre créneau de visite. Photo ou PDF joint : fils
        // Radar, devis et demandes KojiPage reliées à un espace Koji.
        if (!bloque && (_s(fil['offreId']).isNotEmpty || _s(fil['quoteId']).isNotEmpty || (_s(fil['leadId']).isNotEmpty && fil['espaceKoji'] == true)))
          Wrap(spacing: 4, children: [
            if (_s(fil['offreId']).isNotEmpty)
              TextButton.icon(
                onPressed: _busy
                    ? null
                    : () async {
                        final quand = await _choisirCreneau();
                        if (quand != null) await _faire(() => repo.proposerCreneau(_s(fil['offreId']), quand), ok: 'Créneau proposé au client.');
                      },
                icon: const Icon(Icons.event_outlined, size: 18),
                label: const Text('Proposer un autre créneau'),
              ),
            TextButton.icon(onPressed: _busy ? null : () => _joindrePiece(fil), icon: const Icon(Icons.attach_file, size: 18), label: const Text('Joindre une photo ou un PDF')),
          ]),
        if (!bloque) KojiField(label: 'Écrire à ${fil['titre']}', controller: _texte, maxLines: 3),
        // « Réécrire avec Koji » sur un fil du Radar (PRO-04, audit n° 37).
        if (!bloque && _s(fil['offreId']).isNotEmpty)
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              onPressed: _busy || _reecriture ? null : () => _reecrire(fil, ctx),
              icon: const Icon(Icons.auto_fix_high_outlined, size: 18),
              label: Text(_reecriture ? 'Koji réécrit…' : 'Réécrire avec Koji'),
            ),
          ),
        if (!bloque) KojiButton(
          label: 'Envoyer',
          expand: true,
          loading: _busy,
          onPressed: _busy
              ? null
              : () async {
                  var t = _texte.text.trim();
                  if (t.isEmpty) return;
                  // Texte dans la langue de l'artisan, envoyé avec sa traduction.
                  var original = '';
                  if (traduit && langue['sortant'] == true) {
                    setState(() => _busy = true);
                    try {
                      final r = await repo.traduire([t], 'fr', depuis: _s(langue['langue']));
                      final tr = ((r['traductions'] as List?) ?? const []).map((x) => '$x').firstOrNull ?? t;
                      _texte.clear();
                      if (langue['apercu'] == true) {
                        setState(() { _apercu = tr; _apercuOriginal = t; _busy = false; });
                        return;
                      }
                      original = t;
                      t = tr;
                    } catch (e) {
                      if (context.mounted) showFacturesMessage(context, errorText(e));
                      if (mounted) setState(() => _busy = false);
                      return;
                    }
                    if (mounted) setState(() => _busy = false);
                  }
                  _texte.clear();
                  await _faire(() => repo.envoyer(fil, t, original: original, langueOriginale: _s(langue['langue'])));
                },
        ),
      ],
    );
  }
}
