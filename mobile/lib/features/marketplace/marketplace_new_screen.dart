import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/app/koji_web_api_config.dart';
import 'package:koji/apps/client/client_chantier_widgets.dart' show ClNote;
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_icons.dart';
import 'package:koji/design/koji_tokens.dart';
import 'package:koji/features/marketplace/marketplace_address.dart';
import 'package:koji/features/auth/conditions_site.dart';
import 'package:koji/features/marketplace/inscription_publication.dart';
import 'package:koji/features/marketplace/marketplace_choice_list.dart';
import 'package:koji/features/marketplace/marketplace_recap.dart';
import 'package:koji/features/marketplace/providers/marketplace_providers.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

enum _Phase { hero, chat, recap, result, publie }

enum _Mode { ia, manuel }

class _Turn {
  _Turn({required this.role, required this.text, this.photos = const []});
  final String role; // 'user' | 'assistant'
  final String text;
  final List<String> photos;
}

/// Taille des photos envoyées (lot D, audit A6) : plus grand côté 1 600 px,
/// JPEG 70 %, comme le site.
const double photoCoteMax = 1600;
const int photoQualite = 70;

/// Photos trop lourdes (413) : même texte que le site
/// (MESSAGE_PHOTOS_TROP_LOURDES de lib/photo-compression.js, audit A6).
const String messagePhotosTropLourdes =
    'Vos photos sont trop lourdes pour être envoyées. Retirez-en une ou '
    'deux, puis réessayez.';

/// Message d'une erreur d'envoi : celui du site, ou [defaut] ; un envoi
/// trop lourd parle des photos.
String messageErreurEnvoi(Object err, String defaut) {
  if (err is KojiWebApiException) {
    return err.statusCode == 413 ? messagePhotosTropLourdes : err.message;
  }
  return defaut;
}

/// Une pièce du récapitulatif : nom, travaux, métiers détectés (gardés).
class _PieceRecap {
  _PieceRecap(String label, String resume, this.metiers)
      : label = TextEditingController(text: label),
        resume = TextEditingController(text: resume);
  final TextEditingController label;
  final TextEditingController resume;
  final List<String> metiers;
  void dispose() {
    label.dispose();
    resume.dispose();
  }
}

/// Choix de la source d'une photo, remplaçable dans les tests.
typedef ChoisirPhoto = Future<XFile?> Function(ImageSource source);

final choisirPhotoProvider = Provider<ChoisirPhoto>((ref) => (source) =>
    ImagePicker().pickImage(
      source: source,
      maxWidth: photoCoteMax,
      maxHeight: photoCoteMax,
      imageQuality: photoQualite,
    ));

/// Ouverture de « Recevoir les propositions » (vrai : session ouverte),
/// remplaçable dans les tests.
typedef DemanderInscription = Future<bool> Function(
    BuildContext context, String action);

final demanderInscriptionProvider = Provider<DemanderInscription>(
    (ref) => (context, action) =>
        demanderInscriptionPublication(context, action: action));

/// Proposition de Koji acceptée ou retirée par un visiteur sans compte : le
/// champ changé dans le brouillon gardé par l'app (même règle que
/// appliquerProposition de lib/radar-chat-engine.js), ou null si rien ne
/// change.
Map<String, dynamic>? appliquerPropositionVisiteur(
    Map<String, dynamic> donnees, String cle, String action) {
  if (action != 'accepter' && action != 'retirer') return null;
  final texte = texteChamp(donnees[cle]);
  final marque = RegExp(r'\s*\(\s*hypoth[eè]se\s+koji\s*\)', caseSensitive: false, unicode: true);
  if (texte.isEmpty || !marque.hasMatch(texte)) return null;
  final valeur = action == 'accepter'
      ? texte.replaceAll(marque, '').replaceAllMapped(RegExp(r'\s+([,.;:])'), (m) => m[1]!).trim()
      : '';
  return {...donnees, cle: valeur};
}

/// AI publishing assistant + manual form. The IA mode implements the
/// conversational flow of app/client/radar/new/page.jsx (SSE-driven
/// /api/radar-chat with proposer_choix / demander_photo / terminer_collecte
/// tools). Manual mode skips the chat and goes straight to description + address.
/// In both cases: collect via chat/form → recap form → expertise → publish.
/// The assistant itself (lib/radar-chat-prompt.js / lib/radar-assistant-tools.js)
/// stays entirely server-side on koji-web — this screen only renders SSE events
/// and relays user responses, exactly like the web page's sendToEngine().
class MarketplaceNewScreen extends ConsumerStatefulWidget {
  const MarketplaceNewScreen({super.key, this.draftId});

  /// Brouillon à reprendre (carte « Brouillon » de « Vos projets ») : le chat
  /// s'ouvre tout de suite et chaque envoi porte cet identifiant, pour que
  /// l'assistant continue le même brouillon au lieu d'en créer un autre.
  final String? draftId;

  @override
  ConsumerState<MarketplaceNewScreen> createState() =>
      _MarketplaceNewScreenState();
}

class _MarketplaceNewScreenState extends ConsumerState<MarketplaceNewScreen> {
  _Phase _phase = _Phase.hero;
  _Mode _mode = _Mode.ia;
  final _manualDescriptionController = TextEditingController();
  final _manualVilleController = TextEditingController();
  final _manualBudgetController = TextEditingController();
  late String _conversationId;
  String? _draftId;
  // Visiteur sans compte (CTA « Décrire mon projet ») : le site n'écrit
  // rien en base ; le brouillon vit ici et repart à chaque tour (`donnees`),
  // comme app/client/radar/new/page.jsx. Le compte se crée à l'analyse ou
  // à la publication (« Recevoir les propositions »).
  Map<String, dynamic>? _donnees;
  final List<_Turn> _turns = [];
  String _streamingText = '';
  Map<String, dynamic>? _pendingChoice;
  Map<String, dynamic>? _pendingPhotoRequest;
  List<String> _pendingPhotos = [];
  bool _sending = false;
  String? _error;
  StreamSubscription<SseEvent>? _sub;

  // Panneau « Votre projet se remplit » (maquette PRO-13.5, audit F1).
  Map<String, dynamic>? _projet;
  bool _projetOuvert = false;

  // Recap (set once the assistant calls terminer_collecte).
  Map<String, dynamic> _draftAnswers = {};
  // Champs du récapitulatif, modifiables (audit D1) : un contrôleur par
  // champ rempli par l'assistant, et les pièces.
  final Map<String, TextEditingController> _champs = {};
  final List<_PieceRecap> _pieces = [];
  // « Ajouts de dernière minute » (`complements`), relus et modifiables
  // comme sur le site (audit D1) : élément et précision.
  final List<(TextEditingController, TextEditingController)> _complements =
      [];
  // Le brouillon avait des pièces / des ajouts : la liste relue part telle
  // quelle, même vidée (une pièce retirée ne revient pas).
  bool _avaitPieces = false;
  bool _avaitComplements = false;
  // « Réessayer » après une erreur de l'assistant (audit B13).
  (List<_Turn>, List<String>)? _dernierEnvoi;
  bool _peutReessayer = false;
  bool _propositionEnCours = false;
  // Photos du brouillon (reprise comprise, audit A7).
  List<String> _draftPhotos = [];
  // Photos retirées au récapitulatif (audit C6) : ni analysées ni publiées.
  final Set<String> _photosRetirees = {};
  String _metier = '';
  // « Ville du chantier » (maquette PRO-13.5) : ville et code postal
  // seulement, l'adresse exacte vient à la confirmation d'une visite.
  final _addressController = TextEditingController();
  // Budget facultatif, tel que le particulier le donne (jamais un prix Koji).
  final _budgetController = TextEditingController();
  bool _geocoding = false;
  MarketplaceAddress? _address;
  // Case « J'accepte les conditions… » : jamais cochée d'avance.
  bool _consentement = false;

