import 'dart:convert';
import 'package:koji/core/message_erreur.dart';
import 'dart:io' show Platform;
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:printing/printing.dart';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:koji/app/koji_pro_api.dart';
import 'package:koji/features/auth/provider/auth_provider.dart';
import 'package:koji/features/auth/repository/user_repository.dart';
import 'package:koji/features/quote/repository/quote_repository.dart';
import 'package:koji/features/quote/providers/quote_task_provider.dart';
import 'package:koji/features/quote/providers/quote_creation_provider.dart';
import 'package:koji/features/quote/repository/ouvrage_library_repository.dart';
import 'package:koji/features/quote/model/library_ouvrage.dart';
import 'package:koji/features/quote/model/devis_line.dart';
import 'package:koji/features/quote/model/frais_calcul.dart';
import 'package:koji/apps/entreprise/devis/devis_guide.dart';
import 'package:koji/apps/entreprise/devis/pro_devis_guide_view.dart';
import 'package:koji/apps/entreprise/devis/devis_envoi.dart';
import 'package:koji/apps/entreprise/devis/pro_envoi_devis_screen.dart';
import 'package:koji/apps/entreprise/devis/pro_suivi_devis_view.dart';
import 'package:koji/apps/entreprise/devis/pro_versions_devis_screen.dart';
import 'package:koji/apps/entreprise/devis/devis_liste.dart' show estRetracte;
import 'package:koji/apps/entreprise/devis/devis_suivi.dart' show devisSigneNonModifiable, envoiPourSignature, prochaineVersion;
import 'package:koji/apps/entreprise/avenant/pro_avenant_screens.dart' show ouvrirAvenant;
import 'package:koji/apps/entreprise/devis/pro_facture_acompte_screen.dart';
import 'package:koji/apps/entreprise/devis/pro_faire_signer_screen.dart';
import 'package:koji/apps/entreprise/devis/signature_lieu.dart' show finRetractation;
import 'package:koji/apps/entreprise/devis/tva.dart';
import 'package:koji/apps/entreprise/pro_home/pro_da.dart';
import 'package:koji/apps/entreprise/devis/pro_devis_screen.dart' show ouvrirRelanceDevis;
import 'package:koji/apps/entreprise/chantiers/pro_lancer_chantier_screen.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:koji/apps/entreprise/pro_home/pro_home_data.dart';
import 'package:koji/features/quote/ouvrage_library_screen.dart';
import 'package:koji/features/fournitures/repository/fourniture_repository.dart';
import 'package:koji/features/fournitures/models/fourniture_model.dart';
import 'package:koji/features/fournitures/add_fourniture_screen.dart';
import 'package:koji/features/subscription/providers/subscription_provider.dart';
import 'package:intl/intl.dart';

// La ligne modifiable vit dans model/devis_line.dart (partagée avec le
// devis guidé, maquette PRO-03.1).
typedef _DevisLine = DevisLine;

// ─── Screen ────────────────────────────────────────────────────────────────────
class _FournituresSummary {
  final double qty;
  final double total;

  const _FournituresSummary({
    required this.qty,
    required this.total,
  });

  double get unitPrice => qty > 0 ? total / qty : 0.0;
}

class QuoteDetailScreen extends ConsumerStatefulWidget {
  final Map<String, dynamic> data;

  const QuoteDetailScreen({super.key, required this.data});

  @override
  ConsumerState<QuoteDetailScreen> createState() => _QuoteDetailScreenState();
}

class _QuoteDetailScreenState extends ConsumerState<QuoteDetailScreen> {
  bool _isSaving = false;
  bool _isLoadingDetails = false;

  // Header
  String _companyName = 'Koji';
  String _companyAddress = '8 Av. des artisans, Paris';
  String _companyPhone = '01 42 55 000 77';
  String _companyEmail = 'Contact@Koji.fr';
  String _clientName = 'Client';
  String _clientAddress = '';
  String _clientEmail = '';
  String _quoteNumber = '';
  String _quoteDate = '';
  String _quoteValidity = '30 Jours';
  String _siteAddress = '';
  String? _logoPath;
  double _hourlyRate = 0.0;

  // Legal identification (shown in the devis footer / pied de page)
  String _companySiret = '';
  String _companyRcs = '';
  String _companyTva = '';
  String _companyLegalForm = '';

  // Mandatory work info (lieu = siteAddress; dates editable here)
  String _travauxStart = ''; // date de début des travaux
  String _travauxDuration = ''; // durée des travaux
  final _startCtrl = TextEditingController();
  final _durationCtrl = TextEditingController();

  // Free-form notes / mentions the entrepreneur can edit per devis (conditions
  // de paiement, mentions légales, réserves techniques…). Prefilled with a
  // sensible default; persisted in quote metadata and rendered on the PDF.
  static const String _defaultMentions =
      'Modalités de paiement : 30 % à la signature, solde à la réception.\n'
      'Délai d\'exécution : à convenir avec le client.\n'
      'Devis valable 30 jours. TVA applicable selon la réglementation en vigueur.';
  final _mentionsCtrl = TextEditingController(text: _defaultMentions);

  @override
  void dispose() {
    _conversation.dispose();
    _startCtrl.dispose();
    _durationCtrl.dispose();
    _mentionsCtrl.dispose();
    super.dispose();
  }

  // KOJI devis lines grouped by room
  // Map<roomId, List<_DevisLine>>
  final Map<String, List<_DevisLine>> _linesByRoom = {};
  final List<String> _roomOrder = [];

  // ─── Récapitulatif (professional "LOT" devis) ──────────────────────────────
  // Each room is rendered as a LOT. Les frais du devis (« majorations »)
  // suivent les règles du site (décisions D-5 et D-7, frais_calcul.dart) :
  // pourcentage, forfait ou intervention minimum ; compté et montré, compté
  // et caché, ou non compté ; sur les lignes ou sur le cumul. Un devis neuf
  // prend ceux réglés par l'entreprise dans « Mes prix », sinon les frais
  // habituels, proposés mais non comptés. Persisted in metadata.recap.
  List<Majoration> _majorations = majorationsProposees;

  // Prise en compte rendue par « Ajouter » dans le devis guidé : celle de
  // « Mes prix » (compté et caché, par exemple), sinon montré au client.
  Map<String, String> _modeAjout = const {};

  void _majorationsDepart(List<Majoration> liste) {
    _majorations = liste;
    _modeAjout = {for (final m in liste) if (m.comptee) m.id: m.mode};
  }

  /// Les frais, montrés dans le résumé du devis guidé avec leur montant.
  List<FraisDevis> get _frais => [
        for (final l in _calculFrais.lignes)
          FraisDevis(
            id: l.majoration.id,
            titre: libelleMajoration(l.majoration).replaceAll(' %', ' %'),
            montant: l.montant,
            actif: l.majoration.comptee,
            cache: l.majoration.mode == 'internal',
          ),
      ];

  void _changerMajoration(String id, Majoration Function(Majoration) change) {
    setState(() => _majorations = [for (final m in _majorations) m.id == id ? change(m) : m]);
  }

  /// L'artisan retire un frais du devis (non compté), ou l'ajoute.
  void _basculerFrais(String id, bool actif) =>
      _changerMajoration(id, (m) => m.copyWith(mode: actif ? (_modeAjout[id] ?? 'client') : 'excluded'));
  num _tvaRate = 10; // 10 % rénovation (Art. 279-0 bis CGI), 5,5 %, 20 % ou 0 (autoliquidation)
  // TVA automatique (maquette PRO-03.5) : réponses aux trois questions.
  Map<String, String> _tvaChoix = {'client': '', 'local': '', 'travaux': '', 'commande': ''};
  // Per-lot label override: roomId → {'number': int, 'title': String}.
  final Map<String, Map<String, dynamic>> _lotMeta = {};

  // ─── Devis guidé (maquette PRO-03.1) ───────────────────────────────────────
  // Koji lit et modifie les mêmes lignes que l'écran ; l'ancienne vue
  // détaillée (client, dates, provisions, mentions) reste à un toucher.
  late final DevisGuideDonnees _guide = DevisGuideDonnees(
    linesByRoom: _linesByRoom,
    roomOrder: _roomOrder,
    lotMeta: _lotMeta,
    tauxHoraire: () => _hourlyRate,
    nouvelId: _newId,
    nomPiece: _getRoomLabel,
  );
  late final DevisGuideConversation _conversation = DevisGuideConversation(
    flux: (corps) => ref.read(proKojiWebProvider).devisChat(corps),
    instantane: _instantaneDevis,
    appliquer: (action) {
      final capture = _guide.appliquer(action, onClient: _clientDeKoji);
      if (mounted) setState(() {});
      return capture;
    },
    enregistrer: _enregistrerEtLierVisite,
    resultat: _guide.resultat,
    // Enregistrement raté : le devis revient à l'état d'avant l'échange.
    photographier: () {
      final remettre = _guide.photographier();
      return () {
        remettre();
        if (mounted) setState(() {});
      };
    },
  );

  // Devis préparé depuis une visite (maquette PRO-03.8) : le compte rendu
  // part comme premier message, et la visite est rattachée au devis.
  bool _visiteEnvoyee = false;
  bool _visiteLiee = false;
  Map? get _visite => widget.data['visite'] is Map ? widget.data['visite'] as Map : null;

  // Demande reçue par la KojiPage (PRO-13.1) : la demande part comme premier
  // message et le devis lui est rattaché.
  bool _demandeEnvoyee = false;
  bool _demandeLiee = false;
  Map? get _demandeKP => widget.data['demandeKojiPage'] is Map ? widget.data['demandeKojiPage'] as Map : null;

  Future<({String id, String le})> _enregistrerEtLierVisite() async {
    final r = await _enregistrerAuto();
    final demande = _demandeKP;
    if (demande != null && !_demandeLiee && r.id.isNotEmpty) {
      _demandeLiee = true;
      ref.read(kojiProApiProvider).post('/api/kojipage/demandes', {'action': 'devis', 'id': '${demande['id']}', 'quoteId': r.id}).catchError((_) {
        _demandeLiee = false;
        return <String, dynamic>{};
      });
    }
    final visite = _visite;
    if (visite != null && !_visiteLiee && r.id.isNotEmpty) {
      _visiteLiee = true;
      ref.read(proKojiWebProvider).lierVisite('${visite['id']}', r.id).catchError((_) => _visiteLiee = false);
    }
    return r;
  }
  bool _vueDetaillee = false;

  String get _clientTva => _tvaChoix['client']!.isNotEmpty ? _tvaChoix['client']! : 'particulier';
  bool get _autoliquidation => _clientTva == 'sous-traitance';
  DecisionTva get _decisionTva => decisionTva(client: _clientTva, local: _tvaChoix['local']!, travaux: _tvaChoix['travaux']!);

  // Applique les réponses TVA : le taux du devis suit la décision de Koji.
  DecisionTva _appliquerTva(Map<String, String> choix) {
    final d = decisionTva(client: choix['client']!.isEmpty ? _clientTva : choix['client']!, local: choix['local']!, travaux: choix['travaux']!);
    setState(() {
      _tvaChoix = {...choix};
      if (d.taux != null) _tvaRate = d.taux!;
    });
    return d;
  }

