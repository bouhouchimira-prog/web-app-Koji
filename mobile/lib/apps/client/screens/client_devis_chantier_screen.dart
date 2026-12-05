import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/app/koji_web_api_config.dart';
import 'package:koji/apps/client/client_chantier_suivi.dart';
import 'package:koji/apps/client/client_chantier_widgets.dart';
import 'package:koji/apps/client/client_devis_demandes.dart';
import 'package:koji/apps/client/client_fin_chantier.dart';
import 'package:koji/apps/client/client_paiement_en_ligne.dart';
import 'package:koji/apps/client/client_photos_chantier.dart';
import 'package:koji/apps/client/client_shell.dart';
import 'package:koji/apps/client/client_signature_pad.dart';
import 'package:koji/apps/client/signature_lien/signature_lien_api.dart' show empreinteVersion, messageNouvelleVersion;
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_icons.dart';
import 'package:koji/features/marketplace/providers/marketplace_providers.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';
import 'package:koji/apps/client/client_prevenir_support.dart';

const _onglets = [
  ('devis', 'Devis'),
  ('chantier', 'Chantier'),
  ('paiements', 'Paiements'),
  ('documents', 'Documents'),
];

// Pictogrammes de la maquette (`.cl-row .ic`).
const _icMaison = 'M4 20h16M6 20V9l6-4 6 4v11';
const _icPhoto =
    'M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z';
const _icMessage = 'M4 5h16v11H9l-5 4z';

/// Lignes de texte d'une liste du site (formulaire de rétractation).
List<String> _lignesTexte(dynamic v) => ((v is List) ? v : const [])
    .whereType<String>()
    .where((l) => l.trim().isNotEmpty)
    .toList();

/// Koji Client · « signer, suivre, payer » (maquette CLI-02) : un devis ou un
/// chantier du site (GET /api/client/chantier/{quoteId}) en quatre onglets.
/// Devis : le devis lisible, puis la signature dans l'app (cases non
/// cochées, signature au doigt, un seul bouton marine). Chantier :
/// avancement, étapes, signaler, écrire. Paiements : factures, et « Payer »
/// quand l'entreprise encaisse en ligne. Documents : chaque fichier s'ouvre avec la session du site.
/// Gabarit web : app/client/chantier/[id]/page.jsx ; mêmes libellés.
class ClientDevisChantierScreen extends ConsumerStatefulWidget {
  const ClientDevisChantierScreen({
    super.key,
    required this.quoteId,
    this.onglet,
  });

  final String quoteId;

  /// « ?onglet=devis|chantier|paiements|documents » ; sinon celui du site.
  final String? onglet;

  @override
  ConsumerState<ClientDevisChantierScreen> createState() =>
      _ClientDevisChantierScreenState();
}