  // Result (after /api/expertise-koji).
  Map<String, dynamic>? _expertise;
  final Set<String> _selectedConseils = {};
  bool _publishing = false;

  final _draftController = TextEditingController();
  final _scrollController = ScrollController();

  @override
  void initState() {
    super.initState();
    _conversationId =
        'radarconv-mobile-${DateTime.now().millisecondsSinceEpoch}';
    final brouillon = (widget.draftId ?? '').trim();
    if (brouillon.isNotEmpty) {
      // Reprise d'un brouillon : pas d'écran d'accueil, le chat directement.
      _phase = _Phase.chat;
      _draftId = brouillon;
      WidgetsBinding.instance.addPostFrameCallback((_) => _reprendre(brouillon));
    }
  }

  /// Reprise d'un brouillon (audit E2) : la conversation déjà tenue est
  /// réaffichée et renvoyée à l'assistant, puis le même message que le site.
  Future<void> _reprendre(String brouillon) async {
    var historique = <_Turn>[];
    try {
      final draft = await ref
          .read(marketplaceRepositoryProvider)
          .getChatDraft(brouillon);
      historique = toursHistorique(draft['historique'])
          .map((t) => _Turn(role: t.$1, text: t.$2))
          .toList();
    } catch (_) {/* reprise sans l'historique */}
    if (!mounted) return;
    setState(() => _turns
      ..clear()
      ..addAll(historique));
    _sendToEngine([
      ...historique,
      _Turn(
          role: 'user',
          text: "Bonjour, je reprends ma demande là où je l'avais laissée."),
    ], const []);
  }

  @override
  void dispose() {
    _sub?.cancel();
    _addressController.dispose();
    _budgetController.dispose();
    _draftController.dispose();
    _scrollController.dispose();
    _manualDescriptionController.dispose();
    _manualVilleController.dispose();
    _manualBudgetController.dispose();
    _viderRecap();
    super.dispose();
  }

  void _viderRecap() {
    for (final c in _champs.values) {
      c.dispose();
    }
    _champs.clear();
    for (final p in _pieces) {
      p.dispose();
    }
    _pieces.clear();
    for (final (a, b) in _complements) {
      a.dispose();
      b.dispose();
    }
    _complements.clear();
  }

  /// Prépare les champs modifiables du récapitulatif à partir des réponses.
  void _remplirRecap(Map<String, dynamic> data) {
    _viderRecap();
    for (final champ in champsProjet) {
      final valeur = texteChamp(data[champ.cle]);
      // La description reste toujours visible ; les autres seulement si
      // l'assistant les a remplis.
      if (valeur.isNotEmpty || champ.cle == 'intro') {
        _champs[champ.cle] = TextEditingController(text: valeur);
      }
    }
    final rooms = piecesDuBrouillon(data['rooms']);
    _avaitPieces = rooms.isNotEmpty;
    for (final r in rooms) {
      _pieces.add(_PieceRecap('${r['label']}', '${r['summary']}',
          [for (final m in r['metiers'] as List) '$m']));
    }
    final complements = complementsDuBrouillon(data['complements']);
    _avaitComplements = complements.isNotEmpty;
    for (final c in complements) {
      _complements.add((
        TextEditingController(text: c.item),
        TextEditingController(text: c.precision),
      ));
    }
  }

  /// Réponses relues au récapitulatif : envoyées à l'analyse et publiées
  /// pour les entreprises (audit A1), sans les photos (A6).
  Map<String, dynamic> _reponsesRecap() {
    return {
      ...reponsesSansPhotos(_draftAnswers),
      for (final e in _champs.entries) e.key: e.value.text.trim(),
      if (_avaitPieces || _pieces.isNotEmpty)
        'rooms': [
          for (final p in _pieces)
            if (p.label.text.trim().isNotEmpty || p.resume.text.trim().isNotEmpty)
              {
                'label': p.label.text.trim(),
                'summary': p.resume.text.trim(),
                'metiers': p.metiers,
              },
        ],
      if (_avaitComplements || _complements.isNotEmpty)
        'complements': [
          for (final (item, precision) in _complements)
            if (item.text.trim().isNotEmpty)
              {'item': item.text.trim(), 'precision': precision.text.trim()},
        ],
      'metier': _metier,
    };
  }

  // Les champs retirés sont libérés après l'image suivante, quand plus
  // aucun TextField ne les écoute.
  void _retirerPiece(int index) {
    final p = _pieces[index];
    setState(() => _pieces.removeAt(index));
    WidgetsBinding.instance.addPostFrameCallback((_) => p.dispose());
  }

  void _retirerComplement(int index) {
    final (a, b) = _complements[index];
    setState(() => _complements.removeAt(index));
    WidgetsBinding.instance.addPostFrameCallback((_) {
      a.dispose();
      b.dispose();
    });
  }