  // Réglage TVA depuis le bandeau : les trois questions de la maquette.
  Future<void> _ouvrirTva() async {
    var choix = {..._tvaChoix, 'client': _clientTva};
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: ProDa.of(context).page,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, majFeuille) {
          final da = ProDa.of(ctx);
          final d = decisionTva(client: choix['client']!, local: choix['local']!, travaux: choix['travaux']!);
          Widget groupe(String titre, String cle, List<(String, String)> options) => Padding(
                padding: const EdgeInsets.only(bottom: 14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(titre, style: da.text(14, weight: FontWeight.w700)),
                    const SizedBox(height: 6),
                    Wrap(spacing: 6, runSpacing: 6, children: [
                      for (final (id, libelle) in options)
                        ChoiceChip(
                          label: Text(libelle, style: da.text(13, weight: FontWeight.w600, color: choix[cle] == id ? da.onFill : da.ink)),
                          selected: choix[cle] == id,
                          selectedColor: da.fill,
                          backgroundColor: da.card,
                          showCheckmark: false,
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(4), side: BorderSide(color: choix[cle] == id ? da.fill : da.line)),
                          onSelected: (_) => majFeuille(() => choix = {...choix, cle: id}),
                        ),
                    ]),
                  ],
                ),
              );
          return SafeArea(
            child: Padding(
              padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.viewInsetsOf(ctx).bottom + 16),
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text('TVA du devis', style: da.text(17, weight: FontWeight.w700)),
                    const SizedBox(height: 12),
                    groupe('1 · Qui est le client ?', 'client', clientsTva),
                    if (choix['client'] != 'sous-traitance') groupe('2 · Quel local ?', 'local', locauxTva),
                    if (choix['client'] != 'sous-traitance' && choix['local'] == 'logement-ancien') groupe('3 · Quels travaux ?', 'travaux', travauxTva),
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(color: da.card, border: Border.all(color: da.line)),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(d.titre.isEmpty ? 'TVA à confirmer' : d.titre, style: da.text(16, weight: FontWeight.w700)),
                          const SizedBox(height: 6),
                          for (final v in d.verifications) Text('✓ $v', style: da.text(13, color: da.grey)),
                          if (d.mention.isNotEmpty) ...[
                            const SizedBox(height: 6),
                            Text(d.autoliquidation ? d.mention : 'Mention signée par le client à l\'acceptation du devis.', style: da.text(12, color: da.grey)),
                          ],
                        ],
                      ),
                    ),
                    const SizedBox(height: 14),
                    ProPrimaryButton(
                      label: 'Appliquer',
                      expand: true,
                      onPressed: d.taux == null
                          ? null
                          : () {
                              _appliquerTva(choix);
                              Navigator.of(ctx).pop();
                            },
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
  // Envoyer le devis (maquette PRO-03.2).
  String _clientPhone = '';
  int _acompte = 30;
  String _solde = 'à la réception des travaux';
  late String? _statut = widget.data['status'] as String?;

  // Après l'envoi (maquette PRO-03.3) : un devis envoyé ou signé s'ouvre en
  // suivi ; « Modifier » repasse dans le devis guidé.
  bool _editionApresEnvoi = false;
  Map<String, dynamic>? _suiviWeb;
  bool _chantierLance = false;
  bool _suiviCharge = false;
  Map<String, dynamic>? _factureAcompte;
  double _dejaFacture = 0;

  /// Rétracté par le client (PRO-03.7) : jamais « Signé », plus rien à faire.
  bool get _devisRetracte {
    final extras = widget.data['web_extras'] is Map ? widget.data['web_extras'] as Map : const {};
    return estRetracte({...extras, ...?_suiviWeb});
  }

  bool get _devisSigne {
    if (_devisRetracte) return false;
    final st = (_statut ?? '').toLowerCase();
    return st == 'signe' || st == 'signé' || st == 'signed' || st == 'accepte' || widget.data['signed_at'] != null || _suiviWeb?['signatureStatus'] == 'Signe';
  }

  /// Signé ou rétracté : le devis est figé, lecture seule (toute
  /// modification passe par un avenant, PRO-05).
  bool get _devisFige => _devisSigne || _devisRetracte;

  bool get _enSuivi => _devisFige || (!_editionApresEnvoi && _statut == 'Envoye');

  /// Relance automatique des devis à J+7 (audit signature n° 12) : réglage
  /// du compte, le même que le suivi du site ; nul tant qu'il n'est pas lu.
  bool? _relanceAuto;

  Future<void> _chargerRelanceAuto() async {
    try {
      final actif = await ref.read(proKojiWebProvider).relanceAutoDevis();
      if (mounted) setState(() => _relanceAuto = actif);
    } catch (_) {
      // Hors ligne : la ligne ne s'affiche pas.
    }
  }

  Future<void> _changerRelanceAuto(bool actif) async {
    final avant = _relanceAuto;
    setState(() => _relanceAuto = actif);
    try {
      final enregistre = await ref.read(proKojiWebProvider).changerRelanceAutoDevis(actif);
      if (mounted) setState(() => _relanceAuto = enregistre);
    } catch (e) {
      if (!mounted) return;
      setState(() => _relanceAuto = avant);
      ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text("Le réglage n'a pas pu être enregistré. Réessayez.")));
    }
  }

  Future<void> _chargerSuivi() async {
    final id = _idDevis;
    if (id == null || id.isEmpty) return;
    _suiviCharge = true;
    if (_relanceAuto == null) _chargerRelanceAuto();
    final api = ref.read(proKojiWebProvider);
    try {
      final devis = await api.liste('/api/quotes', 'quotes');
      final web = devis.where((q) => '${q['id']}' == id).firstOrNull;
      var lance = false;
      final projet = '${web?['projectId'] ?? ''}';
      final factures = (await api.liste('/api/invoices', 'invoices'))
          .where((f) => '${f['quoteId']}' == id && f['status'] != 'Annulee' && f['archived'] != true)
          .toList();
      if (projet.isNotEmpty) {
        final taches = await api.liste('/api/tasks', 'tasks');
        lance = taches.any((t) => '${t['projectId']}' == projet &&
            ['startDate', 'endDate', 'dueDate'].any((k) => '${t[k] ?? ''}'.isNotEmpty));
      }
      if (!mounted) return;
      setState(() {
        _suiviWeb = web;
        _chantierLance = lance;
        _factureAcompte = factures.where((f) => '${f['type']}'.toLowerCase().contains('acompte')).firstOrNull;
        _dejaFacture = factures.fold<double>(0, (s, f) => s + ((f['amountTtc'] as num?) ?? 0).toDouble());
      });
    } catch (_) {
      // Hors ligne : le suivi s'affiche avec ce que l'app connaît du devis.
    }
  }

  /// Le devis vu par le suivi : dates et versions du serveur, montants et
  /// conditions de l'app.
  Map<String, dynamic> get _devisSuivi => {
        ...?_suiviWeb,
        'id': _idDevis,
        'quoteNumber': _quoteNumber,
        'client': _clientName,
        'clientEmail': _clientEmail,
        'status': _devisRetracte ? 'Annule' : _devisSigne ? 'Signe' : (_statut ?? 'Envoye'),
        if (_devisRetracte && '${_suiviWeb?['retracteLe'] ?? ''}'.isEmpty) 'signatureStatus': 'Retracte',
        if (_devisSigne) 'signatureStatus': 'Signe',
        if ((_suiviWeb?['signedAt'] ?? '').toString().isEmpty && widget.data['signed_at'] != null)
          'signedAt': '${widget.data['signed_at']}',
        'validityDays': joursDe(_quoteValidity),
        'vatRate': _tvaRate,
        'totalTtc': _grandTotalTTC,
        'paymentMilestones': [
          {'label': 'Acompte à la signature', 'percent': _acompte},
          {'label': 'Solde — $_solde', 'percent': 100 - _acompte},
        ],
      };

  Widget _buildSuivi() {
    if (!_suiviCharge) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && !_suiviCharge) _chargerSuivi();
      });
    }
    final devis = _devisSuivi;
    final projet = '${devis['projectId'] ?? widget.data['chantier_id'] ?? ''}';
    final lots = [
      for (final r in _guide.lotsVisibles)
        () {
          final lignes = _linesByRoom[r]!;
          final ids = {for (final l in lignes) l.taskId};
          final visibles = lignes.where((l) =>
              !l.isComment && !(l.parentTaskId.isNotEmpty && l.parentTaskId != l.taskId && ids.contains(l.parentTaskId)));
          return SuiviLot(
            _guide.codeLot(r),
            _guide.titreLot(r),
            _lotTotalHT(r),
            [
              for (final l in visibles)
                (
                  l.label,
                  l.totalLigne + lignes.where((x) => x.parentTaskId == l.taskId && x.taskId != l.taskId).fold<double>(0, (s, x) => s + x.totalLigne),
                  l.isVariante,
                ),
            ],
          );
        }(),
    ];
    return ProSuiviDevisView(
      titre: 'Devis $_quoteNumber',
      sousTitre: [_siteAddress, _clientName].map((x) => x.trim()).where((x) => x.isNotEmpty && x != 'Client').join(' · '),
      devis: devis,
      lots: lots,
      totalHt: _grandTotalGeneralHT,
      totalTtc: _grandTotalTTC,
      aujourdhui: DateFormat('yyyy-MM-dd').format(DateTime.now()),
      chantierLance: _chantierLance,
      onRetour: () => context.pop(),
      onRelancer: () async {
        if (await ouvrirRelanceDevis(context, ref, devis)) _chargerSuivi();
      },
      onModifier: () => setState(() => _editionApresEnvoi = true),
      onPdf: _previewPdf,
      onLancer: projet.isEmpty
          ? null
          : () async {
              final lance = await Navigator.of(context).push<bool>(
                  MaterialPageRoute(builder: (_) => ProLancerChantierScreen(projectId: projet)));
              if (lance == true) _chargerSuivi();
            },
      onVoirChantier: projet.isEmpty ? null : () => context.push('/chantier/dashboard', extra: {'id': projet}),
      factureAcompte: _factureAcompte,
      onCreerAcompte: projet.isEmpty ? null : () => _ouvrirAcompte(devis, projet),
      onFaireSigner: () => _faireSigner(devis, projet),
      // Devis signé : plus de version, toute modification passe par un avenant.
      onAvenant: () => ouvrirAvenant(context, ref, devis),
      // Écran Versions (PRO-03.6, audit signature n° 28) : versions envoyées,
      // en lecture seule depuis le suivi.
      onVersions: () => _ouvrirVersions(devis),
      // Fil du devis avec le client (audit signature n° 71).
      onMessages: _idDevis == null
          ? null
          : () => context.push('/quote/messages', extra: {'quoteId': _idDevis, 'clientName': _clientName}),
      relanceAuto: _relanceAuto,
      onRelanceAuto: _changerRelanceAuto,
    );
  }

  /// Lignes de la version en cours (instantané envoyé au serveur, PRO-03.6).
  List<Map<String, dynamic>> _lignesVersion() => [
        for (final r in _guide.lotsVisibles)
          for (final l in _linesByRoom[r]!)
            if (!l.isComment)
              {'id': l.taskId, 'label': l.label, 'room': _guide.titreLot(r), 'quantity': l.qty, 'unit': l.unite, 'totalHt': l.totalLigne},
      ];

  // Versions du devis (maquette PRO-03.6) : depuis le suivi, les versions
  // envoyées ; pendant la préparation d'une nouvelle version (après
  // « Modifier »), elle aussi, avec « Envoyer la version N ».
  Future<void> _ouvrirVersions(Map<String, dynamic> devis) async {
    final id = _idDevis;
    final enPreparation = _editionApresEnvoi && !_devisFige;
    final numero = prochaineVersion(devis);
    final brouillon = enPreparation
        ? <String, dynamic>{
            'number': '$numero'.padLeft(3, '0'),
            'totalHt': _grandTotalGeneralHT,
            'totalTtc': _grandTotalTTC,
            'lines': _lignesVersion(),
          }
        : null;
    String? message;
    var modifier = false;
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (ctx) => ProVersionsDevisScreen(
        numeroDevis: _quoteNumber,
        devis: devis,
        brouillon: brouillon,
        client: _clientName == 'Client' ? '' : _clientName,
        tauxTva: _tvaRate,
        acompteTtc: _grandTotalTTC * _acompte / 100,
        finValidite: DateFormat('yyyy-MM-dd').format(DateTime.now().add(Duration(days: joursDe(_quoteValidity)))),
        signe: _devisFige,
        chargerMessages: id == null
            ? null
            : () async => (await ref.read(proKojiWebProvider).liste('/api/quotes/$id/messages', 'messages'))
                .map((m) => Map<String, dynamic>.from(m))
                .toList(),
        onModifier: _devisFige
            ? null
            : () {
                modifier = true;
                Navigator.of(ctx).pop();
              },
        onEnvoyer: brouillon == null
            ? null
            : (texte) {
                message = texte;
                Navigator.of(ctx).pop();
              },
      ),
    ));
    if (!mounted) return;
    if (modifier && !_editionApresEnvoi) setState(() => _editionApresEnvoi = true);
    if (message != null) await _ouvrirEnvoi(message: message);
  }

  // Faire signer sur place (maquette PRO-03.7) : le client lit, coche et
  // signe sur ce téléphone ; exemplaire par e-mail avec le PDF signé.
  Future<void> _faireSigner(Map<String, dynamic> devis, String projet) async {
    final api = ref.read(proKojiWebProvider);
    final version = int.tryParse('${((devis['versions'] as List?)?.lastOrNull as Map?)?['number'] ?? devis['versionNumber'] ?? 1}') ?? 1;
    final debut = _debutTravaux;
    final clientType = _clientTva == 'particulier' ? 'particulier' : 'societe';
    final signe = await Navigator.of(context).push<bool>(MaterialPageRoute(
      builder: (ctx) => ProFaireSignerScreen(
        numeroDevis: _quoteNumber,
        version: version,
        client: _clientName == 'Client' ? '' : _clientName,
        email: _clientEmail,
        titre: [_siteAddress, _clientName].map((x) => x.trim()).where((x) => x.isNotEmpty && x != 'Client').firstOrNull ?? 'Devis $_quoteNumber',
        totalTtc: _grandTotalTTC,
        clientType: clientType,
        tauxTva: _tvaRate,
        autoliquidation: _autoliquidation,
        acomptePct: _acompte,
        debut: debut == null ? '' : DateFormat('yyyy-MM-dd').format(debut),
        onEnvoyer: () async {
          Navigator.of(ctx).pop(false);
          // Jamais envoyé : l'écran d'envoi (PRO-03.2) ; déjà envoyé : la
          // relance (audit signature n° 34, la relance refuse un devis non
          // envoyé).
          if (envoiPourSignature(devis) == 'envoi') {
            await _ouvrirEnvoi();
          } else if (await ouvrirRelanceDevis(context, ref, devis)) {
            _chargerSuivi();
          }
        },
        onDecaler: (jour) async {
          _startCtrl.text = DateFormat('dd/MM/yyyy').format(DateTime.parse(jour));
          try {
            await _enregistrerAuto();
            return null;
          } catch (_) {
            return "La date de démarrage n'a pas pu être décalée.";
          }
        },
        onPdf: () => _previewPdf(_devisSigneSurPlace),
        onLancer: projet.isEmpty
            ? null
            : () async {
                Navigator.of(ctx).pop(true);
                final lance = await Navigator.of(context).push<bool>(
                    MaterialPageRoute(builder: (_) => ProLancerChantierScreen(projectId: projet)));
                if (lance == true) _chargerSuivi();
              },
        onSigner: (s) async {
          var pdf = '';
          // Le devis signé : signature, cases cochées, information et
          // formulaire de rétractation (exemplaire par e-mail ou à imprimer).
          final data = _buildQuoteData();
          final fin = finRetractation(s.jour, s.lieu, clientType);
          data['signeSurPlace'] = {
            'png': s.png,
            'lignes': [
              'Signé ${s.lieu == 'locaux' ? "dans les locaux de l'entreprise" : 'chez le client'} le ${DateFormat('dd/MM/yyyy').format(DateTime.parse(s.jour))} par ${s.signataire}.',
              if (s.demandeExpresse.isNotEmpty && debut != null)
                'Démarrage le ${DateFormat('dd/MM/yyyy').format(debut)} demandé par le client avant la fin du délai.',
              if (s.mentionTva.isNotEmpty) 'Mention TVA à taux réduit certifiée.',
              s.exemplaireEmail.isNotEmpty ? 'Exemplaire remis par e-mail, avec son accord.' : 'Exemplaire remis sur papier.',
            ],
          };
          if (s.mentionTva.isNotEmpty) data['mentionTva'] = true;
          if (fin.isNotEmpty && clientType == 'particulier') data['retractation'] = {'jusquau': DateFormat('dd/MM/yyyy').format(DateTime.parse(fin))};
          _devisSigneSurPlace = data;
          // Exemplaire du client (PRO-25) : le serveur fait le devis signé au
          // gabarit du site quand l'app n'envoie pas de PDF (pdf reste vide).
          try {
            final r = await api.signerDevisApp({
              'quoteId': _idDevis,
              'lieu': s.lieu,
              'signerName': s.signataire,
              'signature': 'data:image/png;base64,${base64Encode(s.png)}',
              'debut': debut == null ? '' : DateFormat('yyyy-MM-dd').format(debut),
              'consentements': {
                'demandeExpresse': s.demandeExpresse.isNotEmpty,
                'demandeExpresseLe': s.demandeExpresse,
                'mentionTva': s.mentionTva.isNotEmpty,
                'mentionTvaLe': s.mentionTva,
                'exemplaireEmail': s.exemplaireEmail.isNotEmpty,
                'exemplaireEmailLe': s.exemplaireEmail,
              },
              'pdfBase64': pdf,
            });
            if (mounted) setState(() => _statut = 'Signe');
            _chargerSuivi();
            final ex = r['exemplaire'];
            return SigneSurPlace(
              retractationJusquau: '${r['retractationJusquau'] ?? ''}',
              acompteAPartirDu: '${r['acompteAPartirDu'] ?? ''}',
              demarrageDemande: '${r['demarrageDemande'] ?? ''}',
              exemplaireEnvoye: ex is Map ? ex['email'] == true : null,
            );
          } on ProKojiWebException catch (e) {
            return SigneSurPlace(erreur: e.message);
          } catch (_) {
            return const SigneSurPlace(erreur: "La signature n'a pas pu être enregistrée. Vérifiez la connexion.");
          }
        },
      ),
    ));
    if (signe == true && mounted) _chargerSuivi();
  }

  // Facture d'acompte (maquette PRO-03.4) : brouillon ou envoi par e-mail.
  Future<void> _ouvrirAcompte(Map<String, dynamic> devis, String projet) async {
    final brouillon = _factureAcompte?['status'] == 'Brouillon' ? _factureAcompte : null;
    final signe = '${devis['signedAt'] ?? ''}';
    final api = ref.read(proKojiWebProvider);
    final fait = await Navigator.of(context).push<bool>(MaterialPageRoute(
      builder: (_) => ProFactureAcompteScreen(
        numeroDevis: _quoteNumber,
        client: _clientName == 'Client' ? '' : _clientName,
        email: _clientEmail,
        totalHt: _grandTotalGeneralHT,
        totalTtc: _grandTotalTTC,
        tva: _tvaRate,
        signeLe: signe.isEmpty ? '' : DateFormat('d MMM', 'fr_FR').format(DateTime.parse(signe).toLocal()),
        debut: _debutTravaux,
        pourcentagePrevu: _acompte > 0 ? _acompte : 30,
        restant: _grandTotalTTC - _dejaFacture,
        brouillon: brouillon,
        onValider: (choix, {required envoyer}) async {
          try {
            var facture = brouillon;
            facture ??= await api.creerFacture({
              'quoteId': _idDevis,
              'projectId': projet,
              'type': 'Acompte initial',
              'amountMode': 'deposit',
              'depositPercent': choix.pourcentage,
              'dueDate': choix.echeance,
              'notes': 'Acompte sur devis $_quoteNumber',
            });
            if (envoyer) {
              await api.envoyerFacture('${facture['id']}', email: choix.email, to: choix.adresse, message: choix.message);
            }
            return null;
          } on ProKojiWebException catch (e) {
            _chargerSuivi();
            return e.message;
          } catch (e) {
            _chargerSuivi();
            return "La facture n'a pas pu être enregistrée.";
          }
        },
      ),
    ));
    if (fait == true && mounted) {
      _chargerSuivi();
      _snack("Facture d'acompte enregistrée.");
    }
  }
  // Id du devis une fois enregistré une première fois (enregistrement
  // automatique du devis guidé).
  String? _quoteId;

  String? get _idDevis => _quoteId ?? widget.data['id'] as String?;

  Map<String, dynamic> _instantaneDevis() => _guide.instantane(
        id: _idDevis,
        client: {'nom': _clientName, 'email': _clientEmail, 'chantier': _siteAddress},
        sousTotal: _subtotalLots,
        majorations: [
          for (final l in _calculFrais.lignes)
            if (l.majoration.comptee)
              {
                'label': l.majoration.label,
                if (!l.majoration.auMontant) 'pourcentage': l.majoration.percent,
                'montant': l.montant,
                if (l.majoration.mode == 'internal') 'cache': true,
              },
        ],
        totalHt: _grandTotalGeneralHT,
        totalTtc: _grandTotalTTC,
      );

  void _clientDeKoji(Map<String, dynamic> client) {
    String v(String k) => (client[k] ?? '').toString().trim();
    if (v('nom').isNotEmpty) _clientName = v('nom');
    if (v('email').isNotEmpty) _clientEmail = v('email');
    if (v('chantier').isNotEmpty) _siteAddress = v('chantier');
  }

  // Enregistrement après chaque action de Koji : sans quitter l'écran, avec
  // les mêmes limites de formule que le bouton Enregistrer.
  Future<({String id, String le})> _enregistrerAuto() async {
    // Un devis signé ou rétracté ne se modifie plus (l'app écrit directement
    // dans Supabase : la garde est ici).
    if (_devisFige) throw devisSigneNonModifiable;
    final user = ref.read(authProvider).value;
    if (user == null) throw 'Session expirée. Reconnecte-toi.';
    final existingId = _idDevis;
    final limits = ref.read(planLimitsProvider);
    final permis = existingId == null
        ? await limits.canCreateQuote()
        : await limits.canSaveQuote(existingId);
    if (!permis.allowed) throw 'Limite de ta formule atteinte : devis non enregistré.';
    if (existingId == null) await _numeroDefinitif(user.id);
    final id = await ref
        .read(quoteRepositoryProvider)
        .saveQuote(user.id, _buildQuoteData(), quoteId: existingId);
    _quoteId = id;
    return (id: id, le: DateTime.now().toUtc().toIso8601String());
  }

  // Numéro unique (retours du build 64 : deux devis portaient 2026-0001). Le
  // numéro affiché à l'ouverture est provisoire ; celui du devis est pris
  // juste avant son premier enregistrement, après les devis déjà enregistrés.
  // Si la lecture échoue, on n'enregistre pas plutôt que de risquer un doublon.
  Future<void> _numeroDefinitif(String userId) async {
    final impose = widget.data['quoteNumber'];
    if (impose is String && impose.isNotEmpty) return;
    final numero = await ref
        .read(quoteRepositoryProvider)
        .generateNextQuoteNumber(userId, strict: true);
    if (mounted) {
      setState(() => _quoteNumber = numero);
    } else {
      _quoteNumber = numero;
    }
  }

  // ─── Envoyer le devis (maquette PRO-03.2) ─────────────────────────────────
  DateTime? get _debutTravaux {
    final t = _startCtrl.text.trim();
    if (t.isEmpty) return null;
    try {
      return DateFormat('dd/MM/yyyy').parseStrict(t);
    } catch (_) {
      return DateTime.tryParse(t);
    }
  }

  Future<void> _ouvrirEnvoi({String? message}) async {
    final lignes = _linesByRoom.values.expand((x) => x).where((l) => !l.isComment).length;
    if (lignes == 0) {
      _snack("Ajoute au moins une ligne avant d'envoyer le devis.", error: true);
      return;
    }
    final lots = _guide.lotsVisibles.where((r) => _linesByRoom[r]!.isNotEmpty).length;
    final envoye = await Navigator.of(context).push<bool>(MaterialPageRoute(
      builder: (_) => ProEnvoiDevisScreen(
        numero: _quoteNumber,
        client: _clientName == 'Client' ? '' : _clientName,
        email: _clientEmail,
        telephone: _clientPhone,
        debut: _debutTravaux,
        totalHt: _grandTotalGeneralHT,
        tva: _tvaRate,
        validite: joursDe(_quoteValidity),
        acompte: _acompte,
        solde: _solde,
        lignes: lignes,
        lots: lots,
        // Message proposé par l'écran Versions (PRO-03.6), sinon celui par défaut.
        message: message != null && message.trim().isNotEmpty ? message : null,
        onEnvoyer: _envoyerDevis,
        onApercu: (choix) async {
          _appliquerChoix(choix);
          await _previewPdf();
        },
      ),
    ));
    if (envoye == true && mounted) {
      // Une fois envoyé, le devis passe en suivi (maquette PRO-03.3).
      setState(() => _editionApresEnvoi = false);
      _chargerSuivi();
      _snack('Devis $_quoteNumber envoyé.');
    }
  }

  void _appliquerChoix(EnvoiDevisChoix c) {
    setState(() {
      _quoteValidity = '${c.validite} jours';
      _acompte = c.acompte;
      _solde = c.solde;
      _tvaRate = c.tva;
      _mentionsCtrl.text = mentionsAvecPaiement(_mentionsCtrl.text, c.acompte, c.solde);
      if (c.adresse.isNotEmpty) _clientEmail = c.adresse;
      if (c.telephone.isNotEmpty) _clientPhone = c.telephone;
    });
  }

  // Enregistre avec les réglages choisis, fait le PDF, puis Koji envoie
  // l'e-mail et marque le devis « Envoyé » ; le SMS s'ouvre sur le téléphone.
  Future<String?> _envoyerDevis(EnvoiDevisChoix c) async {
    _appliquerChoix(c);
    try {
      await _enregistrerAuto();
    } catch (e) {
      // Jamais le texte brut de l'erreur à l'artisan (retours du build 64).
      return messageErreur(e, defaut: "L'envoi n'a pas marché. Réessayez.");
    }
    // Le PDF joint est fait par le serveur, au gabarit du site (PRO-25).
    const pdf = '';
    try {
      final r = await ref.read(proKojiWebProvider).envoyerDevisApp({
        'quoteId': _idDevis,
        'to': c.adresse,
        'telephone': c.telephone,
        'subject': 'Devis $_quoteNumber${_companyName.trim().isEmpty ? '' : ' · ${_companyName.trim()}'}',
        'message': c.message,
        'kojiClient': c.kojiClient,
        'sms': c.sms,
        'envoyerEmail': c.email,
        'pdfBase64': pdf,
        // Instantané de la version envoyée (maquette PRO-03.6).
        'totalHt': _grandTotalGeneralHT,
        'totalTtc': _grandTotalTTC,
        'lignes': _lignesVersion(),
      });
      if (mounted) setState(() => _statut = 'Envoye');
      if (c.sms) {
        // Lien et identifiants créés par le serveur, lus une seule fois ici.
        final acces = AccesSignatureEnvoye.depuisReponse(r);
        final texte = texteSms(
          message: c.message,
          lien: acces.lien,
          identifiant: acces.identifiant,
          motDePasse: acces.motDePasse,
          kojiClient: c.kojiClient,
        );
        final tel = c.telephone.replaceAll(RegExp(r'[^\d+]'), '');
        final corps = Uri.encodeComponent(texte);
        await launchUrl(Uri.parse(Platform.isIOS ? 'sms:$tel&body=$corps' : 'sms:$tel?body=$corps'));
      }
      if (c.email && r['emailSent'] == false) {
        return "${r['emailError'] ?? "L'e-mail n'est pas parti."} Le devis est bien marqué envoyé.";
      }
      return null;
    } on ProKojiWebException catch (e) {
      return e.message;
    } catch (e) {
      return messageErreur(e, defaut: "Envoi impossible. Vérifiez la connexion et réessayez.");
    }
  }

  // Photo du chantier pour Koji : réduite à 1568 px, en JPEG.
  Future<String?> _photoPourKoji() async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: const Text('Prendre une photo'),
              onTap: () => Navigator.pop(ctx, ImageSource.camera),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: const Text('Choisir dans la galerie'),
              onTap: () => Navigator.pop(ctx, ImageSource.gallery),
            ),
          ],
        ),
      ),
    );
    if (source == null) return null;
    final fichier = await ImagePicker().pickImage(
        source: source, maxWidth: 1568, maxHeight: 1568, imageQuality: 85);
    if (fichier == null) return null;
    final octets = await fichier.readAsBytes();
    final type = octets.length > 3 && octets[0] == 0x89 && octets[1] == 0x50
        ? 'image/png'
        : octets.length > 11 && octets[8] == 0x57 && octets[9] == 0x45
            ? 'image/webp'
            : 'image/jpeg';
    return 'data:$type;base64,${base64Encode(octets)}';
  }

  @override
  void initState() {
    super.initState();
    // Provisional number until the backend assigns the real sequential one.
    // Format matches the final "YYYY-NNNN" shape (e.g. 2026-0001).
    _quoteNumber = '${DateTime.now().year}-0001';
    _quoteDate = DateFormat('dd/MM/yyyy').format(DateTime.now());

    // Two ways the recap can be opened with an `id`:
    //   1. Direct deep-link from the quotes list (no fresh tasks map) — must
    //      load room/task rows from the database.
    //   2. Re-entry via the edit-flow seeded from a saved quote — `tasks` is
    //      already populated with the user's edits, and pulling from the DB
    //      again would clobber those edits.
    final tasksMap = widget.data['tasks'];
    final hasFreshTasks = tasksMap is Map && tasksMap.isNotEmpty;
    if (widget.data.containsKey('id') && !hasFreshTasks) {
      _loadExistingQuote();
    } else {
      _initFromProvider();
      // Tout-en-un (demande client) : on arrive directement sur le récap depuis
      // la sélection des pièces, SANS passer par « Créer vos ouvrages ». Les
      // pièces choisies deviennent des lots vides prêts à recevoir ouvrages /
      // fournitures / notes via les boutons du lot.
      _seedEmptyLotsFromSelectedRooms();
      // Reuse the number when editing an existing quote; otherwise assign a
      // fresh sequential DEVIS-YYYY-NNNN number from the backend.
      final existingNumber = widget.data['quoteNumber'] as String?;
      if (existingNumber != null && existingNumber.isNotEmpty) {
        _quoteNumber = existingNumber;
      } else {
        _assignAutoNumber();
      }
    }
    _fetchBusinessInfo();
  }

  // Crée un lot vide par pièce sélectionnée à l'étape précédente, pour les
  // pièces qui n'ont pas déjà de lignes. Permet de tout construire dans le récap
  // (ouvrages, sous-ouvrages, fournitures, notes) sans l'écran intermédiaire.
  void _seedEmptyLotsFromSelectedRooms() {
    final raw = widget.data['roomIds'];
    if (raw is! List) return;
    var number = _roomOrder.length;
    for (final r in raw) {
      final roomId = r?.toString() ?? '';
      if (roomId.isEmpty || _roomOrder.contains(roomId)) continue;
      number++;
      _roomOrder.add(roomId);
      _linesByRoom[roomId] = [];
      _lotMeta.putIfAbsent(
        roomId,
        () => {'number': number, 'title': _getRoomLabel(roomId)},
      );
    }
  }

  Future<void> _assignAutoNumber() async {
    final user = ref.read(authProvider).value;
    if (user == null) return;
    try {
      final number = await ref
          .read(quoteRepositoryProvider)
          .generateNextQuoteNumber(user.id);
      if (mounted) setState(() => _quoteNumber = number);
    } catch (_) {/* keep the timestamp fallback already set */}
  }

  // ── Initialize from new quote flow ──────────────────────────────────────────
  _FournituresSummary _summarizeFournitures(dynamic raw) {
    double qty = 0.0;
    double total = 0.0;

    if (raw is Map) {
      raw.forEach((_, value) {
        if (value is Map) {
          final itemQty = (value['quantity'] as num?)?.toDouble() ?? 1.0;
          final unitPrice = (value['unitPrice'] as num?)?.toDouble() ?? 0.0;
          if (itemQty > 0) {
            qty += itemQty;
            total += itemQty * unitPrice;
          }
        }
      });
    }

    return _FournituresSummary(qty: qty, total: total);
  }

  _FournituresSummary _storedFournituresSummary({
    required Map<String, dynamic> inputs,
    required double taskQty,
    required double storedMaterialUnit,
  }) {
    final selected = _summarizeFournitures(inputs['selectedFournitures']);
    if (selected.total > 0) return selected;

    final storedQty = (inputs['fournituresQty'] as num?)?.toDouble();
    final storedTotal = (inputs['fournituresTotal'] as num?)?.toDouble();
    if (storedQty != null && storedQty > 0) {
      return _FournituresSummary(
        qty: storedQty,
        total: storedTotal ?? storedQty * storedMaterialUnit,
      );
    }

    // Legacy quotes stored a material unit price multiplied by the ouvrage qty.
    final legacyTotal = storedMaterialUnit * taskQty;
    return _FournituresSummary(qty: taskQty, total: legacyTotal);
  }

  void _initFromProvider() {
    final tasks = widget.data['tasks'] as Map<String, dynamic>?;
    if (tasks == null) return;

    final client = widget.data['client'] as Map<String, dynamic>?;
    if (client != null) {
      _clientName = client['name'] ?? _clientName;
      _clientAddress = client['address'] ?? _clientAddress;
      _clientEmail = client['email'] ?? _clientEmail;
    }
    _siteAddress = widget.data['siteAddress'] ?? '';

    tasks.forEach((roomId, roomTasksRaw) {
      if (roomTasksRaw is! Map) return;
      final roomTasks = roomTasksRaw as Map<String, dynamic>;
      final lines = <_DevisLine>[];

      roomTasks.forEach((_, taskDataRaw) {
        if (taskDataRaw is! Map) return;
        final td = taskDataRaw as Map<String, dynamic>;

        final qty = (td['quantity'] as num?)?.toDouble() ?? 1.0;
        final inputs = (td['inputs'] is Map)
            ? Map<String, dynamic>.from(td['inputs'] as Map)
            : <String, dynamic>{};
        final selectedFournitures =
            _summarizeFournitures(td['selectedFournitures']);
        final storedFournitures = _storedFournituresSummary(
          inputs: {
            ...inputs,
            if (td['fournituresQty'] != null)
              'fournituresQty': td['fournituresQty'],
            if (td['fournituresTotal'] != null)
              'fournituresTotal': td['fournituresTotal'],
          },
          taskQty: qty,
          storedMaterialUnit:
              (td['fournituresUnitPrice'] as num?)?.toDouble() ?? 0.0,
        );
        final fournitures = selectedFournitures.total > 0
            ? selectedFournitures
            : storedFournitures;

        final forfaitEnabled = td['forfaitEnabled'] == true;
        final forfaitPrice = (td['forfaitPrice'] as num?)?.toDouble() ?? 0.0;

        lines.add(_DevisLine(
          taskId: td['taskId']?.toString() ?? '',
          label: td['label']?.toString() ?? '',
          code: td['code']?.toString() ?? '',
          famille: td['famille']?.toString() ?? '',
          unite: td['unite']?.toString() ?? 'u',
          parentTaskId: td['parentTaskId']?.toString() ?? '',
          qty: qty,
          tempsHU: (td['hours'] as num?)?.toDouble() ?? 0.0,
          tauxHoraire: (td['tauxHoraire'] as num?)?.toDouble() ?? _hourlyRate,
          conditionCoeff: (td['conditionCoeff'] as num?)?.toDouble() ?? 1.0,
          fournituresQty: fournitures.qty,
          fournituresUnitPrice: fournitures.unitPrice,
          forfaitEnabled: forfaitEnabled,
          forfaitPrice: forfaitPrice,
          hideFournitures: td['hideFournitures'] == true,
          lineType: td['lineType']?.toString() ??
              (td['variante'] == true ? 'variante' : 'normal'),
          commentaire: td['commentaire']?.toString() ??
              inputs['commentaire']?.toString() ??
              '',
          fournisseurId: td['fournisseurId']?.toString() ??
              inputs['fournisseurId']?.toString() ??
              '',
          fournisseurName: td['fournisseurName']?.toString() ??
              inputs['fournisseurName']?.toString() ??
              '',
        ));
      });

      if (lines.isNotEmpty) {
        _linesByRoom[roomId] = lines;
        _roomOrder.add(roomId);
      }
    });
  }

  // ── Load existing saved quote ────────────────────────────────────────────────
  void _loadExistingQuote() {
    final d = widget.data;
    _quoteNumber = d['quoteNumber'] ?? _quoteNumber;
    _quoteDate = d['date'] ?? _quoteDate;
    _quoteValidity = d['validity'] ?? _quoteValidity;
    final savedMentions = d['mentions'] as String?;
    if (savedMentions != null && savedMentions.trim().isNotEmpty) {
      _mentionsCtrl.text = savedMentions;
    }

    Map<String, dynamic> safe(dynamic v) {
      if (v is Map<String, dynamic>) return v;
      if (v is Map) return Map<String, dynamic>.from(v);
      return {};
    }

    final client = safe(d['client']);
    _clientName = client['name'] ?? '';
    _clientAddress = client['address'] ?? '';
    _clientEmail = client['email'] ?? '';
    _clientPhone = (client['phone'] ?? '').toString();

    final company = safe(d['company']);
    _companyName = company['name'] ?? _companyName;
    _companyAddress = company['address'] ?? _companyAddress;
    _companyPhone = company['phone'] ?? _companyPhone;
    _companyEmail = company['email'] ?? _companyEmail;
    _companySiret = company['siret'] ?? _companySiret;
    _companyRcs = company['rcs'] ?? _companyRcs;
    _companyTva = company['tva'] ?? _companyTva;
    _companyLegalForm = company['formeJuridique'] ?? _companyLegalForm;
    _siteAddress = d['siteAddress'] ?? '';
    _travauxStart = d['travauxStart'] ?? '';
    _travauxDuration = d['travauxDuration'] ?? '';
    _startCtrl.text = _travauxStart;
    _durationCtrl.text = _travauxDuration;

    // Récapitulatif config (global % + TVA + per-lot labels) from metadata.
    final recap = safe(d['recap']);
    final majorations = majorationsDuRecap(recap);
    if (majorations != null) _majorationsDepart(majorations);
    _tvaRate = (recap['tvaRate'] as num?) ?? _tvaRate;
    final tva = safe(recap['tva']);
    _tvaChoix = {for (final k in ['client', 'local', 'travaux', 'commande']) k: '${tva[k] ?? ''}'};
    _acompte = (recap['acompte'] as num?)?.toInt() ?? _acompte;
    _solde = (recap['reglement'] as String?)?.trim().isNotEmpty == true ? recap['reglement'] as String : _solde;
    final lots = safe(d['lots']);
    lots.forEach((roomId, meta) {
      _lotMeta[roomId] = safe(meta);
    });

    setState(() => _isLoadingDetails = true);
    _fetchDetails(d['id'] as String);
  }

  Future<void> _fetchDetails(String quoteId) async {
    try {
      final repo = ref.read(quoteTaskRepositoryProvider);
      final roomsData = await repo.getQuoteRooms(quoteId);

      for (final r in roomsData) {
        final roomId = r['name'] as String;
        _roomOrder.add(roomId);
        _linesByRoom[roomId] = [];

        final tasksData = await repo.getQuoteTasks(r['id'] as String);
        for (final t in tasksData) {
          // The `inputs` JSON keeps the editable fields the user originally
          // entered (qty, tempsHU, tauxHoraire, code, famille, unite). Without
          // it the recap would silently reset every line to qty:1, hiding the
          // user's edits and making "Mettre à jour" look like a no-op.
          final inputs = (t['inputs'] is Map)
              ? Map<String, dynamic>.from(t['inputs'] as Map)
              : <String, dynamic>{};

          final qty = (inputs['quantity'] as num?)?.toDouble() ?? 1.0;
          final moUnit = (t['unit_price_ht'] as num?)?.toDouble() ?? 0.0;
          final fournUnit = (t['total_price_ht'] as num?)?.toDouble() ?? 0.0;
          final fournitures = _storedFournituresSummary(
            inputs: inputs,
            taskQty: qty,
            storedMaterialUnit: fournUnit,
          );
          final tauxHoraire = (inputs['tauxHoraire'] as num?)?.toDouble() ??
              (_hourlyRate > 0 ? _hourlyRate : 0.0);
          final forfaitEnabled = inputs['forfaitEnabled'] == true;
          // On a forfait line the flat price was saved into unit_price_ht (moUnit).
          final forfaitPrice = (inputs['forfaitPrice'] as num?)?.toDouble() ??
              (forfaitEnabled ? moUnit : 0.0);

          double tempsHU = (inputs['tempsHU'] as num?)?.toDouble() ?? 0.0;
          if (!forfaitEnabled && tempsHU == 0 && tauxHoraire > 0) {
            tempsHU = moUnit / tauxHoraire;
          }

          _linesByRoom[roomId]!.add(_DevisLine(
            taskId: t['task_id']?.toString() ?? '',
            label: t['label']?.toString() ?? '',
            code: inputs['code']?.toString() ?? '',
            famille: inputs['famille']?.toString() ?? '',
            unite: inputs['unite']?.toString() ?? 'u',
            parentTaskId: inputs['parentTaskId']?.toString() ?? '',
            qty: qty,
            tempsHU: tempsHU,
            tauxHoraire: tauxHoraire,
            fournituresQty: forfaitEnabled ? 0.0 : fournitures.qty,
            fournituresUnitPrice: forfaitEnabled ? 0.0 : fournitures.unitPrice,
            forfaitEnabled: forfaitEnabled,
            forfaitPrice: forfaitPrice,
            hideFournitures: inputs['hideFournitures'] == true,
            lineType: inputs['lineType']?.toString() ??
                (inputs['variante'] == true ? 'variante' : 'normal'),
            commentaire: inputs['commentaire']?.toString() ?? '',
            fournisseurId: inputs['fournisseurId']?.toString() ?? '',
            fournisseurName: inputs['fournisseurName']?.toString() ?? '',
          ));
        }
      }
    } catch (e) {
      debugPrint('Error loading quote: $e');
    } finally {
      if (mounted) setState(() => _isLoadingDetails = false);
    }
  }

  Future<void> _fetchBusinessInfo() async {
    final user = ref.read(authProvider).value;
    if (user == null) return;
    final userData = await ref.read(userRepositoryProvider).getUser(user.id);
    if (userData == null || !mounted) return;

    final logoUrl = userData['logo_url'] as String?;
    final biz = userData['business_info'] as Map<String, dynamic>?;

    setState(() {
      _logoPath = logoUrl;
      if (biz != null) {
        _companyName = biz['raisonSociale'] ?? _companyName;
        _companyAddress = biz['address'] ?? _companyAddress;
        _companyPhone = biz['phone'] ?? _companyPhone;
        _companyEmail = biz['emailPro'] ?? _companyEmail;
        _companySiret = biz['siret'] ?? _companySiret;
        _companyRcs = biz['rcs'] ?? _companyRcs;
        _companyTva = biz['tva'] ?? _companyTva;
        _companyLegalForm = biz['formeJuridique'] ?? _companyLegalForm;
        // Devis neuf : les frais sont ceux réglés par l'entreprise dans
        // « Mes prix », comme dans l'éditeur du site. Un devis déjà
        // enregistré garde les siens.
        final duCompte = majorationsDuCompte(biz['defaultSurcharges']);
        if (duCompte != null && _idDevis == null && !widget.data.containsKey('id')) {
          _majorationsDepart(duCompte);
        }
        final daily = (biz['dailyRate'] as num?)?.toDouble() ?? 0.0;
        final hpd = (biz['hoursPerDay'] as num?)?.toDouble() ?? 8.0;
        if (daily > 0 && hpd > 0) {
          _hourlyRate = daily / hpd;
          // Backfill tauxHoraire on lines that still have 0
          for (final lines in _linesByRoom.values) {
            for (final l in lines) {
              if (l.tauxHoraire == 0) l.tauxHoraire = _hourlyRate;
            }
          }
        }
      }
    });
  }

  // ── Totals ───────────────────────────────────────────────────────────────────
  double get _grandTotalMO => _linesByRoom.values
      .expand((l) => l)
      .where((l) => !l.isVariante)
      .fold(0.0, (s, l) => s + l.totalMO);

  double get _grandTotalFournitures => _linesByRoom.values
      .expand((l) => l)
      .where((l) => !l.isVariante)
      .fold(0.0, (s, l) => s + l.totalFournitures);

  /// HT of a single lot (room) = its MO + billed fournitures (charge/attente
  /// lines contribute 0 via the line getters).
  double _lotTotalHT(String roomId) =>
      (_linesByRoom[roomId] ?? const []).fold(0.0, (s, l) => s + l.totalCompte);

  /// Sum of all lot totals (before global %).
  double get _subtotalLots => _grandTotalMO + _grandTotalFournitures;

  // Les frais, calculés comme sur le site (frais_calcul.dart).
  ({List<LigneMajoration> lignes, double total, double totalHt}) get _calculFrais =>
      calculerMajorations(_subtotalLots, _majorations);

  /// TOTAL GÉNÉRAL H.T. = lots + the three provisions.
  double get _grandTotalGeneralHT => _calculFrais.totalHt;

  double get _tvaAmount => _grandTotalGeneralHT * _tvaRate / 100;
  double get _grandTotalTTC => _grandTotalGeneralHT + _tvaAmount;

  // ── Save ─────────────────────────────────────────────────────────────────────
  Future<void> _generateQuote() async {
    if (_isSaving) return;
    if (_devisFige) {
      _snack(devisSigneNonModifiable, error: true);
      return;
    }
    setState(() => _isSaving = true);

    final user = ref.read(authProvider).value;
    if (user == null) {
      ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Utilisateur non connecté')));
      setState(() => _isSaving = false);
      return;
    }

    final existingId = _idDevis;
    // Premier enregistrement : le numéro est repris à ce moment-là.
    if (existingId == null) {
      try {
        await _numeroDefinitif(user.id);
      } catch (e) {
        if (mounted) {
          setState(() => _isSaving = false);
          _snack(
              messageErreur(e,
                  defaut:
                      "Le devis n'a pas pu être enregistré. Vérifiez la connexion et réessayez."),
              error: true);
        }
        return;
      }
    }
    final quoteData = _buildQuoteData();

    // Server-side plan-limit gate (see supabase/migrations/0006_subscription_plans.sql):
    // creating a brand-new devis is checked against the plan's monthly quote
    // count; a manual save on an already-created devis is checked against the
    // trial's one-quote/10-edits cap. Both are no-ops (allowed: true) for
    // paid/unlimited plans and for users past the trial.
    final limits = ref.read(planLimitsProvider);
    final limitResult = existingId == null
        ? await limits.canCreateQuote()
        : await limits.canSaveQuote(existingId);
    if (!limitResult.allowed) {
      if (mounted) {
        setState(() => _isSaving = false);
        await showDialog<void>(
          context: context,
          // Neutral wording on purpose: nothing is sold in the app, so no
          // invitation to buy a plan (App Store 3.1.3(f)). The server's own
          // reason text may suggest upgrading, hence not shown here.
          builder: (ctx) => AlertDialog(
            title: const Text('Limite atteinte'),
            content: const Text(
                'Vous avez atteint la limite de votre formule actuelle pour cette action.'),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Fermer'),
              ),
            ],
          ),
        );
      }
      return;
    }

    try {
      final quoteId = await ref
          .read(quoteRepositoryProvider)
          .saveQuote(user.id, quoteData, quoteId: existingId);

      if (mounted) {
        ref.read(quoteCreationProvider.notifier).reset();
        if (existingId != null) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text('Devis mis à jour'),
              backgroundColor: ProC.encre,
            ),
          );
        }
        context.go('/quote/success', extra: {
          'quoteId': quoteId,
          'quoteData': {...quoteData, 'id': quoteId},
        });
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(messageErreur(e))));
      }
    } finally {
      if (mounted) setState(() => _isSaving = false);
    }
  }

  // Construit la map `quoteData` (sans enregistrer) — réutilisée par
  // l'enregistrement ET l'aperçu PDF, pour un rendu identique.
  Map<String, dynamic> _buildQuoteData() {
    // Convert lines back to ExpenseItem format for saving
    final expensesMap = <String, List<Map<String, dynamic>>>{};
    // tasksMap.<room>.<taskId>.inputs is what the repo persists into
    // quote_tasks.inputs — the recap reads it back on next open, so the
    // editable fields must round-trip through here or "Mettre à jour" loses them.
    final tasksMap = <String, Map<String, Map<String, dynamic>>>{};

    // When the user came in via the full edit-flow (room→tasks→recap),
    // the provider holds the rich per-task state (selectedFournitures,
    // selectedProducts, note, photoPaths) that the recap's _DevisLine
    // doesn't track. Merge it back so update doesn't drop fournitures.
    final providerTasks = ref.read(quoteCreationProvider).roomTasks;
    _linesByRoom.forEach((roomId, lines) {
      expensesMap[roomId] = lines
          .map((l) => {
                'id': l.taskId,
                'title': l.label,
                // Forfait: the whole flat price rides in laborCost at qty 1, with no
                // fournitures — matches how room_task_screen emits a forfait line.
                'laborCost': l.forfaitEnabled ? l.forfaitPrice : l.moUnitPrice,
                'materialCost': l.forfaitEnabled ? 0.0 : l.fournituresUnitPrice,
                'materialQuantity':
                    l.forfaitEnabled ? 0.0 : l.billedFournituresQty,
                'quantity': l.forfaitEnabled ? 1.0 : l.qty,
                'unite': l.unite,
                'code': l.code,
                'famille': l.famille,
                'tempsHU': l.forfaitEnabled ? 0.0 : l.tempsHU,
                'tauxHoraire': l.forfaitEnabled ? 0.0 : l.tauxHoraire,
                // Standalone fourniture vs ouvrage, and the special line types — the
                // PDF needs these to split MO/Fournitures and render à charge/en attente.
                'isFourniture': l.isFourniture,
                'hideFournitures': l.hideFournitures,
                'lineType': l.lineType,
                'variante': l.isVariante,
                'commentaire': l.commentaire,
                'fournisseurId': l.fournisseurId,
                'fournisseurName': l.fournisseurName,
                'isComment': l.isComment,
              })
          .toList();
      final perRoomProvider = (providerTasks[roomId] is Map)
          ? Map<String, dynamic>.from(providerTasks[roomId] as Map)
          : <String, dynamic>{};

      tasksMap[roomId] = {
        for (final l in lines)
          l.taskId: () {
            final prior = (perRoomProvider[l.taskId] is Map)
                ? Map<String, dynamic>.from(perRoomProvider[l.taskId] as Map)
                : <String, dynamic>{};
            final priorInputs = (prior['inputs'] is Map)
                ? Map<String, dynamic>.from(prior['inputs'] as Map)
                : <String, dynamic>{};
            final selectedFournitures = (prior['selectedFournitures'] is Map)
                ? Map<String, dynamic>.from(prior['selectedFournitures'] as Map)
                : <String, dynamic>{};
            if (!l.forfaitEnabled &&
                selectedFournitures.length == 1 &&
                l.billedFournituresQty > 0) {
              final key = selectedFournitures.keys.first;
              final item = selectedFournitures[key];
              if (item is Map) {
                selectedFournitures[key] = {
                  ...Map<String, dynamic>.from(item),
                  'quantity': l.billedFournituresQty,
                };
              }
            }
            // Recap-level edits win; preserve everything else from the
            // earlier edit-flow state so fournitures/products/notes survive.
            return <String, dynamic>{
              ...prior,
              'taskId': l.taskId,
              'label': l.label,
              'selectedFournitures': selectedFournitures,
              'inputs': {
                ...priorInputs,
                'quantity': l.qty,
                'tempsHU': l.tempsHU,
                'tauxHoraire': l.tauxHoraire,
                'unite': l.unite,
                'code': l.code,
                'famille': l.famille,
                'parentTaskId': l.parentTaskId,
                'forfaitEnabled': l.forfaitEnabled,
                'forfaitPrice': l.forfaitPrice,
                'fournituresQty': l.billedFournituresQty,
                'fournituresUnitPrice': l.fournituresUnitPrice,
                'fournituresTotal': l.totalFournitures,
                'hideFournitures': l.hideFournitures,
                'lineType': l.lineType,
                'variante': l.isVariante,
                'commentaire': l.commentaire,
                'fournisseurId': l.fournisseurId,
                'fournisseurName': l.fournisseurName,
              },
              'hours': l.tempsHU,
              'quantity': l.qty,
              'tauxHoraire': l.tauxHoraire,
              'unite': l.unite,
              'code': l.code,
              'famille': l.famille,
              'parentTaskId': l.parentTaskId,
              'lineType': l.lineType,
                'variante': l.isVariante,
              'commentaire': l.commentaire,
              'fournisseurId': l.fournisseurId,
              'fournisseurName': l.fournisseurName,
              'forfaitEnabled': l.forfaitEnabled,
              'forfaitPrice': l.forfaitPrice,
              'fournituresQty': l.billedFournituresQty,
              'fournituresUnitPrice': l.fournituresUnitPrice,
              'fournituresTotal': l.totalFournitures,
              'hideFournitures': l.hideFournitures,
            };
          }(),
      };
    });

    // The chantier this devis belongs to. When the flow started from a chantier
    // (chantier_devis_screen → _createDevis → setChantierId), the id lives in the
    // creation provider. Editing an existing devis carries it in widget.data.
    // Without this, saveQuote auto-creates an *orphan* chantier and the devis
    // tasks never surface under the real chantier (planner/dashboard show none).
    final effectiveChantierId = (widget.data['chantier_id'] as String?) ??
        ref.read(quoteCreationProvider).chantierId;

    final quoteData = {
      'quoteNumber': _quoteNumber,
      'createdAt': DateTime.now().toIso8601String(),
      'validity': _quoteValidity,
      'date': _quoteDate,
      'client': {
        'name': _clientName,
        'address': _clientAddress,
        'email': _clientEmail,
        if (_clientPhone.isNotEmpty) 'phone': _clientPhone,
      },
      // Un devis déjà envoyé le reste quand on le réenregistre.
      if (_statut != null && _statut!.isNotEmpty && _statut != 'Draft') 'status': _statut,
      'company': {
        'name': _companyName,
        'address': _companyAddress,
        'phone': _companyPhone,
        'email': _companyEmail,
        'siret': _companySiret,
        'rcs': _companyRcs,
        'tva': _companyTva,
        'formeJuridique': _companyLegalForm,
        // Public logo URL so the client signature website can show the
        // entreprise's real logo instead of the default Koji mark.
        'logo': _logoPath,
      },
      'siteAddress': _siteAddress,
      'travauxStart': _startCtrl.text.trim(),
      'travauxDuration': _durationCtrl.text.trim(),
      'mentions': _mentionsCtrl.text.trim(),
      'expenses': expensesMap,
      'tasks': tasksMap,
      // Per-lot HT (roomId → € HT) so the PDF récapitulatif can list each lot.
      'lotTotals': {
        for (final roomId in _roomOrder) roomId: _lotTotalHT(roomId),
      },
      'totals': {
        'moHT': _grandTotalMO,
        'fournituresHT': _grandTotalFournitures,
        'subtotalLots': _subtotalLots,
        // Frais montrés au client (les frais cachés comptent dans 'ht').
        'majorations': majorationsPourPdf(_calculFrais.lignes),
        // 'ht' is the TOTAL GÉNÉRAL HT (lots + provisions) — the figure shown on
        // the devis and stored in quotes.total_ht.
        'ht': _grandTotalGeneralHT,
        'tvaRate': _tvaRate,
        'tva': _tvaAmount,
        'ttc': _grandTotalTTC,
        'autoliquidation': _autoliquidation,
      },
      'mentionTva': _suiviWeb?['mentionTva'] == true,
      // Récapitulatif config + per-lot labels, persisted in quote metadata.
      'recap': {
        // Tous les frais, au format du site (relus par le site et le PDF du
        // client) ; les trois pourcentages pour les versions d'avant.
        'surcharges': [for (final m in _majorations) m.enJson()],
        ...anciensPourcentages(_majorations),
        'tvaRate': _tvaRate,
        'acompte': _acompte,
        'reglement': _solde,
        'tva': {..._tvaChoix, 'client': _clientTva},
        'autoliquidation': _autoliquidation,
      },
      'lots': {
        for (final entry in _lotMeta.entries) entry.key: entry.value,
      },
      if (effectiveChantierId != null) 'chantier_id': effectiveChantierId,
    };

    return quoteData;
  }

  Future<Uint8List?> _pdfDuSite({bool enregistrer = true}) async {
    try {
      if (enregistrer) await _enregistrerAuto();
      final id = _idDevis;
      if (id == null) return null;
      // type « quote » (audit signature n° 7) : même gabarit que « devis »,
      // mais un devis signé est servi tel qu'il a été signé (exemplaire
      // conservé par le serveur, lot B), jamais refabriqué.
      final bytes = await ref.read(kojiProApiProvider).getBytes('/api/quotes/$id/documents', query: {'type': 'quote', 'format': 'pdf'});
      return bytes.length > 4 ? bytes : null;
    } catch (_) {
      return null;
    }
  }

  // ── Aperçu PDF : génère le devis (sans enregistrer) et l'ouvre en aperçu ────
  /// Devis signé sur place (PRO-03.7), pour l'imprimer tel que signé.
  Map<String, dynamic>? _devisSigneSurPlace;

  Future<void> _previewPdf([Map<String, dynamic>? donnees]) async {
    // Une seule source (audit signature n° 7) : le PDF du serveur, celui qui
    // part au client et qui est signé. Plus de PDF fabriqué par l'app pour
    // l'aperçu : sans réseau, l'aperçu n'est pas possible.
    final site = await _pdfDuSite(enregistrer: donnees == null);
    if (site != null) {
      await Printing.layoutPdf(onLayout: (_) async => site, name: 'Devis_$_quoteNumber.pdf');
      return;
    }
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text(messageApercuIndisponible)));
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  @override
  Widget build(BuildContext context) {
    if (_vueDetaillee || _isLoadingDetails) return _buildRecapDetaille();
    if (_enSuivi) return _buildSuivi();
    // Le premier message de Koji suit le devis chargé (sans IA).
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _conversation.accueillir();
      final visite = _visite;
      if (visite != null && !_visiteEnvoyee && !_conversation.tours.any((t) => t.role == 'user')) {
        _visiteEnvoyee = true;
        _conversation.envoyer('${visite['demande'] ?? ''}');
      }
      final demande = _demandeKP;
      if (demande != null && !_demandeEnvoyee && !_conversation.tours.any((t) => t.role == 'user')) {
        _demandeEnvoyee = true;
        _conversation.envoyer('${demande['texte'] ?? ''}');
      }
    });
    final titre = 'Devis $_quoteNumber';
    final sousTitre = [_siteAddress, _clientName]
        .map((x) => x.trim())
        .where((x) => x.isNotEmpty && x != 'Client')
        .join(' · ');
    return ProDevisGuideView(
      titre: titre,
      sousTitre: sousTitre.isEmpty ? 'Brouillon' : sousTitre,
      conversation: _conversation,
      donnees: _guide,
      totalHt: _grandTotalGeneralHT,
      totalTtc: _grandTotalTTC,
      sousTotal: _subtotalLots,
      frais: _frais,
      onFrais: _basculerFrais,
      onRetour: () => context.pop(),
      onEnvoyer: _isSaving ? () {} : _ouvrirEnvoi,
      onChange: () => setState(() {}),
      onAjouterOuvrage: _addOuvrageToLot,
      onAjouterFourniture: _addFournitureToLot,
      onAjouterLot: _addLot,
      onSupprimer: _removeLine,
      onEditionDetaillee: () => setState(() => _vueDetaillee = true),
      onApercu: _previewPdf,
      // Nouvelle version d'un devis envoyé (après « Modifier ») : l'écran
      // Versions montre les écarts et propose le message (PRO-03.6).
      onVersions: _editionApresEnvoi ? () => _ouvrirVersions(_devisSuivi) : null,
      choisirPhoto: _photoPourKoji,
      questionTva: _decisionTva.question.isNotEmpty && _linesByRoom.values.any((l) => l.isNotEmpty) ? questionTva(_decisionTva.question, _clientTva) : null,
      onReponseTva: (valeur) => confirmationTva(_appliquerTva({..._tvaChoix, 'client': _clientTva, 'local': valeur}),
          client: _clientTva, nom: _clientName == 'Client' ? '' : _clientName),
      tauxTva: _decisionTva.question.isNotEmpty ? 'TVA ?' : libelleTauxCourt(_tvaRate, autoliquidation: _autoliquidation),
      onTva: _ouvrirTva,
    );
  }

  // Ancienne vue détaillée du devis : client, dates, lots complets
  // (sous-ouvrages, notes, forfaits), provisions, mentions.
  Widget _buildRecapDetaille() {
    return PopScope(
      canPop: !_vueDetaillee,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) setState(() => _vueDetaillee = false);
      },
      child: Scaffold(
      backgroundColor: ProC.page,
      appBar: ProEnTete(
        titre: 'Récapitulatif du devis',
        sousTitre: 'Client, dates, provisions et mentions',
        onRetour: () => _vueDetaillee
            ? setState(() => _vueDetaillee = false)
            : context.pop(),
        actions: [
          // Aperçu PDF — voir le devis tel qu'il sera, avant de le générer.
          IconButton(
            icon: const Icon(Icons.visibility_outlined, color: ProC.encre, size: 22),
            tooltip: 'Aperçu PDF',
            onPressed: _previewPdf,
          ),
          // Discussion with the client — only meaningful once the devis exists
          // (has an id), since messages are keyed by quote id.
          if ((widget.data['id'] as String?)?.isNotEmpty == true)
            IconButton(
              icon: const Icon(Icons.forum_outlined, color: ProC.encre, size: 22),
              tooltip: 'Discussion',
              onPressed: () => context.push('/quote/messages', extra: {
                'quoteId': widget.data['id'],
                'clientName': _clientName,
              }),
            ),
        ],
      ),
      body: _isLoadingDetails
          ? const Center(child: CircularProgressIndicator())
          : SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(16, 20, 16, 120),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  // ── Info banner ───────────────────────────────────────
                  _buildInfoBanner(),
                  const SizedBox(height: 20),

                  // ── Header card ───────────────────────────────────────
                  _buildHeaderCard(),
                  const SizedBox(height: 16),

                  // ── Travaux (mandatory legal info) ────────────────────
                  _buildTravauxCard(),
                  const SizedBox(height: 24),

                  // ── KOJI devis table ──────────────────────────────────
                  if (_linesByRoom.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 24),
                      child: Center(
                        child: Text(
                            'Aucun lot. Ajoutez un lot pour commencer.',
                            style: TextStyle(color: ProC.gris)),
                      ),
                    )
                  else
                    ..._roomOrder.where((r) => _linesByRoom.containsKey(r)).map(
                          (roomId) => _buildRoomSection(roomId),
                        ),

                  // ── Ajouter un lot (pièce / zone / phase) ─────────────
                  _buildAddLotButton(),

                  const SizedBox(height: 24),

                  // ── Grand totals ──────────────────────────────────────
                  _buildTotalsCard(),
                  const SizedBox(height: 24),

                  // ── Notes & mentions (editable) ───────────────────────
                  _buildMentionsCard(),
                ],
              ),
            ),
      bottomNavigationBar: _buildBottomBar(),
      ),
    );
  }

  // ── Notes & mentions (editable per devis) ───────────────────────────────────
  Widget _buildMentionsCard() {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        borderRadius: BorderRadius.circular(2),
        border: Border.all(color: ProC.trait),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Row(
            children: [
              Icon(Icons.notes_outlined, size: 18, color: ProC.encre),
              SizedBox(width: 8),
              Text('Notes & mentions',
                  style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.bold,
                      color: ProC.encre)),
            ],
          ),
          const SizedBox(height: 4),
          const Text(
            'Conditions de paiement, délais, validité, réserves… Ce texte apparaît sur le devis.',
            style: TextStyle(fontSize: 12, color: ProC.gris),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _mentionsCtrl,
            maxLines: null,
            minLines: 4,
            keyboardType: TextInputType.multiline,
            style: const TextStyle(fontSize: 13, color: ProC.encre),
            decoration: InputDecoration(
              hintText: 'Saisissez vos mentions personnalisées…',
              filled: true,
              fillColor: ProC.doux,
              contentPadding: const EdgeInsets.all(12),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(2),
                borderSide: const BorderSide(color: ProC.trait),
              ),
              focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(2),
                borderSide: const BorderSide(color: ProC.encre),
              ),
            ),
          ),
        ],
      ),
    );
  }

  // ── Info banner ───────────────────────────────────────────────────────────────
  Widget _buildInfoBanner() {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: ProC.doux,
        borderRadius: BorderRadius.circular(2),
        border: Border.all(color: ProC.trait),
      ),
      child: Row(
        children: [
          const Icon(Icons.edit_note, size: 16, color: ProC.encre),
          const SizedBox(width: 8),
          const Expanded(
            child: Text(
              'Choisissez le mode de chaque ligne : « Calculé » (Qté × Temps × tarif) ou « Forfait » (prix fixe saisi dans Prix HT). Les totaux se recalculent en temps réel.',
              style: TextStyle(fontSize: 12, color: ProC.encre),
            ),
          ),
          if (_hourlyRate > 0) ...[
            const SizedBox(width: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
              decoration: BoxDecoration(
                color: ProC.doux,
                borderRadius: BorderRadius.circular(2),
              ),
              child: Text(
                '${montant(_hourlyRate)} €/h',
                style: const TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.bold,
                    color: ProC.encre),
              ),
            ),
          ],
        ],
      ),
    );
  }

  // ── Header card ───────────────────────────────────────────────────────────────
  // ── Édition de l'en-tête : entreprise, client, dates, lieu d'exécution ──────
  Future<void> _editHeader() async {
    final nameC = TextEditingController(text: _companyName);
    final addrC = TextEditingController(text: _companyAddress);
    final phoneC = TextEditingController(text: _companyPhone);
    final emailC = TextEditingController(text: _companyEmail);
    final siretC = TextEditingController(text: _companySiret);
    final rcsC = TextEditingController(text: _companyRcs);
    final tvaC = TextEditingController(text: _companyTva);
    final clientNameC = TextEditingController(text: _clientName);
    final clientAddrC = TextEditingController(text: _clientAddress);
    final clientEmailC = TextEditingController(text: _clientEmail);
    final siteC = TextEditingController(text: _siteAddress);
    final validityC = TextEditingController(text: _quoteValidity);

    Widget field(String label, TextEditingController c,
            {TextInputType? kb}) =>
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: TextField(
            controller: c,
            keyboardType: kb,
            decoration: InputDecoration(
              labelText: label,
              isDense: true,
              border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(2)),
            ),
          ),
        );

    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(2)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => Padding(
          padding: EdgeInsets.only(
            left: 16,
            right: 16,
            top: 16,
            bottom: MediaQuery.of(ctx).viewInsets.bottom + 16,
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Expanded(
                      child: Text('Modifier l\'en-tête',
                          style: TextStyle(
                              fontSize: 16, fontWeight: FontWeight.bold)),
                    ),
                    // Logo
                    GestureDetector(
                      onTap: () async {
                        await _pickAndUploadLogo();
                        setLocal(() {});
                      },
                      child: Container(
                        width: 48,
                        height: 48,
                        decoration: BoxDecoration(
                          color: ProC.doux,
                          borderRadius: BorderRadius.circular(2),
                          image: _logoPath != null
                              ? DecorationImage(
                                  image: NetworkImage(_logoPath!),
                                  fit: BoxFit.cover)
                              : null,
                        ),
                        child: _logoPath == null
                            ? const Icon(Icons.add_a_photo_outlined,
                                size: 20, color: ProC.gris)
                            : null,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                const Text('ENTREPRISE',
                    style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w800,
                        color: ProC.gris)),
                const SizedBox(height: 8),
                field('Nom de l\'entreprise', nameC),
                field('Adresse', addrC),
                field('Téléphone', phoneC, kb: TextInputType.phone),
                field('Email', emailC, kb: TextInputType.emailAddress),
                field('SIRET', siretC),
                field('RCS / SIREN', rcsC),
                field('N° TVA', tvaC),
                const SizedBox(height: 6),
                const Text('CLIENT',
                    style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w800,
                        color: ProC.gris)),
                const SizedBox(height: 8),
                field('Nom du client', clientNameC),
                field('Adresse du client', clientAddrC),
                field('Email du client', clientEmailC,
                    kb: TextInputType.emailAddress),
                const SizedBox(height: 6),
                const Text('DEVIS',
                    style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w800,
                        color: ProC.gris)),
                const SizedBox(height: 8),
                field('Lieu d\'exécution', siteC),
                field('Validité', validityC),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: TextButton(
                        onPressed: () => Navigator.pop(ctx, false),
                        child: const Text('Annuler'),
                      ),
                    ),
                    Expanded(
                      child: ElevatedButton(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: ProC.jaune,
                          foregroundColor: ProC.encre,
                        ),
                        onPressed: () => Navigator.pop(ctx, true),
                        child: const Text('Enregistrer'),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (ok != true) return;
    setState(() {
      _companyName = nameC.text.trim();
      _companyAddress = addrC.text.trim();
      _companyPhone = phoneC.text.trim();
      _companyEmail = emailC.text.trim();
      _companySiret = siretC.text.trim();
      _companyRcs = rcsC.text.trim();
      _companyTva = tvaC.text.trim();
      _clientName = clientNameC.text.trim().isEmpty
          ? _clientName
          : clientNameC.text.trim();
      _clientAddress = clientAddrC.text.trim();
      _clientEmail = clientEmailC.text.trim();
      _siteAddress = siteC.text.trim();
      _quoteValidity = validityC.text.trim().isEmpty
          ? _quoteValidity
          : validityC.text.trim();
    });
  }

  // Choisit un logo dans la galerie et l'upload — met à jour _logoPath.
  Future<void> _pickAndUploadLogo() async {
    final user = ref.read(authProvider).value;
    if (user == null) return;
    try {
      final img =
          await ImagePicker().pickImage(source: ImageSource.gallery);
      if (img == null) return;
      final url = await ref
          .read(userRepositoryProvider)
          .uploadBusinessLogo(user.id, img.path);
      if (url != null && mounted) setState(() => _logoPath = url);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(messageErreur(e))));
      }
    }
  }

  Widget _buildHeaderCard() {
    return InkWell(
      onTap: _editHeader,
      borderRadius: BorderRadius.circular(2),
      child: Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        borderRadius: BorderRadius.circular(2),
        
      ),
      child: Column(
        children: [
          // Indice d'édition : tout l'en-tête est modifiable au tap.
          const Row(
            children: [
              Spacer(),
              Icon(Icons.edit_outlined, size: 15, color: ProC.gris),
            ],
          ),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Logo
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: _logoPath != null
                      ? Colors.white
                      : ProC.encre,
                  borderRadius: BorderRadius.circular(2),
                  image: _logoPath != null
                      ? DecorationImage(
                          image: NetworkImage(_logoPath!), fit: BoxFit.cover)
                      : null,
                ),
                child: _logoPath == null
                    ? Icon(
                        Icons.business,
                        color: Theme.of(context).colorScheme.surface,
                        size: 22,
                      )
                    : null,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(_companyName,
                        style: const TextStyle(
                            fontWeight: FontWeight.bold,
                            fontSize: 15,
                            color: ProC.encre)),
                    const SizedBox(height: 2),
                    Text(_companyAddress,
                        style: const TextStyle(
                            fontSize: 11, color: ProC.gris)),
                    Text(_companyPhone,
                        style: const TextStyle(
                            fontSize: 11, color: ProC.gris)),
                  ],
                ),
              ),
              // Quote number box
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                decoration: BoxDecoration(
                  color: ProC.doux,
                  borderRadius: BorderRadius.circular(2),
                ),
                child: Column(
                  children: [
                    const Text('DEVIS N°',
                        style:
                            TextStyle(fontSize: 8, color: ProC.gris)),
                    Text(_quoteNumber,
                        style: const TextStyle(
                            fontWeight: FontWeight.bold,
                            fontSize: 11,
                            color: ProC.encre)),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          const Divider(height: 1, color: ProC.doux),
          const SizedBox(height: 12),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('CLIENT',
                      style: TextStyle(
                          fontSize: 9,
                          fontWeight: FontWeight.bold,
                          color: ProC.gris)),
                  const SizedBox(height: 4),
                  Text(_clientName,
                      style: const TextStyle(
                          fontWeight: FontWeight.bold,
                          fontSize: 13,
                          color: ProC.encre)),
                  if (_clientAddress.isNotEmpty)
                    Text(_clientAddress,
                        style: const TextStyle(
                            fontSize: 11, color: ProC.gris)),
                ],
              ),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  const Text('DATE',
                      style: TextStyle(
                          fontSize: 9,
                          fontWeight: FontWeight.bold,
                          color: ProC.gris)),
                  Text(_quoteDate,
                      style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: ProC.encre)),
                  const SizedBox(height: 4),
                  const Text('VALIDITÉ',
                      style: TextStyle(
                          fontSize: 9,
                          fontWeight: FontWeight.bold,
                          color: ProC.gris)),
                  Text(_quoteValidity,
                      style: const TextStyle(
                          fontSize: 12, color: ProC.encre)),
                ],
              ),
            ],
          ),
          if (_siteAddress.isNotEmpty) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: ProC.doux,
                borderRadius: BorderRadius.circular(2),
                border: Border.all(color: ProC.doux),
              ),
              child: Row(
                children: [
                  const Icon(Icons.location_on_outlined,
                      size: 14, color: ProC.gris),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(_siteAddress,
                        style: const TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: ProC.encre)),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
      ),
    );
  }

  // ── Travaux card: lieu (read-only) + dates (editable, mandatory mentions) ─────
  Widget _buildTravauxCard() {
    final lieu = _siteAddress.isNotEmpty ? _siteAddress : _clientAddress;
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        borderRadius: BorderRadius.circular(2),
        
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('TRAVAUX',
              style: TextStyle(
                  fontSize: 9,
                  fontWeight: FontWeight.bold,
                  color: ProC.gris)),
          const SizedBox(height: 8),
          Row(
            children: [
              const Icon(Icons.place_outlined,
                  size: 14, color: ProC.gris),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  lieu.isNotEmpty
                      ? 'Lieu d\'exécution : $lieu'
                      : 'Lieu d\'exécution : —',
                  style:
                      const TextStyle(fontSize: 12, color: ProC.encre),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _startCtrl,
                  keyboardType: TextInputType.datetime,
                  style: const TextStyle(fontSize: 13),
                  decoration: InputDecoration(
                    labelText: 'Date de début',
                    hintText: 'jj/mm/aaaa',
                    isDense: true,
                    border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(2)),
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: TextField(
                  controller: _durationCtrl,
                  style: const TextStyle(fontSize: 13),
                  decoration: InputDecoration(
                    labelText: 'Durée des travaux',
                    hintText: 'ex : 3 semaines',
                    isDense: true,
                    border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(2)),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  // ── Room section ──────────────────────────────────────────────────────────────
  // ── Édition rapide depuis le récapitulatif (logique type Odoo) ─────────────
  // Toutes les insertions placent la nouvelle ligne EN HAUT du lot (index 0) et
  // déclenchent un setState : la ligne ajoutée est donc immédiatement visible,
  // jamais « cachée au milieu » comme le signalait le client.

  int _idSeed = 0;
  String _newId(String prefix) {
    _idSeed++;
    return '${prefix}_${DateTime.now().millisecondsSinceEpoch}_$_idSeed';
  }

  void _insertLineAtTop(String roomId, _DevisLine line) {
    setState(() {
      final lines = _linesByRoom.putIfAbsent(roomId, () => []);
      if (!_roomOrder.contains(roomId)) _roomOrder.add(roomId);
      lines.insert(0, line);
    });
  }

  void _removeLine(String roomId, _DevisLine line) {
    setState(() {
      final lines = _linesByRoom[roomId];
      if (lines == null) return;
      // Détacher d'éventuels sous-ouvrages pour ne pas les rendre orphelins.
      for (final l in lines) {
        if (l.parentTaskId == line.taskId) l.parentTaskId = '';
      }
      lines.remove(line);
      if (lines.isEmpty) {
        _linesByRoom.remove(roomId);
        _roomOrder.remove(roomId);
      }
    });
  }

  void _snack(String message, {bool error = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(message),
      backgroundColor: error ? ProC.alerte : ProC.encre,
    ));
  }

  // ── Ajouter / créer un LOT (pièce, zone, phase…) ───────────────────────────
  Future<void> _addLot() async {
    final titleCtrl = TextEditingController();
    final defaultNumber = _roomOrder.length + 1;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Nouveau lot'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text(
              'Un lot peut regrouper un type de travaux, une pièce, une zone ou une phase de chantier.',
              style: TextStyle(fontSize: 12, color: ProC.gris),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: titleCtrl,
              autofocus: true,
              decoration: const InputDecoration(
                labelText: 'Titre du lot',
                hintText: 'Ex. Peinture, Salle de bain, Phase 1…',
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Annuler')),
          TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Créer')),
        ],
      ),
    );
    if (ok != true) return;
    final title = titleCtrl.text.trim();
    if (title.isEmpty) {
      _snack('Titre du lot requis', error: true);
      return;
    }
    final roomId = _newId('lot');
    setState(() {
      // Nouveau lot inséré EN HAUT pour rester visible immédiatement.
      _roomOrder.insert(0, roomId);
      _linesByRoom[roomId] = [];
      _lotMeta[roomId] = {'number': defaultNumber, 'title': title};
    });
    _snack('Lot « $title » créé');
  }

  // ── Ajouter un commentaire / une note dans un lot ──────────────────────────
  Future<void> _addComment(String roomId) async {
    final ctrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Ajouter un commentaire'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          maxLines: 3,
          decoration: const InputDecoration(
            hintText: 'Note visible sur le devis…',
          ),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Annuler')),
          TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Ajouter')),
        ],
      ),
    );
    if (ok != true) return;
    final text = ctrl.text.trim();
    if (text.isEmpty) return;
    _insertLineAtTop(
      roomId,
      _DevisLine(
        taskId: _newId('comment'),
        label: text,
        commentaire: text,
        qty: 0,
      ),
    );
    _snack('Commentaire ajouté');
  }

  // ── Ajouter un ouvrage depuis l'historique (bibliothèque) ──────────────────
  // Reste DANS le contexte du devis : on n'ouvre PAS l'écran bibliothèque, on
  // propose une feuille « Historique ouvrage » et on insère le choix en haut du
  // lot. Le nouvel ouvrage n'est PAS relié automatiquement à la bibliothèque.
  // Sélecteur d'ouvrage commun aux 3 sources (Historique / Créer / Bibliothèque)
  // — réutilisé par "Ouvrage" et "Sous-ouvrage". Pour la Bibliothèque, on
  // applique le prompt coefficient/réduction comme l'ancien écran "Créer vos
  // ouvrages", et on renvoie un LibraryOuvrage avec le temps effectif.
  Future<LibraryOuvrage?> _pickOuvrage() async {
    return showModalBottomSheet<LibraryOuvrage>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _OuvrageHistorySheet(
        onCreateBlank: () async {
          final created = await _promptNewOuvrage();
          if (!mounted) return;
          if (created != null) Navigator.pop(context, created);
        },
        onOpenLibrary: () async {
          final picked = await Navigator.push<LibraryOuvrage>(
            context,
            MaterialPageRoute(
              builder: (_) => const OuvrageLibraryScreen(pickMode: true),
            ),
          );
          if (!mounted) return;
          if (picked == null) {
            Navigator.pop(context); // referme la feuille sans sélection
            return;
          }
          final adjusted = await _askCoefficientReduction(picked);
          if (!mounted) return;
          Navigator.pop(context, adjusted ?? picked);
        },
      ),
    );
  }

  // Prompt coefficient (×) et réduction (%) appliqués au temps de l'ouvrage,
  // identique à l'ancien écran. Renvoie un LibraryOuvrage au temps effectif.
  Future<LibraryOuvrage?> _askCoefficientReduction(LibraryOuvrage o) async {
    final coeffCtrl = TextEditingController(
        text: (o.coefficient == 0 ? 1.0 : o.coefficient).toString());
    final reducCtrl = TextEditingController(text: '0');
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(o.designation, style: const TextStyle(fontSize: 16)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text(
              'Ajustez le coefficient et la réduction pour ce chantier. '
              'Le temps de base reste celui de la bibliothèque.',
              style: TextStyle(fontSize: 12, color: ProC.gris),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: coeffCtrl,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: true),
              decoration: const InputDecoration(labelText: 'Coefficient (×)'),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: reducCtrl,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: true),
              decoration: const InputDecoration(labelText: 'Réduction (%)'),
            ),
          ],
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Annuler')),
          TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Ajouter')),
        ],
      ),
    );
    if (ok != true) return null;
    final coeff = double.tryParse(coeffCtrl.text.replaceAll(',', '.')) ?? 1.0;
    final reduc = double.tryParse(reducCtrl.text.replaceAll(',', '.')) ?? 0.0;
    final effectiveTemps = o.tempsHU * coeff * (1 - (reduc / 100.0));
    // Coefficient déjà intégré dans le temps effectif → on le neutralise (1.0).
    return o.copyWith(tempsHU: effectiveTemps, coefficient: 1.0, reduction: 0.0);
  }

  Future<void> _addOuvrageToLot(String roomId) async {
    final selected = await _pickOuvrage();
    if (selected == null) return;
    final coeff = selected.coefficient == 0 ? 1.0 : selected.coefficient;
    _insertLineAtTop(
      roomId,
      _DevisLine(
        // ID propre au devis : pas de lien automatique vers la bibliothèque.
        taskId: _newId('ouvrage'),
        label: selected.designation,
        code: selected.code,
        famille: selected.famille ?? '',
        unite: selected.unite ?? 'u',
        qty: 1.0,
        tempsHU: selected.tempsHU,
        tauxHoraire: selected.tauxHoraire > 0 ? selected.tauxHoraire : _hourlyRate,
        conditionCoeff: coeff,
        commentaire: selected.commentaire ?? '',
      ),
    );
    _snack('Ouvrage ajouté');
  }

  // ── Ajouter un sous-ouvrage rattaché à un ouvrage parent ───────────────────
  // Inséré juste après le parent pour rester visible et regroupé sous lui ; le
  // total de l'ouvrage mère = ligne parent + somme des sous-ouvrages.
  Future<void> _addSousOuvrage(String roomId, String parentTaskId) async {
    final selected = await _pickOuvrage();
    if (selected == null) return;
    final coeff = selected.coefficient == 0 ? 1.0 : selected.coefficient;
    final line = _DevisLine(
      taskId: _newId('ouvrage'),
      label: selected.designation,
      code: selected.code,
      famille: selected.famille ?? '',
      unite: selected.unite ?? 'u',
      parentTaskId: parentTaskId,
      qty: 1.0,
      tempsHU: selected.tempsHU,
      tauxHoraire: selected.tauxHoraire > 0 ? selected.tauxHoraire : _hourlyRate,
      conditionCoeff: coeff,
      commentaire: selected.commentaire ?? '',
    );
    setState(() {
      final lines = _linesByRoom.putIfAbsent(roomId, () => []);
      final parentIdx = lines.indexWhere((l) => l.taskId == parentTaskId);
      if (parentIdx < 0) {
        lines.insert(0, line);
      } else {
        lines.insert(parentIdx + 1, line);
      }
    });
    _snack('Sous-ouvrage ajouté');
  }

  // Formulaire de création rapide d'un nouvel ouvrage (nom, unité, temps, taux).
  // Renvoie un LibraryOuvrage prêt à insérer comme ligne du devis.
  Future<LibraryOuvrage?> _promptNewOuvrage() async {
    final nameC = TextEditingController();
    final tempsC = TextEditingController();
    final tauxC = TextEditingController(text: _hourlyRate.toStringAsFixed(2));
    String unite = 'm²';

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Nouvel ouvrage'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: nameC,
                  autofocus: true,
                  decoration:
                      const InputDecoration(labelText: 'Désignation'),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: unite,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Unité'),
                  items: _uniteOptions
                      .map((u) =>
                          DropdownMenuItem(value: u, child: Text(u)))
                      .toList(),
                  onChanged: (v) => setLocal(() => unite = v ?? unite),
                ),
                const SizedBox(height: 10),
                // En forfait : un seul champ « Prix forfait (€) », pas de taux.
                // Sinon : Temps (h/unité) + Taux horaire.
                TextField(
                  controller: tempsC,
                  keyboardType:
                      const TextInputType.numberWithOptions(decimal: true),
                  decoration: InputDecoration(
                      labelText: unite == 'forfait'
                          ? 'Prix forfait (€)'
                          : 'Temps (h/$unite)'),
                ),
                if (unite != 'forfait') ...[
                  const SizedBox(height: 10),
                  TextField(
                    controller: tauxC,
                    keyboardType:
                        const TextInputType.numberWithOptions(decimal: true),
                    decoration:
                        const InputDecoration(labelText: 'Taux horaire (€/h)'),
                  ),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: const Text('Annuler')),
            TextButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('Créer')),
          ],
        ),
      ),
    );
    if (ok != true) return null;
    final name = nameC.text.trim();
    if (name.isEmpty) return null;
    final entered = double.tryParse(tempsC.text.replaceAll(',', '.')) ?? 0.0;
    // En forfait, le champ saisi est un PRIX : on l'encode comme temps=1 ×
    // taux=prix (coeff 1) → le total de la ligne = ce prix.
    if (unite == 'forfait') {
      return LibraryOuvrage(
        id: '',
        code: '',
        designation: name,
        unite: 'forfait',
        tempsHU: 1.0,
        tauxHoraire: entered,
      );
    }
    return LibraryOuvrage(
      id: '',
      code: '',
      designation: name,
      unite: unite,
      tempsHU: entered,
      tauxHoraire:
          double.tryParse(tauxC.text.replaceAll(',', '.')) ?? _hourlyRate,
    );
  }

  // ── Ajouter une fourniture depuis le module Fournisseurs ───────────────────
  // Chaque fourniture est liée à un fournisseur, un ouvrage (le lot) et une
  // quantité/prix modifiables. La quantité reste éditable ensuite sur la ligne.
  Future<void> _addFournitureToLot(String roomId, {String parentTaskId = ''}) async {
    final selected = await showModalBottomSheet<Fourniture>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => const _FourniturePickerSheet(),
    );
    if (selected == null) return;
    _insertLineAtTop(
      roomId,
      _DevisLine(
        taskId: _newId('fourniture'),
        label: selected.name,
        famille: selected.category,
        unite: selected.conditionnement ?? 'u',
        parentTaskId: parentTaskId,
        qty: 1.0,
        fournisseurId: selected.fournisseurId ?? '',
        fournisseurName: selected.fournisseurName ?? '',
        // La fourniture seule porte son prix dans qty × prix unitaire.
        // billedFournituresQty == qty pour une ligne fourniture.
        fournituresUnitPrice: selected.prixVenteHT,
      ),
    );
    _snack('Fourniture ajoutée');
  }

  // Unités proposées — alignées sur celles d'Odoo / de la bibliothèque
  // (les captures envoyées par le client : m², ml, Forfait, Heures, kg…).
  static const List<String> _uniteOptions = [
    'u',
    'm²',
    'm',
    'ml',
    'm³',
    'h',
    'j',
    'forfait',
    'ens',
    'kg',
    'L',
    '%',
  ];

  // Sélecteur d'unité d'une ligne (au tap sur la pastille d'unité du champ Qté).
  Future<void> _editUnite(_DevisLine line) async {
    final selected = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(2)),
      ),
      builder: (ctx) {
        // Inclure une éventuelle unité personnalisée déjà saisie sur la ligne.
        final options = {
          ..._uniteOptions,
          if (line.unite.isNotEmpty) line.unite,
        }.toList();
        return SafeArea(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Padding(
                padding: EdgeInsets.all(16),
                child: Text('Unité',
                    style:
                        TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
              ),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: options
                    .map((u) => ChoiceChip(
                          label: Text(u),
                          selected: u == line.unite,
                          onSelected: (_) => Navigator.pop(ctx, u),
                        ))
                    .toList(),
              ),
              const SizedBox(height: 8),
              TextButton.icon(
                onPressed: () async {
                  final custom = await _promptCustomUnite();
                  if (custom != null && custom.isNotEmpty && ctx.mounted) {
                    Navigator.pop(ctx, custom);
                  }
                },
                icon: const Icon(Icons.add, size: 16),
                label: const Text('Unité personnalisée'),
              ),
              const SizedBox(height: 12),
            ],
          ),
        );
      },
    );
    if (selected == null) return;
    setState(() => line.unite = selected);
  }

  Future<String?> _promptCustomUnite() async {
    final ctrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Unité personnalisée'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          decoration: const InputDecoration(hintText: 'Ex. m², pack, course…'),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Annuler')),
          TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('OK')),
        ],
      ),
    );
    return ok == true ? ctrl.text.trim() : null;
  }

  // ── Modifier le commentaire d'une ligne ────────────────────────────────────
  Future<void> _editCommentaire(_DevisLine line) async {
    final ctrl = TextEditingController(text: line.commentaire);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Commentaire de la ligne'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          maxLines: 3,
          decoration: const InputDecoration(hintText: 'Détail de la prestation…'),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Annuler')),
          TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Enregistrer')),
        ],
      ),
    );
    if (ok != true) return;
    setState(() {
      line.commentaire = ctrl.text.trim();
      if (line.isComment) line.label = line.commentaire;
    });
  }

  Widget _buildAddLotButton() {
    return Padding(
      padding: const EdgeInsets.only(top: 4, bottom: 4),
      child: OutlinedButton.icon(
        onPressed: _addLot,
        style: OutlinedButton.styleFrom(
          foregroundColor: ProC.encre,
          side: const BorderSide(color: ProC.trait),
          padding: const EdgeInsets.symmetric(vertical: 14),
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(2)),
        ),
        icon: const Icon(Icons.add, size: 18),
        label: const Text('Ajouter un lot',
            style: TextStyle(fontWeight: FontWeight.bold)),
      ),
    );
  }

  Future<void> _confirmRemoveLot(String roomId) async {
    final label = _lotLabel(roomId, _roomOrder.indexOf(roomId) + 1);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Supprimer le lot'),
        content: Text('Supprimer « $label » et toutes ses lignes ?'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Annuler')),
          TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Supprimer',
                  style: TextStyle(color: ProC.alerte))),
        ],
      ),
    );
    if (ok != true) return;
    setState(() {
      _linesByRoom.remove(roomId);
      _roomOrder.remove(roomId);
      _lotMeta.remove(roomId);
    });
    _snack('Lot supprimé');
  }

  // Barre d'ajout rapide à l'intérieur d'un lot (ouvrage, fourniture, note).
  Widget _buildLotActions(String roomId) {
    Widget action(IconData icon, String label, VoidCallback onTap) {
      return Expanded(
        child: TextButton.icon(
          onPressed: onTap,
          style: TextButton.styleFrom(
            foregroundColor: ProC.encre,
            padding: const EdgeInsets.symmetric(vertical: 10),
            visualDensity: VisualDensity.compact,
          ),
          icon: Icon(icon, size: 16),
          label: Text(label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700)),
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      child: Row(
        children: [
          action(Icons.add_box_outlined, 'Ouvrage',
              () => _addOuvrageToLot(roomId)),
          action(Icons.inventory_2_outlined, 'Fourniture',
              () => _addFournitureToLot(roomId)),
          action(Icons.sticky_note_2_outlined, 'Note',
              () => _addComment(roomId)),
        ],
      ),
    );
  }

  // Ligne de commentaire/note (texte seul, sans prix) — éditable / supprimable.
  Widget _buildCommentLine(String roomId, _DevisLine line) {
    return Container(
      margin: const EdgeInsets.fromLTRB(12, 6, 12, 2),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: ProC.doux,
        borderRadius: BorderRadius.circular(2),
        border: Border.all(color: ProC.doux),
      ),
      child: Row(
        children: [
          const Icon(Icons.chat_bubble_outline,
              size: 14, color: ProC.encre),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              line.label,
              style: const TextStyle(
                  fontSize: 12,
                  fontStyle: FontStyle.italic,
                  color: ProC.encre),
            ),
          ),
          InkWell(
            onTap: () => _editCommentaire(line),
            child: const Padding(
              padding: EdgeInsets.all(4),
              child: Icon(Icons.edit_outlined,
                  size: 15, color: ProC.encre),
            ),
          ),
          InkWell(
            onTap: () => _removeLine(roomId, line),
            child: const Padding(
              padding: EdgeInsets.all(4),
              child:
                  Icon(Icons.close, size: 15, color: ProC.encre),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildRoomSection(String roomId) {
    final lines = _linesByRoom[roomId] ?? [];
    final roomTotal = lines.fold(0.0, (s, l) => s + l.totalCompte);

    // Split sous-ouvrages from top-level lines: a line whose parentTaskId
    // matches another line of this room is rendered indented under that parent
    // with a summed "Total ouvrage" (client request — la somme des
    // sous-ouvrages fait le prix de l'ouvrage).
    final ids = lines.map((l) => l.taskId).toSet();
    final childrenByParent = <String, List<_DevisLine>>{};
    final topLines = <_DevisLine>[];
    // Commentaires/notes : rendus à part, en haut du lot (style Odoo).
    final commentLines = <_DevisLine>[];
    for (final l in lines) {
      if (l.isComment) {
        commentLines.add(l);
      } else if (l.parentTaskId.isNotEmpty &&
          l.parentTaskId != l.taskId &&
          ids.contains(l.parentTaskId)) {
        childrenByParent.putIfAbsent(l.parentTaskId, () => []).add(l);
      } else {
        topLines.add(l);
      }
    }

    // Group top-level lines by famille (sous-ouvrages follow their parent).
    final byFamille = <String, List<_DevisLine>>{};
    for (final l in topLines) {
      final fam = l.famille.isEmpty ? 'Général' : l.famille;
      byFamille.putIfAbsent(fam, () => []).add(l);
    }

    return Container(
      margin: const EdgeInsets.only(bottom: 20),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        borderRadius: BorderRadius.circular(2),
        
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Room header
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
            decoration: const BoxDecoration(
              color: ProC.encre,
              borderRadius: BorderRadius.vertical(top: Radius.circular(2)),
            ),
            child: Row(
              children: [
                Flexible(
                  child: Text(
                    _lotLabel(roomId, _roomOrder.indexOf(roomId) + 1),
                    style: TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 16,
                      color: Theme.of(context).colorScheme.surface,
                    ),
                  ),
                ),
                IconButton(
                  visualDensity: VisualDensity.compact,
                  padding: EdgeInsets.zero,
                  constraints: const BoxConstraints(),
                  icon: const Icon(Icons.edit_outlined,
                      size: 16, color: ProC.jaune),
                  onPressed: () =>
                      _editLot(roomId, _roomOrder.indexOf(roomId) + 1),
                ),
                IconButton(
                  visualDensity: VisualDensity.compact,
                  padding: EdgeInsets.zero,
                  constraints: const BoxConstraints(),
                  icon: const Icon(Icons.delete_outline,
                      size: 16, color: ProC.trait),
                  tooltip: 'Supprimer le lot',
                  onPressed: () => _confirmRemoveLot(roomId),
                ),
                const Spacer(),
                Text(
                  '${montant(roomTotal)} €',
                  style: const TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 16,
                      color: ProC.jaune),
                ),
              ],
            ),
          ),

          // ── Commentaires / notes du lot (en haut, style Odoo) ───────────
          ...commentLines.map((c) => _buildCommentLine(roomId, c)),

          // ── Barre d'actions du lot (ajout rapide) ───────────────────────
          _buildLotActions(roomId),

          // Lines by famille
          ...byFamille.entries.map((entry) {
            final famColor = _familleColor(entry.key);
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // LOT label
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                  color: famColor.withValues(alpha: 0.08),
                  child: Row(
                    children: [
                      Container(
                          width: 3,
                          height: 14,
                          color: famColor,
                          margin: const EdgeInsets.only(right: 8)),
                      Text(
                        entry.key.toUpperCase(),
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.bold,
                          color: famColor,
                          letterSpacing: 0.5,
                        ),
                      ),
                    ],
                  ),
                ),
                ...entry.value.map((line) {
                  final children =
                      childrenByParent[line.taskId] ?? const <_DevisLine>[];
                  final childrenTotal = children.fold(
                      0.0, (double s, c) => s + c.totalLigne);
                  final ouvrageTotal = line.totalLigne + childrenTotal;
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      // The parent card displays the SOMME (its own price +
                      // all its sous-ouvrages) — the ouvrage price the client
                      // expects, not the parent's own 0 €.
                      _buildLineCard(
                          roomId, lines.indexOf(line), line, famColor,
                          childrenTotal: childrenTotal),
                      // Sous-ouvrages: indented under their parent ouvrage.
                      ...children.map((c) => Padding(
                            padding: const EdgeInsets.only(left: 20),
                            child: _buildLineCard(
                                roomId, lines.indexOf(c), c, famColor),
                          )),
                      // Somme : prix de l'ouvrage = ligne + sous-ouvrages.
                      if (children.isNotEmpty)
                        Container(
                          margin: const EdgeInsets.fromLTRB(12, 0, 12, 12),
                          padding: const EdgeInsets.symmetric(
                              horizontal: 12, vertical: 10),
                          decoration: BoxDecoration(
                            color: ProC.doux,
                            borderRadius: BorderRadius.circular(2),
                            border:
                                Border.all(color: ProC.trait),
                          ),
                          child: Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Expanded(
                                child: Text(
                                  'TOTAL OUVRAGE — ${line.label}',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.bold,
                                      letterSpacing: 0.3,
                                      color: ProC.encre),
                                ),
                              ),
                              Text(
                                '${montant(ouvrageTotal)} €',
                                style: const TextStyle(
                                    fontSize: 14,
                                    fontWeight: FontWeight.bold,
                                    color: ProC.encre),
                              ),
                            ],
                          ),
                        ),
                    ],
                  );
                }),
              ],
            );
          }),

          const SizedBox(height: 8),
        ],
      ),
    );
  }

  // ── Task line card (mobile-friendly) ─────────────────────────────────────────
  // [childrenTotal] > 0 marks a parent ouvrage: every displayed total includes
  // the somme of its sous-ouvrages so the ouvrage price = sum of sub prices.
  Widget _buildLineCard(
      String roomId, int lineIndex, _DevisLine line, Color famColor,
      {double childrenTotal = 0.0}) {
    final displayTotal = line.totalLigne + childrenTotal;
    return Container(
      margin: const EdgeInsets.fromLTRB(12, 0, 12, 10),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        borderRadius: BorderRadius.circular(2),
        border: Border.all(color: ProC.trait),
        
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // ── Title row ───────────────────────────────────────────────
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 10, 12, 8),
            child: Row(
              children: [
                if (line.code.isNotEmpty) ...[
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: famColor.withValues(alpha: 0.1),
                      borderRadius: BorderRadius.circular(2),
                    ),
                    child: Text(line.code,
                        style: TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.bold,
                            letterSpacing: 0.2,
                            color: famColor)),
                  ),
                  const SizedBox(width: 8),
                ],
                Expanded(
                  child: Text(
                    line.label,
                    style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.bold,
                        color: ProC.encre),
                  ),
                ),
                // Price chip — for charge/attente lines there is no billed total.
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                  decoration: BoxDecoration(
                    color: line.isBillable
                        ? ProC.encre
                        : ProC.trait,
                    borderRadius: BorderRadius.circular(2),
                  ),
                  child: Text(
                    line.isBillable
                        ? '${montant(displayTotal)} €${line.isVariante ? ' · variante' : ''}'
                        : (line.isCharge ? 'À charge' : 'En attente'),
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.bold,
                      color: line.isBillable
                          ? Theme.of(context).colorScheme.surface
                          : ProC.gris,
                    ),
                  ),
                ),
                // Menu de ligne : type de facturation + édition rapide
                // (commentaire, sous-ouvrage, fourniture, suppression).
                PopupMenuButton<String>(
                  padding: EdgeInsets.zero,
                  icon: const Icon(Icons.more_vert,
                      size: 18, color: ProC.gris),
                  onSelected: (v) {
                    switch (v) {
                      case 'normal':
                      case 'charge':
                      case 'attente':
                      case 'variante':
                        setState(() =>
                            _linesByRoom[roomId]![lineIndex].lineType = v);
                        break;
                      case 'comment':
                        _editCommentaire(line);
                        break;
                      case 'sousouvrage':
                        _addSousOuvrage(roomId, line.taskId);
                        break;
                      case 'fourniture':
                        _addFournitureToLot(roomId, parentTaskId: line.taskId);
                        break;
                      case 'delete':
                        _removeLine(roomId, line);
                        break;
                    }
                  },
                  itemBuilder: (_) => [
                    const PopupMenuItem(
                        value: 'comment', child: Text('Commentaire…')),
                    if (!line.isFourniture)
                      const PopupMenuItem(
                          value: 'sousouvrage',
                          child: Text('Ajouter un sous-ouvrage')),
                    const PopupMenuItem(
                        value: 'fourniture',
                        child: Text('Ajouter une fourniture')),
                    const PopupMenuDivider(),
                    const PopupMenuItem(value: 'normal', child: Text('Normale')),
                    const PopupMenuItem(
                        value: 'charge',
                        child: Text('Fourniture à votre charge')),
                    const PopupMenuItem(
                        value: 'attente',
                        child: Text('En attente de votre décision')),
                    const PopupMenuItem(
                        value: 'variante',
                        child: Text('Variante (hors total)')),
                    const PopupMenuDivider(),
                    const PopupMenuItem(
                        value: 'delete',
                        child: Text('Supprimer',
                            style: TextStyle(color: ProC.alerte))),
                  ],
                ),
              ],
            ),
          ),

          // Fournisseur lié (ligne fourniture) — traçabilité du module Fournisseurs.
          if (line.isFourniture && line.fournisseurName.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 6),
              child: Row(
                children: [
                  const Icon(Icons.store_outlined,
                      size: 13, color: ProC.gris),
                  const SizedBox(width: 4),
                  Expanded(
                    child: Text(
                      'Fournisseur : ${line.fournisseurName}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                          fontSize: 11, color: ProC.gris),
                    ),
                  ),
                ],
              ),
            ),

          // Commentaire de ligne (détail de la prestation) — éditable via le menu.
          if (line.commentaire.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
              child: Text(
                line.commentaire,
                style: const TextStyle(
                    fontSize: 12,
                    fontStyle: FontStyle.italic,
                    color: ProC.gris),
              ),
            ),

          // A non-billable line shows a tag and hides the qty/temps editor.
          if (!line.isBillable)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 10),
              child: Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                decoration: BoxDecoration(
                  color: ProC.doux,
                  borderRadius: BorderRadius.circular(2),
                  border: Border.all(color: ProC.doux),
                ),
                child: Text(
                  line.isCharge
                      ? 'Fourniture à votre charge — non facturée'
                      : 'En attente de votre décision — non chiffrée',
                  style: const TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: ProC.encre),
                ),
              ),
            ),

          if (line.isBillable)
            Container(height: 1, color: ProC.doux),

          // ── Editable inputs row ──────────────────────────────────────
          if (line.isBillable)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              child: Column(
                children: [
                  // ── Mode selector: Calculé (Qté × Temps × tarif) vs Forfait
                  // (prix fixe saisi à la main). C'est un choix explicite : on
                  // ne devine plus le forfait à partir d'un prix saisi.
                  // Une fourniture seule n'a pas de main d'œuvre → pas de choix.
                  if (!line.isFourniture)
                    _forfaitModeToggle(
                      forfaitEnabled: line.forfaitEnabled,
                      onChanged: (enabled) => setState(() {
                        final l = _linesByRoom[roomId]![lineIndex];
                        l.forfaitEnabled = enabled;
                        // En repassant en "Calculé", on efface le prix forfait
                        // pour éviter qu'il refasse surface plus tard.
                        if (!enabled) l.forfaitPrice = 0.0;
                      }),
                    ),
                  if (!line.isFourniture) const SizedBox(height: 10),
                  Row(
                    children: [
                      // Mode Forfait (ouvrage) : on N'AFFICHE QUE le Prix HT.
                      // Mode Calculé : on N'AFFICHE QUE Qté + Temps (pas de Prix).
                      // Fourniture : Qté + Prix u. HT (jamais de Temps).
                      if (line.isFourniture || !line.forfaitEnabled) ...[
                        // Qté — la pastille d'unité est cliquable (sélecteur).
                        _inputField(
                          label: 'Qté',
                          sublabel: line.unite,
                          value: line.qty,
                          onChanged: (v) => setState(
                              () => _linesByRoom[roomId]![lineIndex].qty = v),
                          onSublabelTap: () =>
                              _editUnite(_linesByRoom[roomId]![lineIndex]),
                        ),
                      ],
                      if (!line.isFourniture && !line.forfaitEnabled) ...[
                        const SizedBox(width: 8),
                        _inputField(
                          label: 'Temps h/${line.unite}',
                          sublabel: 'h',
                          value: line.tempsHU,
                          onChanged: (v) => setState(() =>
                              _linesByRoom[roomId]![lineIndex].tempsHU = v),
                        ),
                      ],
                      // Prix HT : fourniture (prix unitaire) ou ouvrage forfait.
                      if (line.isFourniture || line.forfaitEnabled) ...[
                        if (line.isFourniture) const SizedBox(width: 8),
                        _inputField(
                          label: line.isFourniture ? 'Prix u. HT' : 'Prix HT',
                          sublabel: '€',
                          value: line.isFourniture
                              ? line.fournituresUnitPrice
                              : line.forfaitPrice,
                          onChanged: (v) => setState(() {
                            final l = _linesByRoom[roomId]![lineIndex];
                            if (l.isFourniture) {
                              l.fournituresUnitPrice = v;
                            } else {
                              l.forfaitPrice = v;
                            }
                          }),
                        ),
                      ],
                    ],
                  ),
                  if (!line.isFourniture &&
                      !line.forfaitEnabled &&
                      line.fournituresUnitPrice > 0) ...[
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        _inputField(
                          label: 'Fnt Qte',
                          sublabel: 'u',
                          value: line.fournituresQty,
                          onChanged: (v) => setState(() =>
                              _linesByRoom[roomId]![lineIndex].fournituresQty =
                                  v),
                        ),
                      ],
                    ),
                  ],
                ],
              ),
            ),

          // ── Computed results row ────────────────────────────────────
          if (line.isBillable)
            Container(
              padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
              decoration: const BoxDecoration(
                color: ProC.doux,
                borderRadius:
                    BorderRadius.vertical(bottom: Radius.circular(2)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Text(
                        'Total',
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                          letterSpacing: 0.2,
                          color: ProC.gris,
                        ),
                      ),
                      const Spacer(),
                      Text(
                        '${montant(displayTotal)} €',
                        style: const TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.bold,
                          color: ProC.encre,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  _buildLineBreakdown(line, childrenTotal: childrenTotal),
                ],
              ),
            ),
        ],
      ),
    );
  }

  // ── Line breakdown: shows HOW the total is computed ──────────────────────────
  // Labor part:  Qté × Temps × tarif effectif (taux × coefficient) = MO
  // Fournitures: shown only when there is a material cost on the line.
  Widget _buildLineBreakdown(_DevisLine line, {double childrenTotal = 0.0}) {
    final effectiveRate = line.tauxHoraire * line.conditionCoeff;

    String fmt(double v) {
      final s = v.toStringAsFixed(2);
      return s.replaceAll('.', ',');
    }

    final parts = <String>[];
    // Parent ouvrage: its displayed total includes the somme of its
    // sous-ouvrages — make that explicit in the breakdown.
    if (childrenTotal > 0) {
      parts.add('Sous-ouvrages : ${fmt(childrenTotal)} €');
    }
    if (line.forfaitEnabled) {
      // Flat-price line: no MO/fournitures math, just the forfait amount.
      parts.add('Forfait : ${fmt(line.forfaitPrice)} €');
    } else {
      // A standalone fourniture has no main d'œuvre, so never show the MO line.
      if (!line.isFourniture && line.tempsHU > 0 && effectiveRate > 0) {
        parts.add(
          'MO : ${fmt(line.qty)} × ${fmt(line.tempsHU)} h × ${fmt(effectiveRate)} € = ${fmt(line.totalMO)} €',
        );
      }
      // Fnt line appears only when the user added fourniture products to the
      // line (totalFournitures > 0). It reflects exactly the products chosen,
      // each with its own +/− quantity. No product ⇒ no Fnt line.
      final showLegacyFntBreakdown = line.taskId == '__legacy_fnt_breakdown__';
      if (line.totalFournitures > 0 && !line.hideFournitures) {
        parts.add(
          'Fnt : ${fmt(line.billedFournituresQty)} x ${fmt(line.fournituresUnitPrice)} € = ${fmt(line.totalFournitures)} €',
        );
      } else if (showLegacyFntBreakdown &&
          line.totalFournitures > 0 &&
          line.hideFournitures) {
        parts.add('Fournitures incluses');
      }
      if (showLegacyFntBreakdown &&
          line.totalFournitures > 0 &&
          !line.hideFournitures) {
        parts.add(
          'Fnt : ${fmt(line.qty)} × ${fmt(line.fournituresUnitPrice)} € = ${fmt(line.totalFournitures)} €',
        );
      } else if (line.totalFournitures > 0 && line.hideFournitures) {
        parts.add('Fournitures incluses');
      }
    }
    if (parts.isEmpty) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: parts
          .map((p) => Padding(
                padding: const EdgeInsets.only(top: 3),
                child: Text(
                  p,
                  style: const TextStyle(
                    fontSize: 11,
                    height: 1.3,
                    color: ProC.gris,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ))
          .toList(),
    );
  }

  // ── Small labeled input ───────────────────────────────────────────────────────
  Widget _inputField({
    required String label,
    required String sublabel,
    required double value,
    required void Function(double) onChanged,
    bool enabled = true,
    VoidCallback? onSublabelTap,
  }) {
    final display = value > 0
        ? value.toStringAsFixed(2).replaceAll(RegExp(r'\.?0+$'), '')
        : '';
    // Champ grisé et non éditable quand il n'est pas pertinent dans le mode
    // courant (ex. Temps en mode forfait, Prix HT en mode calculé).
    final bgColor =
        enabled ? ProC.doux : ProC.doux;
    final borderColor =
        enabled ? ProC.doux : ProC.trait;
    final textColor =
        enabled ? ProC.encre : ProC.gris;
    return Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label.toUpperCase(),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                  fontSize: 10,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.3,
                  color: ProC.gris)),
          const SizedBox(height: 6),
          Container(
            height: 42,
            decoration: BoxDecoration(
              color: bgColor,
              borderRadius: BorderRadius.circular(2),
              border: Border.all(color: borderColor),
            ),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    enabled: enabled,
                    controller: TextEditingController.fromValue(
                      TextEditingValue(
                        text: display,
                        selection:
                            TextSelection.collapsed(offset: display.length),
                      ),
                    ),
                    keyboardType:
                        const TextInputType.numberWithOptions(decimal: true),
                    textAlign: TextAlign.center,
                    style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                        color: textColor),
                    decoration: const InputDecoration(
                      border: InputBorder.none,
                      isDense: true,
                      contentPadding:
                          EdgeInsets.symmetric(horizontal: 4, vertical: 10),
                    ),
                    onChanged: (v) => onChanged(double.tryParse(v) ?? 0.0),
                  ),
                ),
                // Pastille d'unité : cliquable quand un sélecteur est fourni
                // (champ Qté) → ouvre la liste d'unités type Odoo.
                InkWell(
                  onTap: onSublabelTap,
                  borderRadius: BorderRadius.circular(2),
                  child: Padding(
                    padding: EdgeInsets.only(
                        right: onSublabelTap != null ? 6 : 10,
                        left: 4,
                        top: 4,
                        bottom: 4),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(sublabel,
                            style: TextStyle(
                                fontSize: 11,
                                color: onSublabelTap != null
                                    ? ProC.encre
                                    : ProC.gris,
                                fontWeight: FontWeight.w600)),
                        if (onSublabelTap != null)
                          const Icon(Icons.arrow_drop_down,
                              size: 16, color: ProC.encre),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  // Sélecteur de mode de chiffrage de la ligne : "Calculé" (Qté × Temps × tarif)
  // ou "Forfait" (prix fixe saisi dans Prix HT). Choix explicite de l'utilisateur.
  Widget _forfaitModeToggle({
    required bool forfaitEnabled,
    required void Function(bool) onChanged,
  }) {
    Widget segment(String text, bool selected, VoidCallback onTap) {
      return Expanded(
        child: GestureDetector(
          onTap: onTap,
          behavior: HitTestBehavior.opaque,
          child: Container(
            height: 32,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: selected ? ProC.encre : Colors.transparent,
              borderRadius: BorderRadius.circular(2),
            ),
            child: Text(
              text,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: selected ? Colors.white : ProC.gris,
              ),
            ),
          ),
        ),
      );
    }

    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        const Text('MODE',
            style: TextStyle(
                fontSize: 10,
                fontWeight: FontWeight.w700,
                letterSpacing: 0.3,
                color: ProC.gris)),
        const SizedBox(width: 10),
        Expanded(
          child: Container(
            padding: const EdgeInsets.all(3),
            decoration: BoxDecoration(
              color: ProC.doux,
              borderRadius: BorderRadius.circular(2),
            ),
            child: Row(
              children: [
                segment('Calculé', !forfaitEnabled, () => onChanged(false)),
                segment('Forfait', forfaitEnabled, () => onChanged(true)),
              ],
            ),
          ),
        ),
      ],
    );
  }

  // Label of a lot ("LOT n – Titre") from _lotMeta, falling back to order/room.
  String _lotLabel(String roomId, int index) {
    final meta = _lotMeta[roomId];
    final number = (meta?['number'] as num?)?.toInt() ?? index;
    final title = (meta?['title']?.toString().trim().isNotEmpty == true)
        ? meta!['title'].toString()
        : _getRoomLabel(roomId);
    return 'LOT $number – $title';
  }

  // Dialog to edit a lot's number and title.
  Future<void> _editLot(String roomId, int defaultNumber) async {
    final meta = _lotMeta[roomId];
    final numCtrl = TextEditingController(
        text: ((meta?['number'] as num?)?.toInt() ?? defaultNumber).toString());
    final titleCtrl = TextEditingController(
        text: (meta?['title']?.toString().trim().isNotEmpty == true)
            ? meta!['title'].toString()
            : _getRoomLabel(roomId));
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Modifier le LOT'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: numCtrl,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: 'Numéro de lot'),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: titleCtrl,
              decoration: const InputDecoration(labelText: 'Titre du lot'),
            ),
          ],
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Annuler')),
          TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Enregistrer')),
        ],
      ),
    );
    if (ok == true) {
      setState(() {
        _lotMeta[roomId] = {
          'number': int.tryParse(numCtrl.text.trim()) ?? defaultNumber,
          'title': titleCtrl.text.trim(),
        };
      });
    }
  }

  // ── Totals card (récapitulatif) ───────────────────────────────────────────────
  Widget _buildTotalsCard() {
    return Container(
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        borderRadius: BorderRadius.circular(2),
        
      ),
      child: Column(
        children: [
          const Padding(
            padding: EdgeInsets.fromLTRB(16, 14, 16, 4),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text('RÉCAPITULATIF',
                  style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.bold,
                      color: ProC.gris)),
            ),
          ),
          // One row per LOT with its HT.
          ..._roomOrder.asMap().entries.map((e) => _totalRow(
              _lotLabel(e.value, e.key + 1),
              _lotTotalHT(e.value),
              ProC.encre)),
          const Divider(height: 1, indent: 16, endIndent: 16),
          // Frais du devis, comme les « Frais additionnels » du site.
          for (final l in _calculFrais.lignes) _majorationRow(l),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              onPressed: _ajouterMajoration,
              icon: const Icon(Icons.add, size: 18),
              label: const Text('Ajouter un frais'),
            ),
          ),
          const Divider(height: 1, indent: 16, endIndent: 16),
          _totalRow('TOTAL GÉNÉRAL H.T.', _grandTotalGeneralHT,
              ProC.encre,
              bold: true, bigger: true),
          // TVA with selectable rate (10 % rénovation / 20 %).
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Row(children: [
                  const Text('TVA',
                      style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w500,
                          color: ProC.gris)),
                  const SizedBox(width: 8),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    decoration: BoxDecoration(
                      border: Border.all(color: ProC.trait),
                      borderRadius: BorderRadius.circular(2),
                    ),
                    child: DropdownButton<num>(
                      value: _tvaRate,
                      isDense: true,
                      underline: const SizedBox.shrink(),
                      items: const [
                        DropdownMenuItem(value: 10, child: Text('10 %')),
                        DropdownMenuItem(value: 20, child: Text('20 %')),
                        DropdownMenuItem(value: 5.5, child: Text('5,5 %')),
                        DropdownMenuItem(value: 0, child: Text('Autoliquidation')),
                      ],
                      onChanged: (v) =>
                          setState(() => _tvaRate = v ?? _tvaRate),
                    ),
                  ),
                ]),
                Text('${montant(_tvaAmount)} €',
                    style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.bold,
                        color: ProC.gris)),
              ],
            ),
          ),
          Container(
            margin: const EdgeInsets.all(16),
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: ProC.encre,
              borderRadius: BorderRadius.circular(2),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('TOTAL GÉNÉRAL T.T.C.',
                    style: TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 15,
                      color: Theme.of(context).colorScheme.surface,
                    )),
                Text(
                  '${montant(_grandTotalTTC)} €',
                  style: const TextStyle(
                      fontWeight: FontWeight.w900,
                      fontSize: 22,
                      color: ProC.jaune),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  void _ajouterMajoration() => setState(() => _majorations = [
        ..._majorations,
        Majoration(id: 'sc-${DateTime.now().microsecondsSinceEpoch}', label: 'Frais', mode: 'client'),
      ]);

  static String _fmtNombre(double v) =>
      v == v.roundToDouble() ? v.toInt().toString() : v.toString().replaceAll('.', ',');

  // Un frais modifiable, comme une ligne des « Frais additionnels » du site :
  // nom, taux ou montant, prise en compte, base de calcul, suppression.
  Widget _majorationRow(LigneMajoration l) {
    final m = l.majoration;
    const carre = RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(2)));
    Widget choix(String mode, String libelle) => ChoiceChip(
          label: Text(libelle, style: const TextStyle(fontSize: 12)),
          selected: m.mode == mode,
          shape: carre,
          visualDensity: VisualDensity.compact,
          onSelected: (_) => _changerMajoration(m.id, (x) => x.copyWith(mode: mode)),
        );
    return Container(
      key: ValueKey('majoration-${m.id}'),
      padding: const EdgeInsets.fromLTRB(16, 8, 4, 8),
      decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: ProC.regle))),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Nom du frais sur toute la largeur, son montant, et de quoi le supprimer.
          Row(children: [
            Expanded(
              child: TextFormField(
                initialValue: m.label,
                decoration: const InputDecoration(isDense: true, contentPadding: EdgeInsets.symmetric(vertical: 6)),
                style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: m.comptee ? ProC.encre : ProC.gris),
                onChanged: (v) => _changerMajoration(m.id, (x) => x.copyWith(label: v)),
              ),
            ),
            const SizedBox(width: 8),
            Text('${montant(l.montant)} €',
                style: TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.bold,
                    color: m.comptee ? ProC.encre : ProC.gris,
                    decoration: m.comptee ? null : TextDecoration.lineThrough)),
            IconButton(
              tooltip: 'Supprimer ${m.label}',
              visualDensity: VisualDensity.compact,
              icon: const Icon(Icons.close, size: 18, color: ProC.encre),
              onPressed: () => setState(() => _majorations = _majorations.where((x) => x.id != m.id).toList()),
            ),
          ]),
          const SizedBox(height: 6),
          // Taux ou montant, prise en compte et base de calcul.
          Wrap(spacing: 6, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
            SizedBox(
              width: 72,
              child: TextFormField(
                initialValue: _fmtNombre(m.auMontant ? m.montant : m.percent),
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                textAlign: TextAlign.right,
                decoration: proChamp(suffix: m.auMontant ? '€' : '%').copyWith(
                    contentPadding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8)),
                style: const TextStyle(fontSize: 13),
                onChanged: (v) {
                  final n = double.tryParse(v.replaceAll(',', '.')) ?? 0;
                  _changerMajoration(m.id, (x) => m.auMontant ? x.copyWith(montant: n) : x.copyWith(percent: n));
                },
              ),
            ),
            choix('excluded', 'Non compté'),
            choix('internal', 'Compté, caché'),
            choix('client', 'Montré au client'),
            if (!m.auMontant)
              FilterChip(
                label: Text('Sur le cumul', style: TextStyle(fontSize: 12, color: m.surLeCumul ? Colors.white : ProC.encre)),
                selected: m.surLeCumul,
                checkmarkColor: Colors.white,
                shape: carre,
                visualDensity: VisualDensity.compact,
                onSelected: (v) => _changerMajoration(m.id, (x) => x.copyWith(base: v ? baseCumul : baseLignes)),
              ),
          ]),
        ],
      ),
    );
  }


  Widget _totalRow(String label, double value, Color color,
      {bool bold = false, bool bigger = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label,
              style: TextStyle(
                  fontSize: bigger ? 14 : 13,
                  fontWeight: bold ? FontWeight.bold : FontWeight.w500,
                  color: color)),
          Text(
            '${montant(value)} €',
            style: TextStyle(
                fontSize: bigger ? 16 : 13,
                fontWeight: FontWeight.bold,
                color: color),
          ),
        ],
      ),
    );
  }

  // ── Bottom bar ────────────────────────────────────────────────────────────────
  Widget _buildBottomBar() {
    return Container(
      padding: const EdgeInsets.fromLTRB(20, 14, 20, 32),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        
      ),
      child: SafeArea(
        top: false,
        child: SizedBox(
          width: double.infinity,
          child: ElevatedButton(
            onPressed: _isSaving ? null : _generateQuote,
            style: ElevatedButton.styleFrom(
              backgroundColor: ProC.jaune,
              foregroundColor: ProC.encre,
              padding: const EdgeInsets.symmetric(vertical: 14),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(2)),
            ),
            child: _isSaving
                ? SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(
                      color: ProC.encre,
                      strokeWidth: 2,
                    ),
                  )
                : Text(
                    widget.data.containsKey('id')
                        ? 'Mettre à jour'
                        : 'Générer le Devis',
                    style: const TextStyle(
                        fontSize: 15, fontWeight: FontWeight.bold),
                  ),
          ),
        ),
      ),
    );
  }

  // ── Helpers ───────────────────────────────────────────────────────────────────
  String _getRoomLabel(String id) {
    switch (id) {
      case 'salon':
        return 'Salon';
      case 'cuisine':
        return 'Cuisine';
      case 'chambre':
        return 'Chambre';
      case 'salle_de_bain':
        return 'Salle de bain';
      case 'bureau':
        return 'Bureau';
      case 'exterieur':
        return 'Extérieur';
      default:
        if (id.isEmpty) return 'Pièce';
        return id[0].toUpperCase() + id.substring(1);
    }
  }

  Color _familleColor(String famille) {
    switch (famille.toLowerCase()) {
      case 'carrelage':
        return ProC.encre;
      case 'peinture':
        return ProC.encre;
      case 'plomberie':
        return ProC.encre;
      case 'electricité':
      case 'electricite':
        return ProC.encre;
      case 'menuiserie':
        return ProC.encre;
      case 'démolition':
      case 'demolition':
        return ProC.alerte;
      default:
        return ProC.gris;
    }
  }
}