class _ClientDevisChantierScreenState
    extends ConsumerState<ClientDevisChantierScreen> {
  String? _onglet;

  /// Vue renvoyée par la signature : elle remplace celle du chargement.
  Map<String, dynamic>? _vueSignee;
  String _merci = '';
  bool _detail = false;
  bool _ecarts = false;

  // Signature (cases jamais cochées d'avance).
  bool _mentionTva = false;
  bool _demarrage = false;
  bool _accord = false;
  final _signature = ClSignatureControleur();
  bool _envoi = false;
  String _erreur = '';

  // « Me rétracter » (PRO-03.7), même formulaire que le lien de signature.
  bool _retractation = false;
  bool _confirmer = false;
  bool _envoiRetractation = false;
  String _erreurRetractation = '';

  // « Photos du chantier » (Documents) ouvertes.
  bool _galerie = false;

  // « Signaler quelque chose » (pendant les travaux) ouvert.
  bool _signaler = false;

  // Fin de chantier : « », « probleme » ou « avis » ouvert.
  String _finVue = '';
  final _finCle = GlobalKey();

  @override
  void initState() {
    super.initState();
    final demande = widget.onglet;
    if (_onglets.any((o) => o.$1 == demande)) _onglet = demande;
    _signature.addListener(_rafraichir);
  }

  void _rafraichir() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _signature.removeListener(_rafraichir);
    _signature.dispose();
    super.dispose();
  }

  void _retour() {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/client-home');
    }
  }

  void _dire(String texte) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(texte)));
  }

  Future<void> _ouvrirFichier(String chemin, String titre) async {
    try {
      await ref.read(clientOuvrirFichierProvider)(chemin, titre);
    } catch (err) {
      _dire(err is KojiWebApiException
          ? err.message
          : "Impossible d'ouvrir le document.");
    }
  }

  /// « Écrire à l'entreprise » : la conversation de la demande dans
  /// Messages, sinon l'e-mail de l'entreprise.
  Future<void> _contacter(Map<String, dynamic> contact) async {
    final lien = texteSite(contact['lien']);
    final route = contact['externe'] == true ? null : routeAppDuLienSite(lien);
    if (route != null) {
      context.push(route);
      return;
    }
    final uri = Uri.tryParse(
        lien.startsWith('/') ? '${KojiWebApiConfig.baseUrl}$lien' : lien);
    if (uri == null) return;
    try {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {
      _dire("Impossible d'ouvrir le contact de l'entreprise.");
    }
  }

  Future<void> _actualiser() async {
    setState(() => _vueSignee = null);
    ref.invalidate(clientChantierSiteProvider(widget.quoteId));
    ref.invalidate(clientSousTraitanceProvider(widget.quoteId));
    ref.invalidate(clientAccordRealisationProvider(widget.quoteId));
    ref.invalidate(clientMessagesProjetProvider);
    ref.invalidate(clientFilOuvrageProvider);
  }

  Future<void> _signer(Map<String, dynamic> regles) async {
    if (_envoi) return;
    setState(() {
      _envoi = true;
      _erreur = '';
    });
    try {
      final image = await _signature.enPng();
      if (image.isEmpty) {
        setState(() => _erreur = 'Signez dans le cadre avant de valider.');
        return;
      }
      final reponse =
          await ref.read(marketplaceRepositoryProvider).signerDevisClient(
                widget.quoteId,
                mentionTva: regles['mentionTva'] != null && _mentionTva,
                demandeExpresse: regles['demarrage'] != null && _demarrage,
                consent: _accord,
                signature: image,
                empreinte: empreinteVersion(_vueSignee ??
                    ref.read(clientChantierSiteProvider(widget.quoteId)).valueOrNull ??
                    const {}),
              );
      final exemplaire = mapSite(reponse['exemplaire']);
      final vue = reponse['vue'];
      if (!mounted) return;
      setState(() {
        if (vue is Map<String, dynamic>) _vueSignee = vue;
        _onglet = 'devis';
        _merci = "Merci, c'est signé."
            '${exemplaire['envoye'] == true ? ' Votre exemplaire part par e-mail.' : ''}';
      });
      if (vue is! Map<String, dynamic>) {
        ref.invalidate(clientChantierSiteProvider(widget.quoteId));
      }
      ref.invalidate(clientProjetsProvider);
    } catch (err) {
      if (!mounted) return;
      if (err is KojiWebApiException && err.statusCode == 409) {
        // Nouvelle version envoyée pendant la lecture (PRO-03.6) : la page
        // se recharge, le client la lit avant de signer.
        await _actualiser();
        if (mounted) {
          setState(() => _erreur = err.message.isNotEmpty ? err.message : messageNouvelleVersion);
        }
        return;
      }
      setState(() => _erreur = err is KojiWebApiException
          ? err.message
          : "La signature n'a pas pu être enregistrée.");
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  Future<void> _retracter() async {
    if (_envoiRetractation) return;
    setState(() {
      _envoiRetractation = true;
      _erreurRetractation = '';
    });
    try {
      final reponse = await ref
          .read(marketplaceRepositoryProvider)
          .retracterDevisClient(widget.quoteId);
      final vue = reponse['vue'];
      if (!mounted) return;
      setState(() {
        if (vue is Map<String, dynamic>) _vueSignee = vue;
        _merci = '';
        _retractation = false;
        _confirmer = false;
      });
      if (vue is! Map<String, dynamic>) {
        ref.invalidate(clientChantierSiteProvider(widget.quoteId));
      }
      ref.invalidate(clientProjetsProvider);
    } catch (err) {
      if (!mounted) return;
      setState(() => _erreurRetractation = err is KojiWebApiException
          ? err.message
          : "La rétractation n'a pas pu être enregistrée.");
    } finally {
      if (mounted) setState(() => _envoiRetractation = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final api = ref.watch(kojiWebApiClientProvider);
    if (!api.isLoggedIn) {
      // Ouvert sans session du site : « Retrouver mon projet » d'abord.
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

    final provider = clientChantierSiteProvider(widget.quoteId);
    final async = ref.watch(provider);
    final vue = _vueSignee ?? async.valueOrNull;

    if (vue == null) {
      return ClEcran(
        titre: async.hasError ? _titreErreur(async.error) : 'Chantier',
        onRetour: _retour,
        corps: async.hasError
            ? ClCorps(children: _erreurChargement(async.error))
            : const Center(
                child: SizedBox(
                  width: 22,
                  height: 22,
                  child: CircularProgressIndicator(
                      strokeWidth: 2, color: ClCharte.marine),
                ),
              ),
      );
    }

    final devis = mapSite(vue['devis']);
    final onglet = _onglet ??
        (_onglets.any((o) => o.$1 == vue['ongletParDefaut'])
            ? vue['ongletParDefaut'] as String
            : 'devis');
    final (titre, sousTitre) = _titres(vue, devis, onglet);
    final sansBarre = onglet == 'devis' && devis['etat'] == 'a_signer';

    final blocs = switch (onglet) {
      'chantier' => _ongletChantier(vue),
      'paiements' => _ongletPaiements(vue),
      'documents' => _ongletDocuments(vue),
      _ => _ongletDevis(vue, devis),
    };

    final page = Scaffold(
      backgroundColor: ClCharte.riz,
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ClBarre(titre: titre, sousTitre: sousTitre, onRetour: _retour),
          ClOnglets(
            onglets: _onglets,
            actif: onglet,
            onChoisir: (cle) => setState(() => _onglet = cle),
          ),
          Expanded(
            child: MediaQuery.removePadding(
              context: context,
              removeTop: true,
              child: ClLargeur(
                child: ClCorps(
                  key: PageStorageKey('cli02-$onglet'),
                  onRefresh: _actualiser,
                  children: blocs,
                ),
              ),
            ),
          ),
        ],
      ),
    );

    // Téléphone : la barre du bas, sauf pendant la signature (maquette).
    // Tablette comme téléphone (revue du 30 nov.).
    if (sansBarre) return page;
    return ClientPageAvecBarre(
      onglet: onglet == 'paiements' ? '/client/paiements' : '/client-home',
      child: page,
    );
  }

  String _titreErreur(Object? err) =>
      err is KojiWebApiException && err.statusCode == 404
          ? 'Devis introuvable'
          : 'Chantier';

  List<Widget> _erreurChargement(Object? err) {
    if (err is KojiWebApiException && err.statusCode == 404) {
      return [
        Text("Ce devis n'existe pas, ou il n'est pas rattaché à votre compte.",
            style: ClCharte.texte(14, hauteur: 1.5)),
        ClBouton('Retour à mes projets',
            secondaire: true, onPressed: () => context.go('/client-home')),
      ];
    }
    if (err is KojiWebApiException && err.statusCode == 401) {
      return [
        Text(
            'Votre session a expiré. Connectez-vous pour retrouver votre '
            'chantier.',
            style: ClCharte.texte(14, hauteur: 1.5)),
        ClBouton('Se connecter',
            onPressed: () => context.push('/client/marketplace/login')),
      ];
    }
    return [
      Text("Le chantier n'a pas pu être chargé.",
          style: ClCharte.texte(14, couleur: ClCharte.gris)),
      ClBouton('Réessayer',
          secondaire: true,
          onPressed: () =>
              ref.invalidate(clientChantierSiteProvider(widget.quoteId))),
      ClPrevenirSupport(page: 'app/client/devis/${widget.quoteId}'),
    ];
  }

  /// Titre et sous-titre de la barre, onglet par onglet (comme le site).
  (String, String) _titres(
      Map<String, dynamic> vue, Map<String, dynamic> devis, String onglet) {
    final titreVue = texteSite(vue['titre']);
    switch (onglet) {
      case 'chantier':
        final titreChantier = texteSite(mapSite(vue['chantier'])['titre']);
        const prefixe = 'Votre chantier · ';
        final suite = titreChantier.startsWith(prefixe)
            ? titreChantier.substring(prefixe.length)
            : '';
        return (
          'Votre chantier',
          [titreVue, suite].where((t) => t.isNotEmpty).join(' · ')
        );
      case 'paiements':
        return ('Paiements', titreVue);
      case 'documents':
        return ('Documents', titreVue);
      default:
        final version = devis['version'] is num ? devis['version'] as num : 1;
        final titreEcran = texteSite(devis['titreEcran']);
        return (
          titreEcran.isEmpty ? 'Devis' : titreEcran,
          '${texteSite(vue['entreprise'])}${version > 1 ? ' · version $version' : ''}'
        );
    }
  }

  /// « Signer l'avenant » : la page de signature de l'avenant sur le site
  /// (même écran et mêmes preuves que le lien reçu par e-mail).
  Future<void> _ouvrirLienSite(String lien) async {
    final uri = Uri.tryParse('${KojiWebApiConfig.baseUrl}$lien');
    if (uri == null) return;
    try {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {
      _dire("Impossible d'ouvrir l'avenant.");
    }
  }

  /// Avenants du devis signé (PRO-05 ; audit 5, n° 57) : à signer, signés,
  /// refusés ou expirés, avec le PDF.
  List<Widget> _avenants() {
    final avenants =
        ref.watch(clientAvenantsDevisProvider(widget.quoteId)).valueOrNull ??
            const <Map<String, dynamic>>[];
    if (avenants.isEmpty) return const [];
    return [
      const ClSection('Avenants'),
      for (final a in avenants) ...[
        ClRangee(
          icone: ClIcones.document,
          titre: '${texteSite(a['titre'])}'
              '${a['etat'] == 'a_signer' ? ' · à signer' : a['etat'] == 'signe' ? ' · signé' : ''}',
          detail: [texteSite(a['detail']), texteSite(a['motif'])]
              .where((t) => t.isNotEmpty)
              .join(' · '),
        ),
        if (a['etat'] == 'a_signer' && texteSite(a['lienSignature']).isNotEmpty)
          ClBouton("Signer l'avenant",
              onPressed: () => _ouvrirLienSite(texteSite(a['lienSignature']))),
        if (texteSite(a['pdf']).isNotEmpty)
          ClBouton('Télécharger le PDF',
              secondaire: true,
              onPressed: () =>
                  _ouvrirFichier(texteSite(a['pdf']), texteSite(a['titre']))),
      ],
    ];
  }

  // ─── Devis ──────────────────────────────────────────────────────────

  List<Widget> _ongletDevis(
      Map<String, dynamic> vue, Map<String, dynamic> devis) {
    final acompte = mapSite(devis['acompte']);
    final changements = mapSite(devis['changements']);
    final version = devis['version'] is num ? devis['version'] as num : 1;
    final lignes = listeSite(devis['lignes']);
    final regles = mapSite(devis['signature']);
    final aSigner = devis['etat'] == 'a_signer' && regles.isNotEmpty;
    final contact = mapSite(vue['contact']);
    final entreprise = texteSite(vue['entreprise']);

    return [
      ClPrix(
        titre: texteSite(vue['titre']),
        montant: '${texteSite(devis['totalTtc'])} TTC',
        detail: acompte.isNotEmpty
            ? '${texteSite(acompte['detail']).split(' · ').first} : '
                '${texteSite(acompte['montant'])}'
            : texteSite(devis['titre']),
        lien: changements.isEmpty
            ? ''
            : 'ce qui change depuis la version ${version - 1}',
        onLien: () => setState(() {
          _detail = true;
          _ecarts = true;
        }),
      ),
      ClRangee(
        icone: ClIcones.document,
        titre: _detail ? 'Masquer le détail du devis' : 'Lire le devis complet',
        detail: '${lignes.length} ligne${lignes.length > 1 ? 's' : ''} · '
            '${texteSite(devis['titre'])}',
        fin: Text(_detail ? '˄' : '›',
            style: ClCharte.texte(20, couleur: ClCharte.gris, hauteur: 1)),
        onTap: () => setState(() => _detail = !_detail),
      ),
      if (_detail)
        _DocDevis(
          devis: devis,
          entreprise: entreprise,
          ecarts: _ecarts,
          onEcarts: () => setState(() => _ecarts = !_ecarts),
        ),
      if (aSigner)
        ..._formulaireSignature(regles, contact, entreprise)
      else ...[
        if (_merci.isNotEmpty) ClInfo(_merci),
        if (texteSite(mapSite(devis['retractation'])['texte']).isNotEmpty)
          ClInfo(texteSite(mapSite(devis['retractation'])['texte'])),
        if (mapSite(devis['retractation'])['etat'] == 'ouvert' &&
            _lignesTexte(mapSite(devis['retractation'])['formulaire'])
                .isNotEmpty)
          ..._blocRetractation(mapSite(devis['retractation'])),
        if (devis['etat'] == 'autre')
          const ClInfo("Ce devis n'est pas encore envoyé pour signature par "
              "l'entreprise."),
        if (texteSite(devis['pdf']).isNotEmpty)
          ClBouton(
            devis['etat'] == 'signe'
                ? 'Télécharger le devis signé'
                : 'Télécharger le devis',
            onPressed: () => _ouvrirFichier(
                texteSite(devis['pdf']), texteSite(devis['titre'])),
          ),
        if (contact.isNotEmpty)
          ClBouton("Poser une question à l'entreprise",
              secondaire: true, onPressed: () => _contacter(contact)),
        if (devis['etat'] == 'signe')
          ClNote('Le devis est établi et signé avec $entreprise. Koji '
              'conserve la preuve de signature (date, heure, appareil).'),
        if (devis['etat'] == 'signe') ..._avenants(),
      ],
    ];
  }

  /// « Je changerai d'avis » : délai, formulaire type et « Me rétracter »
  /// avec confirmation (boutons en contour : action destructrice).
  List<Widget> _blocRetractation(Map<String, dynamic> r) {
    final lignes = _lignesTexte(r['formulaire']);
    return [
      Align(
        alignment: Alignment.centerLeft,
        child: ClLien("Je changerai d'avis : où est le formulaire ?",
            taille: 14,
            onTap: () => setState(() {
                  _retractation = !_retractation;
                  _confirmer = false;
                })),
      ),
      if (_retractation)
        Container(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
          decoration: BoxDecoration(
            color: ClCharte.blanc,
            border: Border.all(color: ClCharte.ligne),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(texteSite(r['jusquau']),
                  style: ClCharte.texte(13, graisse: FontWeight.w700)),
              const SizedBox(height: 6),
              Text(
                  'Le formulaire est à la dernière page de votre exemplaire. '
                  "Vous pouvez aussi l'envoyer à l'entreprise, ou annuler ici.",
                  style: ClCharte.texte(13)),
              for (final (i, l) in lignes.indexed) ...[
                const SizedBox(height: 6),
                Text(l,
                    style: ClCharte.texte(13,
                        graisse: i == 0 ? FontWeight.w700 : FontWeight.w400)),
              ],
              const SizedBox(height: 10),
              if (_confirmer) ...[
                Text(
                    "Confirmez-vous l'annulation de ce devis ? L'entreprise en "
                    'sera prévenue et vous rembourse les sommes versées sous '
                    '14 jours.',
                    style: ClCharte.texte(13, hauteur: 1.45)),
                const SizedBox(height: 10),
                ClBouton('Garder le devis',
                    secondaire: true,
                    onPressed: () => setState(() => _confirmer = false)),
                const SizedBox(height: 8),
                ClBouton('Je me rétracte',
                    secondaire: true,
                    charge: _envoiRetractation,
                    onPressed: _retracter),
              ] else
                ClBouton('Me rétracter',
                    secondaire: true,
                    onPressed: () => setState(() => _confirmer = true)),
              if (_erreurRetractation.isNotEmpty) ...[
                const SizedBox(height: 8),
                Semantics(
                  liveRegion: true,
                  child: Text(_erreurRetractation,
                      style: ClCharte.texte(13, graisse: FontWeight.w600)),
                ),
              ],
            ],
          ),
        ),
    ];
  }

  List<Widget> _formulaireSignature(Map<String, dynamic> regles,
      Map<String, dynamic> contact, String entreprise) {
    final retractation = texteSite(regles['retractation']);
    final mention = mapSite(regles['mentionTva']);
    final demarrage = mapSite(regles['demarrage']);
    final complet = _accord &&
        (mention.isEmpty || _mentionTva) &&
        !_signature.vide;
    return [
      if (retractation.isNotEmpty) ClInfo(retractation),
      if (mention.isNotEmpty)
        ClCase(
          cochee: _mentionTva,
          onChanged: (v) => setState(() => _mentionTva = v),
          label: texteSite(mention['libelle']),
          detail: texteSite(mention['texte']),
        ),
      if (demarrage.isNotEmpty)
        ClCase(
          cochee: _demarrage,
          onChanged: (v) => setState(() => _demarrage = v),
          label: texteSite(demarrage['libelle']),
        ),
      ClCase(
        cochee: _accord,
        onChanged: (v) => setState(() => _accord = v),
        label: texteSite(regles['acceptation']),
      ),
      ClPaveSignature(controleur: _signature),
      if (_erreur.isNotEmpty)
        Semantics(
          liveRegion: true,
          child: Text(_erreur,
              style: ClCharte.texte(13, graisse: FontWeight.w600)),
        ),
      ClBouton('Signer le devis',
          charge: _envoi,
          onPressed: complet ? () => _signer(regles) : null),
      // « Demander une modification » (PRO-03.6 ; audit 5, n° 31) : la
      // demande part dans le fil du devis, l'entreprise est prévenue.
      ClDemandeModification(
          onEnvoyer: (texte) => ref
              .read(clientDevisDemandesProvider)
              .demanderModification(widget.quoteId, texte)),
      if (contact.isNotEmpty)
        ClBouton("Poser une question à l'entreprise",
            secondaire: true, onPressed: () => _contacter(contact)),
      ClNote('Le devis est établi et signé avec $entreprise. '
          '${texteSite(regles['preuve'])}'),
    ];
  }

  // ─── Chantier ───────────────────────────────────────────────────────

  List<Widget> _ongletChantier(Map<String, dynamic> vue) {
    final c = mapSite(vue['chantier']);
    if (c.isEmpty) {
      return const [
        ClVide('Le suivi du chantier commence après la signature du devis.'),
      ];
    }
    final avancement = mapSite(c['avancement']);
    final pourcent =
        ((avancement['pourcent'] is num ? avancement['pourcent'] as num : 0)
                    .clamp(0, 100) /
                100)
            .toDouble();
    final prochaine = mapSite(c['prochaine']);
    final signaler = mapSite(c['signaler']);
    final contact = mapSite(vue['contact']);
    final etapes = listeSite(c['etapes']);
    final blocs = <Widget>[
      Semantics(
        label: 'Avancement',
        value: '${(pourcent * 100).round()} %',
        child: Container(
          height: 6,
          color: ClCharte.ligne,
          alignment: Alignment.centerLeft,
          child: FractionallySizedBox(
            widthFactor: pourcent,
            child: const ColoredBox(
                color: ClCharte.marine, child: SizedBox.expand()),
          ),
        ),
      ),
      Text(texteSite(avancement['texte']),
          style: ClCharte.texte(12, couleur: ClCharte.gris)),
      // Dernière photo « après » (`.cl-hero`, PRO-02.2).
      if (texteSite(mapSite(c['photo'])['url']).isNotEmpty)
        ClPhotoApres(
          photo: mapSite(c['photo']),
          onTap: () => ouvrirPhotoApres(context, mapSite(c['photo'])),
        ),
      if (prochaine.isNotEmpty)
        ClRangee(
          icone: _icMaison,
          titre: texteSite(prochaine['titre']),
          detail: texteSite(prochaine['texte']),
        ),
      // Après la réception, pendant la garantie : « Signaler quelque chose »
      // ouvre « Signaler un problème » de la fin de chantier (une réserve).
      if (signaler['mode'] == 'reserve')
        Builder(
          builder: (ligne) => ClRangee(
            icone: _icPhoto,
            titre: 'Signaler quelque chose',
            detail: texteSite(signaler['sousTitre']),
            onTap: () => _versProbleme(ligne),
          ),
        )
      // Pendant les travaux : photo et message, reçus par l'entreprise
      // comme une réserve proposée (audit n° 17, maquette PRO-02.3).
      else if (signaler['mode'] == 'alerte')
        _signaler
            ? ClSignalement(
                quoteId: widget.quoteId,
                entreprise: texteSite(vue['entreprise']),
                taches: listeSite(c['taches']),
                onFermer: () => setState(() => _signaler = false),
              )
            : ClRangee(
                icone: _icPhoto,
                titre: 'Signaler quelque chose',
                detail: texteSite(signaler['sousTitre']),
                onTap: () => setState(() => _signaler = true),
              ),
      if (contact.isNotEmpty)
        ClRangee(
          icone: _icMessage,
          titre: "Écrire à l'entreprise",
          detail: texteSite(contact['sousTitre']),
          onTap: () => _contacter(contact),
        ),
      if (etapes.isNotEmpty) _Etapes(etapes),
      // Fonctions de la page du site, gardées dans l'app (audit n° 19 à 22).
      if (listeSite(c['taches']).isNotEmpty)
        ClOuvrages(
          quoteId: widget.quoteId,
          projectId: texteSite(vue['projectId']),
          entreprise: texteSite(vue['entreprise']),
          taches: listeSite(c['taches']),
          onValide: () {
            ref.invalidate(clientChantierSiteProvider(widget.quoteId));
            setState(() => _vueSignee = null);
          },
        ),
      if (ClFinChantier.aAfficher(mapSite(vue['finChantier'])))
        ClFinChantier(
          key: _finCle,
          quoteId: widget.quoteId,
          fin: mapSite(vue['finChantier']),
          entreprise: texteSite(vue['entreprise']),
          vue: _finVue,
          onVue: (v) => setState(() => _finVue = v),
        ),
    ];
    // Réalisation, sous-traitant, messages de l'entreprise : seulement s'il
    // y a quelque chose (chargés à part) ; collés au dernier bloc, pour ne
    // pas laisser d'espace vide en bas de la page.
    final suite = [
      ClAccordRealisation(
          quoteId: widget.quoteId, entreprise: texteSite(vue['entreprise'])),
      ClSousTraitance(quoteId: widget.quoteId),
      ClSignalements(quoteId: widget.quoteId),
      ClMessagesEntreprise(projectId: texteSite(vue['projectId'])),
    ];
    final dernier = blocs.removeLast();
    return [
      ...blocs,
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [dernier, ...suite],
      ),
    ];
  }

  /// « Signaler quelque chose » après la réception : ouvre le formulaire de
  /// la fin de chantier (`#avis` sur le site) et le fait défiler à l'écran.
  void _versProbleme(BuildContext ligne) {
    setState(() => _finVue = 'probleme');
    WidgetsBinding.instance.addPostFrameCallback((_) {
      var cible = _finCle.currentContext;
      if (cible == null && ligne.mounted) {
        // Fin de chantier pas encore construite (bas de la liste) : on
        // descend d'abord, puis on la cadre.
        final position = Scrollable.maybeOf(ligne)?.position;
        position?.jumpTo(position.maxScrollExtent);
      }
      WidgetsBinding.instance.addPostFrameCallback((_) {
        cible = _finCle.currentContext;
        if (cible != null && cible!.mounted) {
          Scrollable.ensureVisible(cible!,
              duration: const Duration(milliseconds: 250));
        }
      });
    });
  }

  // ─── Paiements ──────────────────────────────────────────────────────

  List<Widget> _ongletPaiements(Map<String, dynamic> vue) {
    final p = mapSite(vue['paiements']);
    final aPayer = mapSite(p['aPayer']);
    // « Payer » (paiement en ligne) seulement si le site le propose.
    final enLigne = mapSite(aPayer['payer']).isNotEmpty;
    return [
      ...clListePaiements(p, ouvrir: _ouvrirFichier),
      if (aPayer.isNotEmpty) ...[
        ClPrix(
          titre: texteSite(aPayer['titre']),
          montant: texteSite(aPayer['montant']),
          detail: texteSite(aPayer['detail']),
        ),
        if (enLigne) ClPayer(aPayer: aPayer, onRetour: _actualiser),
        if (texteSite(aPayer['pdf']).isNotEmpty)
          ClBouton('Télécharger la facture',
              secondaire: enLigne,
              onPressed: () => _ouvrirFichier(
                  texteSite(aPayer['pdf']), texteSite(aPayer['detail']))),
      ] else if (listeSite(p['lignes']).isNotEmpty)
        const ClInfo('Rien à payer pour le moment.'),
      // Toujours, comme le site (audit n° 30) : « Koji ne détient pas les
      // fonds » reste lisible même quand « Payer » est proposé.
      if (texteSite(p['note']).isNotEmpty) ClNote(texteSite(p['note'])),
    ];
  }

  // ─── Documents ──────────────────────────────────────────────────────

  List<Widget> _ongletDocuments(Map<String, dynamic> vue) {
    final docs = mapSite(vue['documents']);
    final photos = listeSite(mapSite(vue['chantier'])['photos'])
        .where((p) => texteSite(p['url']).isNotEmpty)
        .toList();
    return [
      for (final d in listeSite(docs['liste']))
        if (d['type'] == 'photos' && photos.isNotEmpty) ...[
          ClRangee(
            icone: _icPhoto,
            titre: texteSite(d['titre']),
            detail: texteSite(d['detail']),
            fin: Text(_galerie ? '˄' : '›',
                style: ClCharte.texte(20, couleur: ClCharte.gris, hauteur: 1)),
            onTap: () => setState(() => _galerie = !_galerie),
          ),
          if (_galerie) ClGaleriePhotos(photos),
        ] else
        texteSite(d['lien']).isEmpty
            ? Opacity(
                opacity: 0.75,
                child: ClRangee(
                  icone: ClIcones.document,
                  titre: texteSite(d['titre']),
                  detail: texteSite(d['detail']),
                ),
              )
            : ClRangee(
                icone: ClIcones.document,
                titre: texteSite(d['titre']),
                detail: texteSite(d['detail']),
                onTap: () => _ouvrirFichier(
                    texteSite(d['lien']), texteSite(d['titre'])),
              ),
      if (texteSite(docs['note']).isNotEmpty) ClNote(texteSite(docs['note'])),
    ];
  }
}

/// Le devis lisible en entier (`.cw-doc`) : lignes regroupées par lot,
/// totaux, ce qui change depuis la version précédente, l'entreprise.
class _DocDevis extends StatelessWidget {
  const _DocDevis({
    required this.devis,
    required this.entreprise,
    required this.ecarts,
    required this.onEcarts,
  });

  final Map<String, dynamic> devis;
  final String entreprise;
  final bool ecarts;
  final VoidCallback onEcarts;

  @override
  Widget build(BuildContext context) {
    final lignes = listeSite(devis['lignes']);
    final lots = <String>[];
    for (final l in lignes) {
      final lot = texteSite(l['lot']);
      if (lot.isNotEmpty && !lots.contains(lot)) lots.add(lot);
    }
    final parLot = lots.length > 1;
    final changements = mapSite(devis['changements']);
    final ent = mapSite(devis['entreprise']);
    final gris = ClCharte.texte(12, couleur: ClCharte.gris);
    const filet = BorderSide(color: Color(0xFFEFEBE3));

    Widget ligne(Map<String, dynamic> l) {
      final note = texteSite(l['note']);
      return Container(
        padding: const EdgeInsets.symmetric(vertical: 9),
        decoration: const BoxDecoration(border: Border(bottom: filet)),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(texteSite(l['libelle']), style: ClCharte.texte(14)),
                  if (note.isNotEmpty) Text(note, style: gris),
                ],
              ),
            ),
            const SizedBox(width: 12),
            Text(texteSite(l['montantHt']), style: ClCharte.texte(14)),
          ],
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: ClCharte.blanc,
        border: Border.all(color: ClCharte.ligne),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.only(bottom: 10),
            decoration: const BoxDecoration(
              border: Border(
                  bottom: BorderSide(color: ClCharte.marine, width: 2)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(texteSite(devis['titre']), style: ClCharte.titre(20)),
                Text(
                  [
                    entreprise,
                    texteSite(devis['date']),
                    texteSite(devis['validite']),
                  ].where((t) => t.isNotEmpty).join(' · '),
                  style: ClCharte.texte(13, couleur: ClCharte.gris),
                ),
              ],
            ),
          ),
          if (texteSite(devis['objet']).isNotEmpty) ...[
            const SizedBox(height: 14),
            Text(texteSite(devis['objet']), style: gris),
          ],
          const SizedBox(height: 14),
          Container(
            padding: const EdgeInsets.symmetric(vertical: 6),
            decoration: const BoxDecoration(
                border: Border(bottom: BorderSide(color: ClCharte.ligne))),
            child: Row(
              children: [
                Expanded(
                    child: Text('Travaux',
                        style: gris.copyWith(fontWeight: FontWeight.w600))),
                Text('Montant HT',
                    style: gris.copyWith(fontWeight: FontWeight.w600)),
              ],
            ),
          ),
          if (parLot)
            for (final lot in lots) ...[
              Container(
                padding: const EdgeInsets.only(top: 14, bottom: 4),
                decoration: const BoxDecoration(
                    border: Border(bottom: BorderSide(color: ClCharte.ligne))),
                child: Text(lot,
                    style: ClCharte.texte(12, graisse: FontWeight.w700)),
              ),
              for (final l in lignes.where((l) => texteSite(l['lot']) == lot))
                ligne(l),
            ]
          else
            for (final l in lignes) ligne(l),
          const SizedBox(height: 14),
          for (final t in listeSite(devis['totaux']))
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.baseline,
                textBaseline: TextBaseline.alphabetic,
                children: [
                  Expanded(
                    child: Text(texteSite(t['libelle']),
                        textAlign: TextAlign.right,
                        style: ClCharte.texte(14, couleur: ClCharte.gris)),
                  ),
                  const SizedBox(width: 24),
                  Text(
                    texteSite(t['montant']),
                    style: t['fort'] == true
                        ? ClCharte.titre(20)
                        : ClCharte.texte(14, graisse: FontWeight.w600),
                  ),
                ],
              ),
            ),
          if (changements.isNotEmpty) ...[
            const SizedBox(height: 8),
            ClLien(texteSite(changements['texte']), taille: 14, onTap: onEcarts),
            if (ecarts) ...[
              const SizedBox(height: 8),
              _Ecarts(changements),
            ],
          ],
          if (texteSite(ent['detail']).isNotEmpty) ...[
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.only(top: 12),
              decoration: const BoxDecoration(
                  border: Border(top: BorderSide(color: ClCharte.ligne))),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(texteSite(ent['nom']),
                      style: ClCharte.texte(13, graisse: FontWeight.w700)),
                  Text(texteSite(ent['detail']), style: gris),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// Écarts avec la version précédente (`.kc2-ecarts`), et « Voir la
/// version 1 en entier » en lecture seule, comme la page du lien
/// (PRO-03.6 ; audit 5, n° 32).
class _Ecarts extends StatefulWidget {
  const _Ecarts(this.changements);

  final Map<String, dynamic> changements;

  @override
  State<_Ecarts> createState() => _EcartsState();
}

class _EcartsState extends State<_Ecarts> {
  bool _avantEnEntier = false;

  @override
  Widget build(BuildContext context) {
    final changements = widget.changements;
    final avant = mapSite(changements['avant']);
    final lignesAvant = listeSite(avant['lignes']);
    final titreAvant = texteSite(avant['titre']);
    Widget rangee(Widget gauche, String droite) => Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: gauche),
              const SizedBox(width: 12),
              Text('$droite TTC',
                  style: ClCharte.texte(13, graisse: FontWeight.w700)),
            ],
          ),
        );
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 6),
      decoration: BoxDecoration(
        color: ClCharte.riz,
        border: Border.all(color: ClCharte.ligne),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final l in listeSite(changements['lignes']))
            rangee(
              Text.rich(
                TextSpan(children: [
                  WidgetSpan(
                    alignment: PlaceholderAlignment.middle,
                    child: Container(
                      margin: const EdgeInsets.only(right: 8),
                      padding: const EdgeInsets.symmetric(horizontal: 6),
                      decoration: BoxDecoration(
                          border: Border.all(color: ClCharte.marine)),
                      child: Text(texteSite(l['type']),
                          style: ClCharte.texte(11, graisse: FontWeight.w700)),
                    ),
                  ),
                  TextSpan(text: texteSite(l['libelle'])),
                ]),
                style: ClCharte.texte(13),
              ),
              texteSite(l['ecart']),
            ),
          if (avant.isNotEmpty)
            rangee(Text(texteSite(avant['titre']), style: ClCharte.texte(13)),
                texteSite(avant['total'])),
          if (texteSite(changements['note']).isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Text(texteSite(changements['note']),
                  style: ClCharte.texte(12, couleur: ClCharte.gris)),
            ),
          if (lignesAvant.isNotEmpty && titreAvant.isNotEmpty) ...[
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Align(
                alignment: Alignment.centerLeft,
                child: ClLien(
                  _avantEnEntier
                      ? 'Masquer la ${titreAvant.toLowerCase()}'
                      : 'Voir la ${titreAvant.toLowerCase()} en entier',
                  taille: 13,
                  onTap: () =>
                      setState(() => _avantEnEntier = !_avantEnEntier),
                ),
              ),
            ),
            if (_avantEnEntier)
              Semantics(
                label: '$titreAvant, lecture seule',
                container: true,
                child: Container(
                  margin: const EdgeInsets.only(bottom: 8),
                  padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
                  decoration: BoxDecoration(
                    color: ClCharte.blanc,
                    border: Border.all(color: ClCharte.ligne),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text('$titreAvant · travaux',
                          style: ClCharte.texte(12,
                              couleur: ClCharte.gris,
                              graisse: FontWeight.w600)),
                      const SizedBox(height: 4),
                      for (final l in lignesAvant)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 6),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(
                                  child: Text(texteSite(l['libelle']),
                                      style: ClCharte.texte(13))),
                              const SizedBox(width: 12),
                              Text(texteSite(l['montantHt']),
                                  style: ClCharte.texte(13)),
                            ],
                          ),
                        ),
                    ],
                  ),
                ),
              ),
          ],
        ],
      ),
    );
  }
}