  /// Toutes les photos du projet : celles du brouillon et celles du chat.
  List<String> get _photosProjet => [
        for (final p in photosFusionnees(
            _draftPhotos, _turns.expand((t) => t.photos).toList()))
          if (!_photosRetirees.contains(p)) p,
      ];

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scrollController.hasClients) return;
      _scrollController.animateTo(
        _scrollController.position.maxScrollExtent,
        duration: const Duration(milliseconds: 150),
        curve: Curves.easeOut,
      );
    });
  }

  void _openChat() {
    setState(() {
      _error = null;
      _turns.clear();
      _draftId = null;
      _donnees = null;
      _draftAnswers = {};
      _draftPhotos = [];
      _projet = null;
      _pendingChoice = null;
      _pendingPhotoRequest = null;
      _peutReessayer = false;
      _phase = _Phase.chat;
    });
    _sendToEngine([_Turn(role: 'user', text: 'Bonjour')], const []);
  }

  // "Saisie libre" — no AI conversation: the particulier fills the project
  // description, the city and an optional budget directly, then reuses the
  // exact same recap/expertise/publish flow as the "Offre IA" tab (gabarit
  // web : mode "manuel" de app/client/radar/new/page.jsx, launchExpertise()).
  void _startManual() {
    final description = _manualDescriptionController.text.trim();
    final ville = _manualVilleController.text.trim();
    if (description.isEmpty) {
      setState(() => _error = 'Décrivez les travaux à réaliser.');
      return;
    }
    if (ville.isEmpty) {
      setState(() => _error = messageLieuChantier);
      return;
    }
    setState(() {
      _error = null;
      _draftAnswers = {'intro': description};
      _remplirRecap(_draftAnswers);
      _metier = "Tout corps d'état";
      _addressController.text = ville;
      _budgetController.text = budgetDonne(_manualBudgetController.text);
    });
    // Comme le site (audit D8) : le formulaire part directement à l'analyse,
    // sans repasser par un récapitulatif qui redirait la même chose.
    _confirmRecap();
  }

  Future<void> _sendToEngine(
    List<_Turn> nextTurns,
    List<String> photosForThisTurn,
  ) async {
    setState(() {
      _sending = true;
      _error = null;
      _streamingText = '';
      _pendingPhotoRequest = null;
      _peutReessayer = false;
      _dernierEnvoi = (nextTurns, photosForThisTurn);
    });
    final repo = ref.read(marketplaceRepositoryProvider);
    final api = ref.read(kojiWebApiClientProvider);
    var liveText = '';
    var uiHandled = false;
    // L'ancien tour (terminé ou abandonné) est coupé sans l'attendre.
    unawaited(_sub?.cancel());
    _sub = null;
    try {
      _sub = repo
          .sendChatTurn(
        turns: nextTurns.map((t) => {'role': t.role, 'text': t.text}).toList(),
        conversationId: _conversationId,
        draftId: _draftId,
        photos: photosForThisTurn,
        prenom: api.accountFirstName,
        donnees: _donnees,
      )
          .listen(
        (event) {
          switch (event.event) {
            case 'draft':
              // Identifiant du brouillon dès le début du tour (audit A5) :
              // une erreur plus loin ne fait plus repartir de zéro.
              final id = event.data['draftId'];
              if (id is String && id.isNotEmpty) _draftId = id;
            case 'delta':
              liveText += (event.data['text'] as String?) ?? '';
              setState(() => _streamingText = liveText);
              _scrollToBottom();
            case 'choice':
              final ack = liveText.trim();
              final question = (event.data['question'] as String?) ?? '';
              setState(() {
                if (ack.isNotEmpty && !redondantAvecQuestion(ack, question)) {
                  _turns.add(_Turn(role: 'assistant', text: ack));
                }
                if (question.isNotEmpty) {
                  _turns.add(_Turn(role: 'assistant', text: question));
                }
                liveText = '';
                uiHandled = true;
                _streamingText = '';
                _pendingChoice = event.data;
              });
              _scrollToBottom();
            case 'photo-request':
              final ack = liveText.trim();
              setState(() {
                if (ack.isNotEmpty) {
                  _turns.add(_Turn(role: 'assistant', text: ack));
                }
                liveText = '';
                uiHandled = true;
                _streamingText = '';
                _pendingPhotoRequest = event.data;
              });
              _scrollToBottom();
            case 'done':
              final draftId = event.data['draftId'] as String?;
              final finished = event.data['finished'] == true;
              final donnees = event.data['donnees'];
              if (donnees is Map) _donnees = Map<String, dynamic>.from(donnees);
              final finalMessage = uiHandled
                  ? ''
                  : ((event.data['message'] as String?) ?? liveText).trim();
              setState(() {
                if (draftId != null && draftId.isNotEmpty) _draftId = draftId;
                if (event.data['projet'] is Map) {
                  _projet = Map<String, dynamic>.from(
                      event.data['projet'] as Map);
                }
                if (finalMessage.isNotEmpty) {
                  _turns.add(_Turn(role: 'assistant', text: finalMessage));
                }
                _streamingText = '';
              });
              _scrollToBottom();
              if (finished && donnees is Map) {
                _remplirRecapVisiteur();
              } else if (finished && draftId != null && draftId.isNotEmpty) {
                _loadDraftIntoRecap(draftId);
              }
            case 'error':
              final id = event.data['draftId'];
              final donneesErreur = event.data['donnees'];
              if (donneesErreur is Map) {
                _donnees = Map<String, dynamic>.from(donneesErreur);
              }
              setState(() {
                if (id is String && id.isNotEmpty) _draftId = id;
                // Ce qui était déjà écrit reste dans le fil.
                if (liveText.trim().isNotEmpty && !uiHandled) {
                  _turns.add(_Turn(role: 'assistant', text: liveText.trim()));
                }
                liveText = '';
                _streamingText = '';
                _error = (event.data['message'] as String?) ??
                    "L'assistant n'a pas pu répondre.";
                _peutReessayer = true;
              });
          }
        },
        onError: (err) {
          if (!mounted) return;
          setState(() {
            _error = messageErreurEnvoi(
                err, "L'assistant n'a pas pu répondre. Réessayez.");
            _sending = false;
            _peutReessayer = true;
          });
        },
        onDone: () {
          if (mounted) setState(() => _sending = false);
        },
      );
    } catch (err) {
      setState(() {
        _error = messageErreurEnvoi(
            err, "L'assistant n'a pas pu répondre. Réessayez.");
        _sending = false;
        _peutReessayer = true;
      });
    }
  }

  /// « Réessayer » : le dernier envoi repart tel quel (le message du
  /// particulier est déjà dans le fil).
  void _reessayer() {
    final envoi = _dernierEnvoi;
    if (envoi == null || _sending) return;
    _sendToEngine(envoi.$1, envoi.$2);
  }

  /// Proposition de Koji acceptée ou retirée depuis le panneau (F1).
  Future<void> _repondreProposition(String cle, String action) async {
    final visiteur = _donnees;
    if (visiteur != null) {
      // Visiteur : le champ change dans le brouillon gardé ici ; la
      // proposition quitte le panneau, le tour suivant relit le reste.
      final nouveau = appliquerPropositionVisiteur(visiteur, cle, action);
      if (nouveau == null) return;
      setState(() {
        _donnees = nouveau;
        final projet = _projet;
        if (projet != null) {
          _projet = {
            ...projet,
            'propositions': [
              for (final p in (projet['propositions'] as List? ?? const []))
                if (p is! Map || p['cle'] != cle) p,
            ],
          };
        }
      });
      return;
    }
    final draftId = _draftId;
    if (draftId == null || draftId.isEmpty || _sending || _propositionEnCours) {
      return;
    }
    setState(() => _propositionEnCours = true);
    try {
      final projet = await ref
          .read(marketplaceRepositoryProvider)
          .repondreProposition(draftId, cle, action);
      if (!mounted) return;
      setState(() {
        if (projet.isNotEmpty) _projet = projet;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = messageErreurEnvoi(
          err, "La proposition n'a pas pu être enregistrée. Réessayez."));
    } finally {
      if (mounted) setState(() => _propositionEnCours = false);
    }
  }

  void _answerText(String text) {
    final trimmed = text.trim();
    if (trimmed.isEmpty && _pendingPhotos.isEmpty) return;
    if (_sending) return;
    // Photo seule : le texte reste vide à l'écran ; le serveur le remplace
    // par « (photo jointe) » pour l'IA (audit A2).
    final userTurn = _Turn(role: 'user', text: trimmed, photos: _pendingPhotos);
    final nextTurns = [..._turns, userTurn];
    final photosForThisTurn = _pendingPhotos;
    setState(() {
      _turns.add(userTurn);
      _draftController.clear();
      _pendingChoice = null;
      _pendingPhotos = [];
    });
    _scrollToBottom();
    _sendToEngine(nextTurns, photosForThisTurn);
  }

  /// Trombone : appareil photo ou galerie (audit C5).
  Future<void> _menuPhoto() async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      backgroundColor: ClCharte.blanc,
      shape: const RoundedRectangleBorder(),
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined,
                  color: ClCharte.marine),
              title: Text('Prendre une photo', style: ClCharte.texte(15)),
              onTap: () => Navigator.pop(ctx, ImageSource.camera),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined,
                  color: ClCharte.marine),
              title: Text('Depuis la galerie', style: ClCharte.texte(15)),
              onTap: () => Navigator.pop(ctx, ImageSource.gallery),
            ),
          ],
        ),
      ),
    );
    if (source != null) await _pickPhoto(source);
  }

  Future<void> _pickPhoto(ImageSource source) async {
    try {
      final image = await ref.read(choisirPhotoProvider)(source);
      if (image == null) return;
      final bytes = await image.readAsBytes();
      final ext = image.path.toLowerCase();
      final mediaType = ext.endsWith('.png') ? 'image/png' : 'image/jpeg';
      final dataUrl = 'data:$mediaType;base64,${base64Encode(bytes)}';
      if (!mounted) return;
      setState(() {
        if (_pendingPhotos.length < 8) {
          _pendingPhotos = [..._pendingPhotos, dataUrl];
        }
      });
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'Impossible de sélectionner la photo.');
      }
    }
  }

  /// Visiteur : le récapitulatif à partir du brouillon gardé dans l'app
  /// (les photos sont celles envoyées pendant la conversation).
  void _remplirRecapVisiteur() {
    final data = Map<String, dynamic>.from(_donnees ?? const {});
    setState(() {
      _draftAnswers = data;
      _draftPhotos = const [];
      _remplirRecap(data);
      final metier = texteChamp(data['metier']);
      _metier = metier.isNotEmpty ? metier : "Tout corps d'état";
      _addressController.text = texteChamp(data['adresse']);
      _budgetController.text = budgetDonne(texteChamp(data['budget']));
      _phase = _Phase.recap;
    });
  }

  /// Sans session du site : « Recevoir les propositions » (prénom, e-mail,
  /// accord, code), puis vrai pour reprendre l'action. Vrai tout de suite
  /// quand la session est ouverte.
  Future<bool> _exigerCompte(String action) async {
    if (ref.read(kojiWebApiClientProvider).isLoggedIn) return true;
    final ok = await ref.read(demanderInscriptionProvider)(context, action);
    return ok && mounted;
  }

  bool _sessionRefusee(Object err) =>
      err is KojiWebApiException && err.statusCode == 401;

  Future<void> _loadDraftIntoRecap(String draftId) async {
    try {
      final draft =
          await ref.read(marketplaceRepositoryProvider).getChatDraft(draftId);
      final brut = draft['data'];
      final data = brut is Map ? Map<String, dynamic>.from(brut) : <String, dynamic>{};
      if (!mounted) return;
      setState(() {
        _draftId = draftId;
        _draftAnswers = data;
        _draftPhotos = photosFusionnees(data['photos'], const []);
        _remplirRecap(data);
        final metier = texteChamp(data['metier']);
        _metier = metier.isNotEmpty ? metier : "Tout corps d'état";
        // L'assistant ne recueille que la ville et le code postal.
        _addressController.text = texteChamp(data['adresse']);
        _budgetController.text = budgetDonne(texteChamp(data['budget']));
        _phase = _Phase.recap;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _error = err is KojiWebApiException
            ? err.message
            : 'Impossible de charger votre projet. Réessayez depuis le chat.';
      });
    }
  }

  Future<void> _confirmRecap() async {
    setState(() {
      _geocoding = true;
      _error = null;
    });
    final geocoded =
        await ref.read(villeChantierGeocodeurProvider)(_addressController.text);
    if (!mounted) return;
    if (!geocoded.lieuValide) {
      setState(() {
        _geocoding = false;
        _error = messageLieuChantier;
      });
      return;
    }
    setState(() {
      _address = geocoded;
      // Le particulier relit la commune retenue (« 69003 Lyon 3e… »).
      _addressController.text = geocoded.villeAffichee;
    });
    // Le bouton tourne jusqu'à la fin de l'expertise, pas seulement pendant
    // la recherche de l'adresse : pas de second envoi par impatience.
    await _launchExpertise();
    if (mounted) setState(() => _geocoding = false);
  }

  Future<void> _launchExpertise({bool apresInscription = false}) async {
    setState(() => _error = null);
    if (!await _exigerCompte("lancer l'analyse de votre projet")) return;
    try {
      // Les photos partent une seule fois, à part (audit A6), y compris
      // celles d'un brouillon repris (A7).
      // Une relance remplace l'analyse précédente (audit D5).
      final result = await ref.read(marketplaceRepositoryProvider).launchExpertise(
          answers: _reponsesRecap(),
          photos: _photosProjet,
          remplace: _expertise?['expertiseId'] as String?);
      if (!mounted) return;
      setState(() {
        _expertise = result;
        _selectedConseils.clear();
        _consentement = false;
        _phase = _Phase.result;
      });
    } catch (err) {
      if (!mounted) return;
      // Session expirée entre-temps : l'inscription, puis l'analyse repart.
      if (_sessionRefusee(err) && !apresInscription &&
          await ref.read(demanderInscriptionProvider)(
              context, "lancer l'analyse de votre projet") &&
          mounted) {
        return _launchExpertise(apresInscription: true);
      }
      if (!mounted) return;
      setState(() {
        _error = messageErreurEnvoi(err, "L'expertise n'a pas pu se terminer.");
      });
    }
  }

  Future<void> _publish({bool apresInscription = false}) async {
    if (_expertise == null || !(_address?.lieuValide ?? false)) {
      setState(() => _error = messageLieuChantier);
      return;
    }
    if (!await _exigerCompte('recevoir les propositions')) return;
    setState(() {
      _publishing = true;
      _error = null;
    });
    try {
      await ref.read(marketplaceRepositoryProvider).publishOffer(
            expertiseId: _expertise!['expertiseId'] as String,
            conseilsSelectionnes: _selectedConseils.toList(),
            description: (_expertise!['description'] as String?) ?? '',
            metier: (_expertise!['metier'] as String?) ?? '',
            // Ville et code postal seulement : l'adresse exacte est demandée
            // quand le particulier confirme une visite.
            address: '',
            city: _address!.city,
            postalCode: _address!.postalCode,
            lat: _address!.lat,
            lon: _address!.lon,
            budget: budgetDonne(_budgetController.text),
            photos: _photosProjet,
            conversationId: _conversationId,
            consentement: _consentement,
            details: _reponsesRecap(),
            draftId: _draftId,
          );
      if (!mounted) return;
      // « Vos projets » sera relu ; d'abord la confirmation (audit D7).
      ref.invalidate(marketplaceOffersProvider);
      ref.invalidate(clientProjetsProvider);
      setState(() {
        _publishing = false;
        _phase = _Phase.publie;
      });
    } catch (err) {
      if (!mounted) return;
      if (_sessionRefusee(err) && !apresInscription) {
        setState(() => _publishing = false);
        if (await ref.read(demanderInscriptionProvider)(
                context, 'recevoir les propositions') &&
            mounted) {
          return _publish(apresInscription: true);
        }
        return;
      }
      setState(() {
        _error = messageErreurEnvoi(err, 'Erreur lors de la publication.');
        _publishing = false;
      });
    }
  }

  Future<void> _ouvrirPage(String chemin) async {
    try {
      await launchUrl(Uri.parse('${KojiWebApiConfig.baseUrl}$chemin'),
          mode: LaunchMode.externalApplication);
    } catch (_) {/* le lien reste lisible à l'écran */}
  }

  void _quitter() {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/client-home');
    }
  }

  @override
  Widget build(BuildContext context) {
    return switch (_phase) {
      _Phase.hero => _buildHero(context),
      _Phase.chat => _buildChat(context),
      _Phase.recap => _buildRecap(context),
      _Phase.result => _buildResult(context),
      _Phase.publie => _buildPublie(context),
    };
  }

  /// Confirmation de la publication (audit D7), puis « Vos projets ».
  Widget _buildPublie(BuildContext context) {
    return ClEcran(
      titre: 'Demande publiée',
      sousTitre: 'Publier un chantier',
      onRetour: () => context.go('/client-home'),
      corps: ClCorps(
        children: [
          const ClTitre('Votre demande est publiée'),
          Text(
            'Les entreprises de votre secteur la reçoivent maintenant. Vous '
            'êtes prévenu dans Koji dès la première proposition.',
            style: ClCharte.texte(14, hauteur: 1.45),
          ),
          ClBouton('Voir mes projets',
              onPressed: () => context.go('/client-home')),
        ],
      ),
    );
  }

  /// Accueil de « Publier un chantier », comme la page du site
  /// (app/client/radar/new) : deux façons de décrire le projet, puis
  /// l'assistant ou le formulaire. Aucun chiffrage promis (revue du 30 nov.).
  Widget _buildHero(BuildContext context) {
    Widget choix(_Mode m, String titre, String detail, String icone) {
      final actif = _mode == m;
      return Semantics(
        selected: actif,
        child: Material(
          color: actif ? ClCharte.sable : ClCharte.blanc,
          child: InkWell(
            onTap: () => setState(() {
              _mode = m;
              _error = null;
            }),
            child: Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                border: Border.all(color: actif ? ClCharte.marine : ClCharte.ligne),
              ),
              child: Row(
                children: [
                  KojiIcon(icone, size: 20, color: ClCharte.marine),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(titre, style: ClCharte.texte(14, graisse: FontWeight.w700)),
                        Text(detail, style: ClCharte.texte(12, couleur: ClCharte.gris)),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    return ClEcran(
      titre: 'Publier un chantier',
      sousTitre: "avec l'assistant Koji ou vous-même",
      onRetour: _quitter,
      corps: ClCorps(
        children: [
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text("Avec l'assistant Koji, ou en remplissant vous-même.",
                  style: ClCharte.texte(12, couleur: ClCharte.gris)),
              const SizedBox(height: 4),
              const ClTitre('Publier un chantier'),
            ],
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              choix(_Mode.ia, "Avec l'assistant Koji",
                  'Description + photos, puis quelques questions', KojiIcons.sparkle),
              const SizedBox(height: 6),
              choix(_Mode.manuel, 'Je remplis moi-même',
                  'Un formulaire à remplir vous-même', KojiIcons.devis),
            ],
          ),
          if (_mode == _Mode.ia)
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: ClCharte.blanc,
                border: Border.all(color: ClCharte.ligne),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text.rich(
                    TextSpan(children: [
                      const TextSpan(text: 'Votre projet, '),
                      TextSpan(
                        text: 'simplement.',
                        style: ClCharte.titre(22).copyWith(fontStyle: FontStyle.italic),
                      ),
                    ]),
                    style: ClCharte.titre(22),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    "Décrivez vos travaux, l'assistant Koji vous pose quelques"
                    ' questions, puis votre demande part aux artisans près de'
                    ' chez vous.',
                    style: ClCharte.texte(14, hauteur: 1.45),
                  ),
                  const SizedBox(height: 14),
                  ClBouton('Démarrer mon projet', onPressed: _openChat),
                  const SizedBox(height: 8),
                  Text("C'est gratuit, et c'est vous qui choisissez votre artisan.",
                      style: ClCharte.texte(12, couleur: ClCharte.gris)),
                ],
              ),
            )
          else
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: ClCharte.blanc,
                border: Border.all(color: ClCharte.ligne),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  ClChamp(
                    label: 'Description des travaux',
                    controller: _manualDescriptionController,
                    hint: 'Ex : rénovation complète de salle de bain…',
                    maxLines: 4,
                  ),
                  const SizedBox(height: 12),
                  ..._champsLieuBudget(_manualVilleController,
                      _manualBudgetController),
                  const SizedBox(height: 14),
                  ClBouton('Continuer',
                      charge: _geocoding, onPressed: _startManual),
                ],
              ),
            ),
          if (_error != null) ClInfo(_error!),
        ],
      ),
    );
  }

  /// Panneau compact « Votre projet se remplit au fil de vos réponses »
  /// (maquette PRO-13.5, bandeau sur téléphone) : se déplie au toucher.
  Widget _panneauProjet() {
    final lignes = lignesProjet(_projet);
    final propositions = propositionsProjet(_projet);
    return Container(
      decoration: const BoxDecoration(
        color: ClCharte.sable,
        border: Border(top: BorderSide(color: ClCharte.ligne)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            button: true,
            expanded: _projetOuvert,
            child: InkWell(
              onTap: () => setState(() => _projetOuvert = !_projetOuvert),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('Votre projet se remplit au fil de vos réponses',
                              style: ClCharte.texte(13,
                                  graisse: FontWeight.w700)),
                          // Toujours visible, panneau fermé compris (audit E1).
                          Text('Votre projet est gardé si vous quittez.',
                              style:
                                  ClCharte.texte(11, couleur: ClCharte.gris)),
                          if (propositions.isNotEmpty)
                            Text(
                                propositions.length == 1
                                    ? '1 proposition de Koji à valider'
                                    : '${propositions.length} propositions de Koji à valider',
                                style: ClCharte.texte(11,
                                    graisse: FontWeight.w700)),
                        ],
                      ),
                    ),
                    Icon(_projetOuvert ? Icons.expand_more : Icons.expand_less,
                        color: ClCharte.marine, size: 20),
                  ],
                ),
              ),
            ),
          ),
          if (_projetOuvert)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (final (libelle, valeur) in lignes.take(2))
                    ClLigne(libelle, valeur),
                  // Propositions de Koji (hypothèses), marquées comme
                  // telles, à accepter ou retirer (maquette PRO-13.5).
                  for (final p in propositions) _proposition(p),
                  for (final (libelle, valeur) in lignes.skip(2))
                    ClLigne(libelle, valeur),
                ],
              ),
            ),
        ],
      ),
    );
  }

  /// Une proposition de Koji dans le panneau : valeur, « proposée par
  /// Koji », Accepter / Retirer.
  Widget _proposition(PropositionKoji p) {
    final actif = !_sending && !_propositionEnCours;
    return Container(
      margin: const EdgeInsets.symmetric(vertical: 4),
      padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
      decoration: BoxDecoration(
        color: ClCharte.riz,
        border: Border.all(color: ClCharte.marine),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text.rich(
            TextSpan(children: [
              TextSpan(
                  text: '${p.libelle} ',
                  style: ClCharte.texte(13, graisse: FontWeight.w700)),
              TextSpan(text: p.valeur, style: ClCharte.texte(13)),
              TextSpan(
                  text: ' · proposée par Koji',
                  style: ClCharte.texte(12, couleur: ClCharte.gris)),
            ]),
          ),
          const SizedBox(height: 4),
          Wrap(
            spacing: 16,
            children: [
              Semantics(
                label: 'Accepter la proposition de Koji : ${p.libelle}',
                excludeSemantics: true,
                button: true,
                child: ClLien('Accepter',
                    onTap: actif
                        ? () => _repondreProposition(p.cle, 'accepter')
                        : () {}),
              ),
              Semantics(
                label: 'Retirer la proposition de Koji : ${p.libelle}',
                excludeSemantics: true,
                button: true,
                child: ClLien('Retirer',
                    onTap: actif
                        ? () => _repondreProposition(p.cle, 'retirer')
                        : () {}),
              ),
            ],
          ),
        ],
      ),
    );
  }

  /// « Étape N sur 6 » (maquette PRO-13.5, audit F3), calculée par le
  /// serveur (`projet.etape`).
  Widget _progression() {
    final e = etapeProjet(_projet);
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Étape ${e.numero} sur ${e.total} · ${e.libelle}',
              style: ClCharte.texte(12, couleur: ClCharte.gris)),
          const SizedBox(height: 6),
          ExcludeSemantics(
            child: LinearProgressIndicator(
              value: e.numero / e.total,
              minHeight: 3,
              backgroundColor: ClCharte.ligne,
              color: ClCharte.marine,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildChat(BuildContext context) {
    final demandePhoto = _pendingPhotoRequest != null && _pendingPhotos.isEmpty;
    return Scaffold(
      backgroundColor: ClCharte.riz,
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Transparence IA (maquette PRO-18, AI Act art. 50, audit F2).
          ClBarre(
            titre: 'Assistant Koji',
            sousTitre:
                'Assistant IA · peut se tromper, vous relisez tout avant de publier',
            onRetour: _quitter,
          ),
          _progression(),
          Expanded(
            child: ListView(
              controller: _scrollController,
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
              children: [
                for (final turn in _turns) _ChatBubble(turn: turn),
                if (_streamingText.isNotEmpty)
                  _ChatBubble(
                    turn: _Turn(role: 'assistant', text: _streamingText),
                  ),
                // « Koji met à jour votre projet » (maquette PRO-13.5, F4).
                if (_sending && _streamingText.isEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Row(
                      children: [
                        const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(
                              strokeWidth: 2, color: ClCharte.marine),
                        ),
                        const SizedBox(width: 8),
                        Text('Koji met à jour votre projet',
                            style: ClCharte.texte(12, couleur: ClCharte.gris)),
                      ],
                    ),
                  ),
                if (_pendingChoice != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: MarketplaceChoiceList(
                      question: '',
                      options: [
                        for (final o in (_pendingChoice!['options'] as List?) ?? const [])
                          texteChamp(o),
                      ],
                      multiple: _pendingChoice!['multiple'] == true,
                      allowUnknown: _pendingChoice!['allowUnknown'] != false,
                      allowOther: _pendingChoice!['allowOther'] != false,
                      disabled: _sending,
                      onSubmit: _answerText,
                    ),
                  ),
                if (demandePhoto) ...[
                  const SizedBox(height: 8),
                  ClInfo('Une photo aiderait : '
                      '${texteChamp(_pendingPhotoRequest!['sujet']).isNotEmpty ? texteChamp(_pendingPhotoRequest!['sujet']) : "l'état actuel"}'
                      '. Ajoutez-la avec le trombone ci-dessous, ou répondez '
                      "en texte si vous n'en avez pas."),
                  const SizedBox(height: 6),
                  ClBouton(
                    'Continuer sans photo',
                    secondaire: true,
                    onPressed: _sending
                        ? null
                        : () => _answerText(
                            "Je n'ai pas de photo pour l'instant, continuons."),
                  ),
                ],
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: ClInfo(_error!),
                  ),
                // Le dernier envoi repart tel quel (audit B13).
                if (_error != null && _peutReessayer && !_sending)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: ClBouton('Réessayer',
                        secondaire: true, onPressed: _reessayer),
                  ),
              ],
            ),
          ),
          if (_pendingPhotos.isNotEmpty)
            SizedBox(
              height: 76,
              child: ListView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
                children: [
                  for (final (i, photo) in _pendingPhotos.indexed)
                    Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: Stack(
                        children: [
                          SizedBox(
                              width: 68, height: 68, child: _ImageDonnee(photo)),
                          Positioned(
                            top: 0,
                            right: 0,
                            child: Semantics(
                              button: true,
                              label: 'Retirer la photo ${i + 1}',
                              excludeSemantics: true,
                              child: GestureDetector(
                                onTap: () => setState(() => _pendingPhotos = [
                                      for (final (j, x) in _pendingPhotos.indexed)
                                        if (j != i) x,
                                    ]),
                                child: Container(
                                  color: ClCharte.blanc,
                                  padding: const EdgeInsets.all(2),
                                  child: const Icon(Icons.close,
                                      size: 16, color: ClCharte.marine),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          _panneauProjet(),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(6, 6, 10, 10),
              child: Row(
                children: [
                  IconButton(
                    onPressed: _sending || _pendingPhotos.length >= 8
                        ? null
                        : _menuPhoto,
                    tooltip: 'Ajouter une photo',
                    icon: const Icon(Icons.attach_file, color: ClCharte.marine),
                  ),
                  // Champ à la charte Client (audit F5). La dictée passe par
                  // le micro du clavier du téléphone (F7).
                  Expanded(
                    child: Container(
                      decoration: BoxDecoration(
                        color: ClCharte.blanc,
                        border: Border.all(color: ClCharte.marine),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: _draftController,
                              minLines: 1,
                              maxLines: 4,
                              textInputAction: TextInputAction.send,
                              onSubmitted: _sending ? null : _answerText,
                              cursorColor: ClCharte.marine,
                              style: ClCharte.texte(14),
                              decoration: InputDecoration(
                                isDense: true,
                                filled: false,
                                hintText: _pendingChoice != null
                                    ? 'Écrivez votre réponse, ou choisissez ci-dessus'
                                    : 'Écrivez ou dictez votre réponse…',
                                hintStyle: ClCharte.texte(14,
                                    couleur: ClCharte.gris),
                                contentPadding:
                                    const EdgeInsets.fromLTRB(12, 11, 4, 11),
                                border: InputBorder.none,
                                enabledBorder: InputBorder.none,
                                focusedBorder: InputBorder.none,
                              ),
                            ),
                          ),
                          IconButton(
                            onPressed: _sending
                                ? null
                                : () => _answerText(_draftController.text),
                            tooltip: 'Envoyer',
                            icon: const KojiIcon(KojiIcons.send,
                                size: 18, color: ClCharte.marine),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Retour depuis le récapitulatif : la saisie libre revient à son
  /// formulaire (le texte est gardé), sinon on quitte la publication.
  void _quitterRecap() {
    if (_mode == _Mode.manuel) {
      setState(() {
        _phase = _Phase.hero;
        _error = null;
      });
      return;
    }
    _quitter();
  }

  /// « Ville du chantier » et « Budget (facultatif) » (maquette PRO-13.5),
  /// dans le formulaire « Je remplis moi-même » comme au récapitulatif.
  List<Widget> _champsLieuBudget(
    TextEditingController ville,
    TextEditingController budget, {
    ValueChanged<String>? onVilleChanged,
  }) =>
      [
        ClChamp(
          label: 'Ville du chantier',
          controller: ville,
          hint: 'ex. 69003 Lyon',
          textInputAction: TextInputAction.next,
          onChanged: onVilleChanged,
        ),
        const ClNote("L'adresse exacte n'est demandée qu'au moment où vous "
            'confirmez une visite avec une entreprise.'),
        const SizedBox(height: 12),
        ClChamp(
          label: 'Budget (facultatif)',
          controller: budget,
          hint: 'ex. 5 000 à 10 000 €',
          textInputAction: TextInputAction.done,
        ),
      ];

  /// Récapitulatif : tout ce que l'assistant a retenu, modifiable (audit
  /// D1), et la ville, avant l'analyse. Ce qui est corrigé ici part aux
  /// entreprises (A1). L'accord et la publication viennent à l'écran
  /// suivant (« Votre projet est prêt »), comme sur le site. Aucun prix ici.
  Widget _buildRecap(BuildContext context) {
    final pieces = [for (final p in _pieces) p.label.text.trim()];
    final sousTitre = <String>{_metier.trim(), ...pieces}
        .where((t) => t.isNotEmpty)
        .join(' · ');
    final pret = _addressController.text.trim().isNotEmpty;
    final photos = _photosProjet;

    return Scaffold(
      backgroundColor: ClCharte.riz,
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ClBarre(
            titre: 'Votre projet',
            sousTitre: sousTitre,
            onRetour: _quitterRecap,
          ),
          Expanded(
            child: SafeArea(
              top: false,
              child: ClCorps(
                children: [
                  Text('Modifiez directement ce qui ne convient pas avant de '
                      'publier.',
                      style: ClCharte.texte(13, couleur: ClCharte.gris)),
                  ClLigne('Métier', _metier),
                  for (final champ in champsProjet)
                    if (_champs[champ.cle] != null)
                      ClChamp(
                        label: champ.libelle,
                        controller: _champs[champ.cle]!,
                        maxLines: champ.lignes,
                      ),
                  // « Ajouts de dernière minute » : relus et modifiables avant
                  // de partir aux entreprises (audit D1), comme le site.
                  if (_complements.isNotEmpty) ...[
                    const ClSection('Ajouts de dernière minute'),
                    for (final (i, (item, precision)) in _complements.indexed)
                      Column(
                        key: ObjectKey(item),
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          ClChamp(label: 'Ajout ${i + 1}', controller: item),
                          const SizedBox(height: 6),
                          ClChamp(
                              label: 'Précision (surface, quantité…)',
                              controller: precision),
                          Align(
                            alignment: Alignment.centerRight,
                            child: ClLien("Retirer l'ajout ${i + 1}",
                                onTap: () => _retirerComplement(i)),
                          ),
                        ],
                      ),
                  ],
                  if (_pieces.isNotEmpty) ...[
                    const ClSection('Pièces détaillées'),
                    for (final (i, p) in _pieces.indexed)
                      Column(
                        key: ObjectKey(p),
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          ClChamp(
                              label: 'Pièce ${i + 1}',
                              controller: p.label,
                              onChanged: (_) => setState(() {})),
                          if (p.metiers.isNotEmpty)
                            Text(p.metiers.join(', '),
                                style: ClCharte.texte(12,
                                    couleur: ClCharte.gris)),
                          const SizedBox(height: 6),
                          ClChamp(
                              label: 'Travaux pour cette pièce',
                              controller: p.resume,
                              maxLines: 2),
                          Align(
                            alignment: Alignment.centerRight,
                            child: ClLien('Retirer la pièce ${i + 1}',
                                onTap: () => _retirerPiece(i)),
                          ),
                        ],
                      ),
                  ],
                  ClLigne(
                      'Photos',
                      photos.isEmpty
                          ? 'Aucune'
                          : '${photos.length} photo${photos.length > 1 ? 's' : ''} '
                              'ajoutée${photos.length > 1 ? 's' : ''}'),
                  // Vignettes retirables, comme le site (audit C6).
                  if (photos.isNotEmpty)
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        for (final (i, photo) in photos.indexed)
                          _Vignette(
                            photo: photo,
                            libelle: 'Retirer la photo ${i + 1} du projet',
                            onRetirer: () =>
                                setState(() => _photosRetirees.add(photo)),
                          ),
                      ],
                    ),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: _champsLieuBudget(
                        _addressController, _budgetController,
                        onVilleChanged: (_) => setState(() {})),
                  ),
                  if (_error != null) ClInfo(_error!),
                  ClBouton(
                    'Continuer',
                    charge: _geocoding,
                    onPressed: pret ? _confirmRecap : null,
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Résultat de l'expertise, à la charte Client : description, lots,
  /// conseils à cocher. Pas de durée estimée (audit D4) ni de prix. La
  /// publication ramène à « Vos projets ».
  Widget _buildResult(BuildContext context) {
    final expertise = _expertise!;
    final conseils = [
      for (final c in (expertise['conseils'] as List?) ?? const [])
        if (c is Map) Map<String, dynamic>.from(c),
    ];
    final lots = [
      for (final l in (expertise['breakdown'] as List?) ?? const [])
        if (l is Map && texteChamp(l['room']).isNotEmpty) texteChamp(l['room']),
    ];

    return Scaffold(
      backgroundColor: ClCharte.riz,
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ClBarre(
            titre: 'Votre projet est prêt',
            sousTitre: texteChamp(expertise['metier']),
            onRetour: () => setState(() {
              _phase = _mode == _Mode.manuel ? _Phase.hero : _Phase.recap;
              _error = null;
            }),
          ),
          Expanded(
            child: SafeArea(
              top: false,
              child: ClCorps(
                children: [
                  Text(
                    texteChamp(expertise['description']).isNotEmpty
                        ? texteChamp(expertise['description'])
                        : 'Votre chantier',
                    style: ClCharte.texte(15, hauteur: 1.4),
                  ),
                  if (lots.isNotEmpty) ClLigne('Travaux prévus', lots.join(', ')),
                  if (_address != null)
                    ClLigne('Ville du chantier', _address!.villeAffichee),
                  if (budgetDonne(_budgetController.text).isNotEmpty)
                    ClLigne('Budget indiqué', budgetDonne(_budgetController.text)),
                  if (conseils.isNotEmpty)
                    Container(
                      padding: const EdgeInsets.fromLTRB(12, 12, 12, 6),
                      decoration: BoxDecoration(
                        color: ClCharte.blanc,
                        border: Border.all(color: ClCharte.ligne),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text('Conseils pour réduire le coût',
                              style: ClCharte.texte(15,
                                  graisse: FontWeight.w700)),
                          const SizedBox(height: 4),
                          for (final c in conseils)
                            ClCase(
                              cochee: _selectedConseils.contains(c['id']),
                              onChanged: (_) => setState(() {
                                final id = '${c['id']}';
                                if (_selectedConseils.contains(id)) {
                                  _selectedConseils.remove(id);
                                } else {
                                  _selectedConseils.add(id);
                                }
                              }),
                              label: texteChamp(c['label']),
                              // Pas de pourcentage d'économie : il venait de
                              // l'IA, sans base réelle (revue du 30 nov.).
                            ),
                        ],
                      ),
                    ),
                  // La maquette place ici un « prix recommandé Koji » : non
                  // repris (décision du 10 nov., aucun prix calculé par Koji
                  // côté particulier).
                  const ClInfo('Chaque entreprise intéressée vous propose son '
                      'prix, établi avec ses propres tarifs.'),
                  Text(
                    "Votre numéro n'est donné qu'à l'entreprise avec qui vous "
                    'prenez rendez-vous.',
                    style: ClCharte.texte(14, hauteur: 1.4),
                  ),
                  // Accord jamais pré-coché (maquette CLI-01), avec les liens
                  // vers les deux pages (audit D6).
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      ClCase(
                        cochee: _consentement,
                        onChanged: _publishing
                            ? null
                            : (v) => setState(() => _consentement = v),
                        label: "J'accepte les conditions et j'ai lu la "
                            'politique de confidentialité',
                      ),
                      Padding(
                        padding: const EdgeInsets.only(left: 30),
                        child: Wrap(
                          spacing: 14,
                          children: [
                            ClLien('Lire les conditions',
                                onTap: () => _ouvrirPage(ConditionsSite
                                    .courantes.lienConditions)),
                            ClLien('Lire la politique de confidentialité',
                                onTap: () => _ouvrirPage(ConditionsSite
                                    .courantes.lienConfidentialite)),
                          ],
                        ),
                      ),
                    ],
                  ),
                  if (_error != null) ClInfo(_error!),
                  ClBouton(
                    'Publier mon projet',
                    charge: _publishing,
                    onPressed: _consentement ? _publish : null,
                  ),
                  // « Modifier ma demande » : retour au récapitulatif, rien
                  // n'est effacé (audit A8).
                  Center(
                    child: Wrap(
                      spacing: 18,
                      children: [
                        ClLien('Modifier ma demande',
                            onTap: () => setState(() {
                                  // La saisie libre revient à son formulaire.
                                  _phase = _mode == _Mode.manuel
                                      ? _Phase.hero
                                      : _Phase.recap;
                                  _error = null;
                                })),
                        // Comme le site (audit F6) ; l'analyse précédente
                        // est remplacée (D5).
                        ClLien("Relancer l'analyse",
                            onTap: _publishing ? () {} : _launchExpertise),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Avant une question à choix, l'accusé de réception qui redit la même
/// question n'est pas affiché (même règle que looksRedundantWithPrompt du
/// site, audit C2).
bool redondantAvecQuestion(String ack, String question) {
  if (ack.isEmpty || question.isEmpty) return false;
  Set<String> mots(String s) {
    const accents = {'à': 'a', 'â': 'a', 'ç': 'c', 'é': 'e', 'è': 'e', 'ê': 'e', 'ë': 'e', 'î': 'i', 'ï': 'i', 'ô': 'o', 'ù': 'u', 'û': 'u', 'ü': 'u'};
    final bas = s.toLowerCase().split('').map((c) => accents[c] ?? c).join();
    return bas
        .split(RegExp(r'[^a-z0-9]+'))
        .where((w) => w.length > 3)
        .toSet();
  }

  final a = mots(ack);
  final q = mots(question);
  if (a.isEmpty || q.isEmpty) return false;
  final communs = a.where(q.contains).length;
  return communs / (a.length < q.length ? a.length : q.length) >= 0.6;
}

/// Vignette retirable du récapitulatif (audit C6).
class _Vignette extends StatelessWidget {
  const _Vignette(
      {required this.photo, required this.libelle, required this.onRetirer});
  final String photo;
  final String libelle;
  final VoidCallback onRetirer;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 72,
      height: 72,
      child: Stack(
        fit: StackFit.expand,
        children: [
          _ImageDonnee(photo),
          Positioned(
            top: 0,
            right: 0,
            child: Semantics(
              button: true,
              label: libelle,
              excludeSemantics: true,
              child: GestureDetector(
                onTap: onRetirer,
                child: Container(
                  color: ClCharte.blanc,
                  padding: const EdgeInsets.all(2),
                  child: const Icon(Icons.close,
                      size: 16, color: ClCharte.marine),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Photo jointe (data URL) en vignette.
class _ImageDonnee extends StatelessWidget {
  const _ImageDonnee(this.dataUrl);
  final String dataUrl;

  @override
  Widget build(BuildContext context) {
    Widget vide() => const ColoredBox(color: ClCharte.ligne);
    try {
      return Image.memory(UriData.parse(dataUrl).contentAsBytes(),
          fit: BoxFit.cover, errorBuilder: (_, __, ___) => vide());
    } catch (_) {
      return vide();
    }
  }
}

class _ChatBubble extends StatelessWidget {
  const _ChatBubble({required this.turn});
  final _Turn turn;

  @override
  Widget build(BuildContext context) {
    final isUser = turn.role == 'user';
    // Bulles à la charte Client (`.cl-bub`, audit F5) : marine envoyée,
    // blanche reçue.
    final bubble = Semantics(
      label: isUser ? 'Vous' : 'Koji',
      child: Container(
        margin: const EdgeInsets.only(bottom: 10),
        constraints: const BoxConstraints(maxWidth: 280),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: isUser ? ClCharte.marine : ClCharte.blanc,
          border: isUser ? null : Border.all(color: ClCharte.ligne),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            // Photos dans la bulle, comme sur le site (audit C5).
            if (turn.photos.isNotEmpty)
              Wrap(
                spacing: 4,
                runSpacing: 4,
                children: [
                  for (final photo in turn.photos)
                    SizedBox(width: 72, height: 72, child: _ImageDonnee(photo)),
                ],
              ),
            if (turn.photos.isNotEmpty && turn.text.isNotEmpty)
              const SizedBox(height: 6),
            if (turn.text.isNotEmpty)
              Text(
                turn.text,
                style: ClCharte.texte(14,
                    couleur: isUser ? ClCharte.blanc : ClCharte.marine,
                    hauteur: 1.45),
              ),
          ],
        ),
      ),
    );
    if (isUser) return Align(alignment: Alignment.centerRight, child: bubble);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 28,
            height: 28,
            margin: const EdgeInsets.only(top: 2),
            decoration: const BoxDecoration(
              color: ClCharte.marine,
              shape: BoxShape.circle,
            ),
            alignment: Alignment.center,
            child: const KojiIcon(KojiIcons.sparkle,
                size: 13, color: KojiColors.gold),
          ),
          const SizedBox(width: 8),
          Flexible(child: bubble),
        ],
      ),
    );
  }
}