extension StringExtension on String {
  String capitalize() {
    if (isEmpty) return '';
    return '${this[0].toUpperCase()}${substring(1)}';
  }
}

// ─── Bottom sheet : Historique des ouvrages (bibliothèque) ───────────────────
// Liste les ouvrages déjà créés (recherche incluse) sans quitter le devis. Le
// client voulait que ces ouvrages soient rangés dans un historique consultable,
// pas affichés en permanence dans le récapitulatif.
class _OuvrageHistorySheet extends ConsumerStatefulWidget {
  // Créer un ouvrage vierge (éditable directement dans le récap).
  final VoidCallback onCreateBlank;
  // Ouvrir la Bibliothèque d'ouvrages (sélection avec coefficient / réduction).
  final VoidCallback onOpenLibrary;
  const _OuvrageHistorySheet(
      {required this.onCreateBlank, required this.onOpenLibrary});

  @override
  ConsumerState<_OuvrageHistorySheet> createState() =>
      _OuvrageHistorySheetState();
}

class _OuvrageHistorySheetState extends ConsumerState<_OuvrageHistorySheet> {
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final asyncOuvrages = ref.watch(ouvrageLibraryProvider);
    return DraggableScrollableSheet(
      initialChildSize: 0.75,
      minChildSize: 0.4,
      maxChildSize: 0.95,
      expand: false,
      builder: (context, scrollCtrl) => Container(
        decoration: const BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.vertical(top: Radius.circular(2)),
        ),
        child: Column(
          children: [
            const SizedBox(height: 10),
            Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(
                color: ProC.trait,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
              child: Row(
                children: [
                  const Expanded(
                    child: Text('Ajouter un ouvrage',
                        style: TextStyle(
                            fontSize: 16, fontWeight: FontWeight.bold)),
                  ),
                  TextButton.icon(
                    onPressed: widget.onCreateBlank,
                    icon: const Icon(Icons.add, size: 18),
                    label: const Text('Créer'),
                  ),
                ],
              ),
            ),
            // Bibliothèque d'ouvrages — sélection dans la bibliothèque partagée
            // (avec prompt coefficient / réduction), comme l'ancien écran.
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 4),
              child: SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: widget.onOpenLibrary,
                  style: OutlinedButton.styleFrom(
                    foregroundColor: ProC.encre,
                    side: const BorderSide(color: Color(0x4DEA580C)),
                    padding: const EdgeInsets.symmetric(vertical: 12),
                  ),
                  icon: const Icon(Icons.menu_book_outlined, size: 18),
                  label: const Text('Bibliothèque d\'ouvrages',
                      style: TextStyle(fontWeight: FontWeight.bold)),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: TextField(
                autofocus: true,
                onChanged: (v) => setState(() => _query = v.toLowerCase()),
                decoration: InputDecoration(
                  prefixIcon: const Icon(Icons.search, size: 20),
                  hintText: 'Rechercher un ouvrage…',
                  isDense: true,
                  filled: true,
                  fillColor: ProC.doux,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(2),
                    borderSide: BorderSide.none,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 8),
            Expanded(
              child: asyncOuvrages.when(
                loading: () =>
                    const Center(child: CircularProgressIndicator()),
                error: (e, _) => Center(
                    child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Text(messageErreur(e),
                      style: const TextStyle(color: ProC.alerte)),
                )),
                data: (ouvrages) {
                  final filtered = ouvrages.where((o) {
                    if (_query.isEmpty) return true;
                    return o.designation.toLowerCase().contains(_query) ||
                        o.code.toLowerCase().contains(_query) ||
                        (o.famille ?? '').toLowerCase().contains(_query);
                  }).toList();
                  if (filtered.isEmpty) {
                    return const Center(
                      child: Padding(
                        padding: EdgeInsets.all(24),
                        child: Text('Aucun ouvrage dans l\'historique.',
                            style: TextStyle(color: ProC.gris)),
                      ),
                    );
                  }
                  return ListView.separated(
                    controller: scrollCtrl,
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                    itemCount: filtered.length,
                    separatorBuilder: (_, __) => const Divider(height: 1),
                    itemBuilder: (_, i) {
                      final o = filtered[i];
                      return ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(o.designation,
                            style: const TextStyle(
                                fontWeight: FontWeight.w600, fontSize: 14)),
                        subtitle: Text(
                          [
                            if (o.code.isNotEmpty) o.code,
                            if ((o.famille ?? '').isNotEmpty) o.famille,
                            '${o.tempsHU.toStringAsFixed(2)} h/${o.unite ?? 'u'}',
                          ].join(' · '),
                          style: const TextStyle(fontSize: 11),
                        ),
                        trailing: const Icon(Icons.add_circle_outline,
                            color: ProC.encre),
                        onTap: () => Navigator.pop(context, o),
                      );
                    },
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// ─── Bottom sheet : Sélection d'une fourniture (module Fournisseurs) ──────────
class _FourniturePickerSheet extends ConsumerStatefulWidget {
  const _FourniturePickerSheet();

  @override
  ConsumerState<_FourniturePickerSheet> createState() =>
      _FourniturePickerSheetState();
}

class _FourniturePickerSheetState
    extends ConsumerState<_FourniturePickerSheet> {
  String _query = '';

  // Création d'une fourniture : ouvre le formulaire complet AddFournitureScreen
  // (nom, catégorie, fournisseur, prix achat/vente, conditionnement, quantité,
  // unité, code-barre, photo galerie) et insère la fourniture créée au devis.
  Future<void> _createFournitureInline() async {
    final created = await Navigator.of(context).push<Fourniture>(
      MaterialPageRoute(builder: (_) => const AddFournitureScreen()),
    );
    if (!mounted) return;
    ref.invalidate(allFournituresProvider);
    if (created != null) Navigator.pop(context, created);
  }

  // Catégorie sélectionnée dans la barre latérale ('' = Tous).
  String _selectedCategory = '';

  @override
  Widget build(BuildContext context) {
    final asyncFournitures = ref.watch(allFournituresProvider);
    final asyncCategories = ref.watch(productCategoriesProvider);
    return DraggableScrollableSheet(
      initialChildSize: 0.9,
      minChildSize: 0.5,
      maxChildSize: 0.95,
      expand: false,
      builder: (context, scrollCtrl) => Container(
        decoration: const BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.vertical(top: Radius.circular(2)),
        ),
        child: Column(
          children: [
            const SizedBox(height: 10),
            Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(
                color: ProC.trait,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
            // Header + bouton "Nouvelle".
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 8, 8),
              child: Row(
                children: [
                  const Expanded(
                    child: Text('Catalogue de produits',
                        style: TextStyle(
                            fontSize: 16, fontWeight: FontWeight.bold)),
                  ),
                  TextButton.icon(
                    onPressed: _createFournitureInline,
                    icon: const Icon(Icons.add, size: 18),
                    label: const Text('Nouvelle'),
                  ),
                ],
              ),
            ),
            // Recherche.
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
              child: TextField(
                onChanged: (v) => setState(() => _query = v.toLowerCase()),
                decoration: InputDecoration(
                  prefixIcon: const Icon(Icons.search, size: 20),
                  hintText: 'Rechercher…',
                  isDense: true,
                  filled: true,
                  fillColor: ProC.doux,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(2),
                    borderSide: BorderSide.none,
                  ),
                ),
              ),
            ),
            const Divider(height: 1),
            // Corps : barre latérale catégories (gauche) + produits (droite).
            Expanded(
              child: asyncFournitures.when(
                loading: () =>
                    const Center(child: CircularProgressIndicator()),
                error: (e, _) => Center(
                    child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Text(messageErreur(e),
                      style: const TextStyle(color: ProC.alerte)),
                )),
                data: (fournitures) {
                  final categories = asyncCategories.maybeWhen(
                    data: (c) => c,
                    orElse: () => kFournitureCategories,
                  );
                  return Row(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      _categorySidebar(categories, fournitures),
                      const VerticalDivider(width: 1),
                      Expanded(
                        child: _productList(scrollCtrl, fournitures),
                      ),
                    ],
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }

  // ── Barre latérale "CATÉGORIE DE PRODUITS" (style Odoo) ────────────────────
  Widget _categorySidebar(
      List<String> categories, List<Fourniture> fournitures) {
    // Compteur par catégorie pour aider l'utilisateur.
    int countFor(String cat) =>
        fournitures.where((f) => f.category == cat).length;
    final total = fournitures.length;

    Widget tile(String label, String value, int count, {bool header = false}) {
      final selected = _selectedCategory == value;
      return InkWell(
        onTap: () => setState(() => _selectedCategory = value),
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
          color: selected ? ProC.doux : Colors.transparent,
          child: Row(
            children: [
              Expanded(
                child: Text(
                  label,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: header ? 11 : 13,
                    fontWeight: header
                        ? FontWeight.w800
                        : (selected ? FontWeight.w700 : FontWeight.w500),
                    color: header
                        ? ProC.gris
                        : (selected
                            ? ProC.encre
                            : ProC.encre),
                    letterSpacing: header ? 0.5 : 0,
                  ),
                ),
              ),
              if (!header && count > 0)
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                  decoration: BoxDecoration(
                    color: selected
                        ? ProC.encre
                        : ProC.trait,
                    borderRadius: BorderRadius.circular(2),
                  ),
                  child: Text('$count',
                      style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w700,
                          color: selected
                              ? Colors.white
                              : ProC.gris)),
                ),
            ],
          ),
        ),
      );
    }

    return SizedBox(
      width: 132,
      child: Container(
        color: ProC.doux,
        child: ListView(
          padding: EdgeInsets.zero,
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(12, 12, 12, 4),
              child: Text('CATÉGORIE DE PRODUITS',
                  style: TextStyle(
                      fontSize: 10,
                      fontWeight: FontWeight.w800,
                      color: ProC.gris,
                      letterSpacing: 0.4)),
            ),
            tile('Tous', '', total),
            const Divider(height: 1),
            ...categories.map((c) => tile(c, c, countFor(c))),
          ],
        ),
      ),
    );
  }

  // ── Liste des produits filtrés (recherche + catégorie) ─────────────────────
  Widget _productList(ScrollController scrollCtrl, List<Fourniture> fournitures) {
    final filtered = fournitures.where((f) {
      final matchCat =
          _selectedCategory.isEmpty || f.category == _selectedCategory;
      final matchQuery = _query.isEmpty ||
          f.name.toLowerCase().contains(_query) ||
          f.category.toLowerCase().contains(_query) ||
          (f.fournisseurName ?? '').toLowerCase().contains(_query);
      return matchCat && matchQuery;
    }).toList();

    if (filtered.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.inventory_2_outlined,
                  size: 40, color: ProC.trait),
              const SizedBox(height: 8),
              Text(
                _selectedCategory.isEmpty
                    ? 'Aucun produit'
                    : 'Aucun produit dans « $_selectedCategory »',
                textAlign: TextAlign.center,
                style: const TextStyle(color: ProC.gris),
              ),
              const SizedBox(height: 12),
              TextButton.icon(
                onPressed: _createFournitureInline,
                icon: const Icon(Icons.add, size: 18),
                label: const Text('Créer un produit'),
              ),
            ],
          ),
        ),
      );
    }

    return ListView.separated(
      controller: scrollCtrl,
      padding: const EdgeInsets.fromLTRB(12, 6, 12, 24),
      itemCount: filtered.length,
      separatorBuilder: (_, __) => const SizedBox(height: 8),
      itemBuilder: (_, i) {
        final f = filtered[i];
        return _productCard(f);
      },
    );
  }

  Widget _productCard(Fourniture f) {
    return InkWell(
      onTap: () => Navigator.pop(context, f),
      borderRadius: BorderRadius.circular(2),
      child: Container(
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(2),
          border: Border.all(color: ProC.trait),
        ),
        child: Row(
          children: [
            // Vignette produit (image ou icône).
            ClipRRect(
              borderRadius: BorderRadius.circular(2),
              child: (f.imageUrl != null && f.imageUrl!.isNotEmpty)
                  ? Image.network(f.imageUrl!,
                      width: 44,
                      height: 44,
                      fit: BoxFit.cover,
                      errorBuilder: (_, __, ___) => _productIcon())
                  : _productIcon(),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(f.name,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                          fontWeight: FontWeight.w600, fontSize: 13.5)),
                  const SizedBox(height: 3),
                  Row(
                    children: [
                      Text('${montant(f.prixVenteHT)} €',
                          style: const TextStyle(
                              fontWeight: FontWeight.bold,
                              fontSize: 13,
                              color: ProC.encre)),
                      if ((f.fournisseurName ?? '').isNotEmpty) ...[
                        const Text('  ·  ',
                            style: TextStyle(color: ProC.trait)),
                        Flexible(
                          child: Text(f.fournisseurName!,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                  fontSize: 11, color: ProC.gris)),
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(width: 6),
            // Bouton "Ajouter" — comme Odoo.
            TextButton.icon(
              onPressed: () => Navigator.pop(context, f),
              style: TextButton.styleFrom(
                foregroundColor: ProC.encre,
                padding:
                    const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                visualDensity: VisualDensity.compact,
              ),
              icon: const Icon(Icons.add_shopping_cart, size: 16),
              label: const Text('Ajouter',
                  style:
                      TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
            ),
          ],
        ),
      ),
    );
  }

  Widget _productIcon() => Container(
        width: 44,
        height: 44,
        color: ProC.doux,
        child: const Icon(Icons.inventory_2_outlined,
            size: 20, color: ProC.gris),
      );
}