/// Étapes du chantier (`.cw-steps`) : faite (rond marine et coche), en
/// cours (rond sable), à venir (numéro).
class _Etapes extends StatelessWidget {
  const _Etapes(this.etapes);

  final List<Map<String, dynamic>> etapes;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      decoration: BoxDecoration(
        color: ClCharte.blanc,
        border: Border.all(color: ClCharte.ligne),
      ),
      child: Column(
        children: [
          for (final (i, e) in etapes.indexed)
            Container(
              padding: const EdgeInsets.symmetric(vertical: 12),
              decoration: BoxDecoration(
                border: i == 0
                    ? null
                    : const Border(top: BorderSide(color: Color(0xFFEFEBE3))),
              ),
              child: Row(
                children: [
                  Container(
                    width: 28,
                    height: 28,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: switch (e['etat']) {
                        'fait' => ClCharte.marine,
                        'en_cours' => ClCharte.sable,
                        _ => null,
                      },
                      border: Border.all(color: ClCharte.marine, width: 1.5),
                    ),
                    child: e['etat'] == 'fait'
                        ? const KojiIcon(KojiIcons.check,
                            size: 14, color: ClCharte.blanc, strokeWidth: 3)
                        : Text('${i + 1}',
                            style: ClCharte.texte(13,
                                graisse: FontWeight.w700, hauteur: 1)),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(texteSite(e['titre']),
                            style:
                                ClCharte.texte(14, graisse: FontWeight.w700)),
                        if (texteSite(e['detail']).isNotEmpty)
                          Text(texteSite(e['detail']),
                              style: ClCharte.texte(12,
                                  couleur: ClCharte.gris)),
                      ],
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}
