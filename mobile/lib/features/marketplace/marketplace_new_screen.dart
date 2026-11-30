import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_chantier_widgets.dart' show ClNote;
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_icons.dart';
import 'package:koji/design/koji_tokens.dart';
import 'package:koji/design/koji_widgets.dart';
import 'package:koji/features/marketplace/marketplace_address.dart';
import 'package:koji/features/marketplace/marketplace_choice_list.dart';
import 'package:koji/features/marketplace/providers/marketplace_providers.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

enum _Phase { hero, chat, recap, result }

enum _Mode { ia, manuel }

class _Turn {
  _Turn({required this.role, required this.text, this.photos = const []});
  final String role; // 'user' | 'assistant'
  final String text;
  final List<String> photos;
}

/// AI publishing assistant + manual form. The IA mode implements the
/// conversational flow from app/client/radar/new-chat/page.jsx (SSE-driven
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
  final List<_Turn> _turns = [];
  String _streamingText = '';
  Map<String, dynamic>? _pendingChoice;
  Map<String, dynamic>? _pendingPhotoRequest;
  List<String> _pendingPhotos = [];
  bool _sending = false;
  String? _error;
  StreamSubscription<SseEvent>? _sub;

  // Recap (set once the assistant calls terminer_collecte).
  Map<String, dynamic> _draftAnswers = {};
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
      WidgetsBinding.instance.addPostFrameCallback((_) {
        // Même message que le site : l'assistant reprend le brouillon.
        if (mounted) {
          _sendToEngine([
            _Turn(
                role: 'user',
                text: "Bonjour, je reprends ma demande là où je l'avais "
                    'laissée.'),
          ], const []);
        }
      });
    }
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
    super.dispose();
  }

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
      _draftAnswers = {};
      _pendingChoice = null;
      _pendingPhotoRequest = null;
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
      _metier = "Tout corps d'état";
      _addressController.text = ville;
      _budgetController.text = budgetDonne(_manualBudgetController.text);
      _phase = _Phase.recap;
    });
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
    });
    final repo = ref.read(marketplaceRepositoryProvider);
    final api = ref.read(kojiWebApiClientProvider);
    var liveText = '';
    var uiHandled = false;
    await _sub?.cancel();
    try {
      _sub = repo
          .sendChatTurn(
        turns: nextTurns.map((t) => {'role': t.role, 'text': t.text}).toList(),
        conversationId: _conversationId,
        draftId: _draftId,
        photos: photosForThisTurn,
        prenom: api.accountFirstName,
      )
          .listen(
        (event) {
          switch (event.event) {
            case 'delta':
              liveText += (event.data['text'] as String?) ?? '';
              setState(() => _streamingText = liveText);
              _scrollToBottom();
            case 'choice':
              final ack = liveText.trim();
              final question = (event.data['question'] as String?) ?? '';
              setState(() {
                if (ack.isNotEmpty) {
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
              final finalMessage = uiHandled
                  ? ''
                  : ((event.data['message'] as String?) ?? liveText).trim();
              setState(() {
                _draftId = draftId;
                if (finalMessage.isNotEmpty) {
                  _turns.add(_Turn(role: 'assistant', text: finalMessage));
                }
                _streamingText = '';
              });
              _scrollToBottom();
              if (finished && draftId != null) {
                _loadDraftIntoRecap(draftId);
              }
            case 'error':
              setState(() {
                _error = (event.data['message'] as String?) ??
                    "L'assistant n'a pas pu répondre.";
              });
          }
        },
        onError: (err) {
          setState(() {
            _error = err is KojiWebApiException
                ? err.message
                : "L'assistant n'a pas pu répondre. Réessayez.";
            _sending = false;
          });
        },
        onDone: () {
          if (mounted) setState(() => _sending = false);
        },
      );
    } catch (err) {
      setState(() {
        _error = err is KojiWebApiException
            ? err.message
            : "L'assistant n'a pas pu répondre. Réessayez.";
        _sending = false;
      });
    }
  }

  void _answerText(String text) {
    final trimmed = text.trim();
    if (trimmed.isEmpty && _pendingPhotos.isEmpty) return;
    if (_sending) return;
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

  Future<void> _pickPhoto() async {
    try {
      final picker = ImagePicker();
      final image = await picker.pickImage(
        source: ImageSource.gallery,
        imageQuality: 70,
      );
      if (image == null) return;
      final bytes = await image.readAsBytes();
      final ext = image.path.toLowerCase();
      final mediaType = ext.endsWith('.png') ? 'image/png' : 'image/jpeg';
      final dataUrl = 'data:$mediaType;base64,${base64Encode(bytes)}';
      setState(() {
        if (_pendingPhotos.length < 8) _pendingPhotos.add(dataUrl);
      });
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'Impossible de sélectionner la photo.');
      }
    }
  }

  Future<void> _loadDraftIntoRecap(String draftId) async {
    try {
      final draft =
          await ref.read(marketplaceRepositoryProvider).getChatDraft(draftId);
      final data = (draft['data'] as Map<String, dynamic>?) ?? const {};
      if (!mounted) return;
      setState(() {
        _draftAnswers = data;
        _metier = (data['metier'] as String?) ?? "Tout corps d'état";
        // L'assistant ne recueille que la ville et le code postal.
        _addressController.text = (data['adresse'] as String?) ?? '';
        _budgetController.text = budgetDonne(data['budget']);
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

  Future<void> _launchExpertise() async {
    setState(() => _error = null);
    final answers = {..._draftAnswers, 'metier': _metier};
    final photos = _turns.expand((t) => t.photos).toList();
    try {
      final result = await ref
          .read(marketplaceRepositoryProvider)
          .launchExpertise(answers: answers, photos: photos);
      if (!mounted) return;
      setState(() {
        _expertise = result;
        _selectedConseils.clear();
        _phase = _Phase.result;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _error = err is KojiWebApiException
            ? err.message
            : "L'expertise n'a pas pu se terminer.";
      });
    }
  }

  Future<void> _publish() async {
    if (_expertise == null || !(_address?.lieuValide ?? false)) {
      setState(() => _error = messageLieuChantier);
      return;
    }
    setState(() {
      _publishing = true;
      _error = null;
    });
    final photos = _turns.expand((t) => t.photos).toList();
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
            photos: photos,
            conversationId: _conversationId,
            consentement: _consentement,
          );
      if (!mounted) return;
      // Retour à « Vos projets », où la demande publiée apparaît.
      ref.invalidate(marketplaceOffersProvider);
      ref.invalidate(clientProjetsProvider);
      context.go('/client-home');
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _error = err is KojiWebApiException
            ? err.message
            : 'Erreur lors de la publication.';
        _publishing = false;
      });
      return;
    }
    if (mounted) setState(() => _publishing = false);
  }

  @override
  Widget build(BuildContext context) {
    return switch (_phase) {
      _Phase.hero => _buildHero(context),
      _Phase.chat => _buildChat(context),
      _Phase.recap => _buildRecap(context),
      _Phase.result => _buildResult(context),
    };
  }

  /// Accueil de « Publier un chantier », comme la page du site
  /// (app/client/radar/new) : deux façons de décrire le projet, puis
  /// l'assistant ou le formulaire. Aucun chiffrage promis (revue du 30 nov.).
  Widget _buildHero(BuildContext context) {
    void quitter() {
      if (context.canPop()) {
        context.pop();
      } else {
        context.go('/client-home');
      }
    }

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
      onRetour: quitter,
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
                  ClBouton('Continuer', onPressed: _startManual),
                ],
              ),
            ),
          if (_error != null) ClInfo(_error!),
        ],
      ),
    );
  }

  Widget _buildChat(BuildContext context) {
    final p = context.koji;
    return Scaffold(
      appBar: AppBar(title: const Text('Assistant koji')),
      body: SafeArea(
        child: Column(
          children: [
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
                  if (_sending && _streamingText.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 8),
                      child: SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      ),
                    ),
                  if (_pendingChoice != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: MarketplaceChoiceList(
                        question: '',
                        options: List<String>.from(
                          (_pendingChoice!['options'] as List?) ?? const [],
                        ),
                        multiple: _pendingChoice!['multiple'] == true,
                        allowUnknown: _pendingChoice!['allowUnknown'] != false,
                        allowOther: _pendingChoice!['allowOther'] != false,
                        disabled: _sending,
                        onSubmit: _answerText,
                      ),
                    ),
                  if (_pendingPhotoRequest != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: KojiAlertBox(
                        title: 'Photo demandée',
                        message: (_pendingPhotoRequest!['sujet'] as String?) ??
                            'Ajoutez une photo avec le trombone ci-dessous.',
                        icon: KojiIcons.sparkle,
                      ),
                    ),
                  if (_error != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Text(_error!,
                          style: const TextStyle(color: Colors.red)),
                    ),
                ],
              ),
            ),
            if (_pendingPhotos.isNotEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: Text(
                    '${_pendingPhotos.length} photo'
                    '${_pendingPhotos.length > 1 ? 's' : ''} jointe'
                    '${_pendingPhotos.length > 1 ? 's' : ''}',
                    style: TextStyle(fontSize: 12.5, color: p.muted),
                  ),
                ),
              ),
            SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(10, 8, 10, 10),
                child: Row(
                  children: [
                    IconButton(
                      onPressed: _sending ? null : _pickPhoto,
                      icon: KojiIcon(KojiIcons.send, color: p.muted, size: 20),
                    ),
                    Expanded(
                      child: KojiField(
                        label: '',
                        controller: _draftController,
                        hint: 'Écrivez votre réponse…',
                        textInputAction: TextInputAction.send,
                        onSubmitted: _sending ? null : _answerText,
                      ),
                    ),
                    const SizedBox(width: 8),
                    IconButton(
                      onPressed: _sending
                          ? null
                          : () => _answerText(_draftController.text),
                      icon: KojiIcon(KojiIcons.arrowRight, color: p.primary),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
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
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/client-home');
    }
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

  /// Récapitulatif : ce que l'assistant a retenu et la ville, avant
  /// l'analyse. L'accord et la publication viennent à l'écran suivant
  /// (« Votre projet est prêt »), comme sur le site. Aucun prix ici.
  Widget _buildRecap(BuildContext context) {
    final rooms = ((_draftAnswers['rooms'] as List?) ?? const [])
        .cast<Map<String, dynamic>>();
    String texte(dynamic v) => v == null ? '' : '$v'.trim();
    final pieces = [for (final r in rooms) texte(r['label'])];
    final sousTitre = <String>{_metier.trim(), ...pieces}
        .where((t) => t.isNotEmpty)
        .join(' · ');
    final pret = _addressController.text.trim().isNotEmpty;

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
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      ClLigne('Métier', _metier),
                      for (final room in rooms)
                        if (texte(room['summary']).isNotEmpty)
                          ClLigne(texte(room['label']), texte(room['summary']))
                        else
                          ClLigne('Pièce', texte(room['label'])),
                    ],
                  ),
                  if (rooms.isEmpty)
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: ClCharte.blanc,
                        border: Border.all(color: ClCharte.ligne),
                      ),
                      child: Text(
                        (_draftAnswers['intro'] as String?) ??
                            'Projet décrit avec koji.',
                        style: ClCharte.texte(14, hauteur: 1.4),
                      ),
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

  /// Résultat de l'expertise, à la charte Client : description, délai,
  /// conseils à cocher. La publication ramène à « Vos projets ».
  Widget _buildResult(BuildContext context) {
    final expertise = _expertise!;
    final conseils = ((expertise['conseils'] as List?) ?? const [])
        .cast<Map<String, dynamic>>();
    final delai = expertise['delaiEstimeJours'];

    return Scaffold(
      backgroundColor: ClCharte.riz,
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ClBarre(
            titre: 'Votre projet est prêt',
            sousTitre: delai != null ? '$delai jours estimés' : '',
            onRetour: () => setState(() {
              _phase = _Phase.recap;
              _error = null;
            }),
          ),
          Expanded(
            child: SafeArea(
              top: false,
              child: ClCorps(
                children: [
                  Text(
                    (expertise['description'] as String?) ?? 'Votre chantier',
                    style: ClCharte.texte(15, hauteur: 1.4),
                  ),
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
                                final id = c['id'] as String;
                                if (_selectedConseils.contains(id)) {
                                  _selectedConseils.remove(id);
                                } else {
                                  _selectedConseils.add(id);
                                }
                              }),
                              label: '${c['label']}',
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
                  // Accord jamais pré-coché (maquette CLI-01).
                  ClCase(
                    cochee: _consentement,
                    onChanged: _publishing
                        ? null
                        : (v) => setState(() => _consentement = v),
                    label: "J'accepte les conditions et j'ai lu la politique "
                        'de confidentialité',
                  ),
                  if (_error != null) ClInfo(_error!),
                  ClBouton(
                    'Publier mon projet',
                    charge: _publishing,
                    onPressed: _consentement ? _publish : null,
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

class _ChatBubble extends StatelessWidget {
  const _ChatBubble({required this.turn});
  final _Turn turn;

  @override
  Widget build(BuildContext context) {
    final p = context.koji;
    final isUser = turn.role == 'user';
    final bubble = Container(
      margin: const EdgeInsets.only(bottom: 10),
      constraints: const BoxConstraints(maxWidth: 260),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: isUser ? p.primary : p.surfaceMuted,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Text(
        turn.text,
        style: TextStyle(
          color: isUser ? p.onPrimary : p.ink,
          height: 1.4,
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
              color: KojiColors.navy,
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
