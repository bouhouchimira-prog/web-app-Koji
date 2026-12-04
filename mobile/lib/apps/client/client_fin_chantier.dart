import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_chantier_widgets.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

// Koji Client après la réception (maquette PRO-02.6, téléphone « chantier
// terminé ») : dossier de fin de chantier, garanties, « Signaler un
// problème » (arrive à l'entreprise comme une réserve pendant la garantie
// de parfait achèvement) et « Donner votre avis ». Gabarit web :
// components/ClientFinChantier.jsx ; mêmes textes, mêmes règles, mêmes
// appels (POST /api/client/reserves, POST /api/client/avis).

/// Critères notés de l'avis (lib/avis.js, CRITERES).
const criteresAvis = [
  ('ponctualite', 'Ponctualité'),
  ('proprete', 'Propreté'),
  ('communication', 'Communication'),
  ('prix', 'Respect du prix'),
];

const _mois = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août',
  'septembre', 'octobre', 'novembre', 'décembre',
];

/// « 2026-12-04… » → « 4 décembre 2026 » (dateLongue du site), "" sinon.
String dateLongueFin(String jour) {
  final m = RegExp(r'^(\d{4})-(\d{2})-(\d{2})').firstMatch(jour.trim());
  if (m == null) return '';
  final mois = int.parse(m.group(2)!);
  if (mois < 1 || mois > 12) return '';
  return '${int.parse(m.group(3)!)} ${_mois[mois - 1]} ${m.group(1)}';
}

/// Type d'une photo d'après ses premiers octets : les seuls acceptés par le
/// site pour une réserve (JPEG, PNG, WebP), "" sinon.
String typePhotoReserve(Uint8List o) {
  bool a(int i, List<int> attendu) =>
      o.length >= i + attendu.length &&
      [for (var k = 0; k < attendu.length; k++) o[i + k] == attendu[k]]
          .every((b) => b);
  if (a(0, [0xFF, 0xD8, 0xFF])) return 'image/jpeg';
  if (a(0, [0x89, 0x50, 0x4E, 0x47])) return 'image/png';
  if (a(0, [0x52, 0x49, 0x46, 0x46]) && a(8, [0x57, 0x45, 0x42, 0x50])) {
    return 'image/webp';
  }
  return '';
}

/// Photo du problème : appareil photo ou galerie. Remplacé dans les tests.
final clientChoisirPhotoProvider =
    Provider<Future<Uint8List?> Function(BuildContext context)>(
        (ref) => (context) async {
              final source = await showModalBottomSheet<ImageSource>(
                context: context,
                builder: (c) => SafeArea(
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    ListTile(
                        title: const Text('Prendre une photo'),
                        onTap: () => Navigator.pop(c, ImageSource.camera)),
                    ListTile(
                        title: const Text('Choisir dans la galerie'),
                        onTap: () => Navigator.pop(c, ImageSource.gallery)),
                  ]),
                ),
              );
              if (source == null) return null;
              final f = await ImagePicker()
                  .pickImage(source: source, maxWidth: 1600, imageQuality: 80);
              return f?.readAsBytes();
            });

/// La fin de chantier vue par le client (`finChantier` de
/// GET /api/client/chantier/{id} : receptionLe, parfaitJusqua,
/// dossierFinLe, avisLe, avisPossible). Rien n'apparaît avant la réception
/// tant qu'un avis n'est pas possible. [vue] (« », « probleme », « avis »)
/// est tenue par l'écran, pour que « Signaler quelque chose » puisse ouvrir
/// le formulaire.
class ClFinChantier extends ConsumerStatefulWidget {
  const ClFinChantier({
    super.key,
    required this.quoteId,
    required this.fin,
    required this.entreprise,
    required this.vue,
    required this.onVue,
    this.aujourdhui,
  });

  final String quoteId;
  final Map<String, dynamic> fin;
  final String entreprise;
  final String vue;
  final ValueChanged<String> onVue;

  /// Jour de référence (AAAA-MM-JJ) ; aujourd'hui par défaut.
  final String? aujourdhui;

  /// Même condition que le site : réception faite, ou avis possible.
  static bool aAfficher(Map<String, dynamic> fin) =>
      texteSite(fin['receptionLe']).isNotEmpty || fin['avisPossible'] == true;

  @override
  ConsumerState<ClFinChantier> createState() => _ClFinChantierState();
}

class _ClFinChantierState extends ConsumerState<ClFinChantier>
    with AutomaticKeepAliveClientMixin {
  // Avis.
  int _note = 0;
  final _criteres = <String, int>{};
  final _texteAvis = TextEditingController();
  bool _accordPhotos = false;
  // Problème.
  final _texteProbleme = TextEditingController();
  final _lieu = TextEditingController();
  Uint8List? _photo;
  String _typePhoto = '';

  bool _envoi = false;
  String _message = '';
  String _avisLe = '';

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _avisLe = texteSite(widget.fin['avisLe']);
  }

  @override
  void didUpdateWidget(ClFinChantier ancien) {
    super.didUpdateWidget(ancien);
    final avisLe = texteSite(widget.fin['avisLe']);
    if (avisLe.isNotEmpty) _avisLe = avisLe;
  }

  @override
  void dispose() {
    _texteAvis.dispose();
    _texteProbleme.dispose();
    _lieu.dispose();
    super.dispose();
  }

  String get _ent => widget.entreprise;

  String _erreur(Object err, String parDefaut) =>
      err is KojiWebApiException && err.message.trim().isNotEmpty
          ? err.message
          : parDefaut;

  Future<void> _envoyerAvis() async {
    if (_envoi || _note == 0) return;
    setState(() {
      _envoi = true;
      _message = '';
    });
    try {
      final r = await ref.read(marketplaceRepositoryProvider).donnerAvisClient(
            quoteId: widget.quoteId,
            note: _note,
            criteres: Map.of(_criteres),
            texte: _texteAvis.text,
            accordPhotos: _accordPhotos,
          );
      if (!mounted) return;
      final creeLe = texteSite(mapSite(r['avis'])['creeLe']);
      setState(() {
        _avisLe = creeLe.isNotEmpty
            ? creeLe
            : DateTime.now().toUtc().toIso8601String();
        _message = "Merci : votre avis est publié sur la page de l'entreprise.";
      });
      widget.onVue('');
    } catch (err) {
      if (mounted) {
        setState(() =>
            _message = _erreur(err, "Votre avis n'a pas pu être publié."));
      }
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  Future<void> _envoyerProbleme() async {
    final texte = _texteProbleme.text.trim();
    if (_envoi || texte.isEmpty) return;
    setState(() {
      _envoi = true;
      _message = '';
    });
    try {
      await ref.read(marketplaceRepositoryProvider).signalerReserveClient(
            quoteId: widget.quoteId,
            texte: _texteProbleme.text,
            lieu: _lieu.text,
            photo: _photo,
            typePhoto: _typePhoto.isEmpty ? 'image/jpeg' : _typePhoto,
          );
      if (!mounted) return;
      _texteProbleme.clear();
      _lieu.clear();
      setState(() {
        _photo = null;
        _typePhoto = '';
        _message = '${_ent.isEmpty ? "L'entreprise" : _ent} le reçoit comme '
            'une réserve et vous répond dans Koji Client.';
      });
      widget.onVue('');
    } catch (err) {
      if (mounted) {
        setState(() =>
            _message = _erreur(err, "Le signalement n'a pas pu partir."));
      }
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  Future<void> _choisirPhoto() async {
    final octets = await ref.read(clientChoisirPhotoProvider)(context);
    if (octets == null || !mounted) return;
    final type = typePhotoReserve(octets);
    if (type.isEmpty) {
      setState(() => _message = 'Photo en JPEG, PNG ou WebP.');
      return;
    }
    if (octets.length > 8 * 1024 * 1024) {
      setState(() => _message = 'Photo trop lourde (8 Mo au plus).');
      return;
    }
    setState(() {
      _photo = octets;
      _typePhoto = type;
      _message = '';
    });
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final fin = widget.fin;
    if (!ClFinChantier.aAfficher(fin)) return const SizedBox.shrink();
    final receptionLe = texteSite(fin['receptionLe']);
    final parfaitJusqua = texteSite(fin['parfaitJusqua']);
    final aujourdhui = widget.aujourdhui ??
        DateTime.now().toUtc().toIso8601String().substring(0, 10);
    final garantieEnCours = receptionLe.isNotEmpty &&
        parfaitJusqua.compareTo(aujourdhui) >= 0;
    final avisPossible = fin['avisPossible'] == true;
    final vue = widget.vue;
    String jusqua(String jour, String duree) =>
        jour.isEmpty ? duree : "jusqu'au ${dateLongueFin(jour)}";

    final blocs = <Widget>[
      Text(
        receptionLe.isNotEmpty
            ? 'Votre chantier, terminé le ${dateLongueFin(receptionLe)}'
            : 'Votre chantier est terminé',
        style: ClCharte.titre(20),
      ),
      if (texteSite(fin['dossierFinLe']).isNotEmpty)
        ClRangee(
          titre: 'Dossier de fin de chantier',
          detail: 'PV, factures, photos, notices, garanties',
          onTap: () => _ouvrirDossier(),
        ),
      if (receptionLe.isNotEmpty)
        ClRangee(
          titre: 'Vos garanties',
          // Les trois garanties datées depuis la réception (audit outils
          // n° 24) ; un ancien serveur n'envoie que la première date.
          detail: 'parfait achèvement ${jusqua(parfaitJusqua, '1 an')}'
              ' · bon fonctionnement '
              '${jusqua(texteSite(fin['fonctionnementJusqua']), '2 ans')}'
              ' · décennale '
              '${jusqua(texteSite(fin['decennaleJusqua']), '10 ans')}',
        ),
      if (garantieEnCours)
        ClRangee(
          titre: 'Signaler un problème',
          detail: 'avec une photo · '
              '${_ent.isEmpty ? "l'entreprise" : _ent} est prévenu',
          fin: Text(vue == 'probleme' ? '˄' : '›',
              style: ClCharte.texte(20, couleur: ClCharte.gris, hauteur: 1)),
          onTap: () => widget.onVue(vue == 'probleme' ? '' : 'probleme'),
        ),
      if (vue == 'probleme' && garantieEnCours) _formulaireProbleme(),
      if (avisPossible && _avisLe.isEmpty)
        vue == 'avis'
            ? _formulaireAvis()
            : ClBouton('Donner votre avis', onPressed: () => widget.onVue('avis')),
      if (_avisLe.isNotEmpty)
        ClNote('Votre avis est publié depuis le ${dateLongueFin(_avisLe)}. '
            'Merci !'),
      if (_message.isNotEmpty)
        Semantics(liveRegion: true, child: ClInfo(_message)),
    ];

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (i, b) in blocs.indexed) ...[
          if (i > 0) const SizedBox(height: ClCharte.ecart),
          b,
        ],
      ],
    );
  }

  Future<void> _ouvrirDossier() async {
    try {
      await ref.read(clientOuvrirFichierProvider)(
          '/api/client/quotes/${Uri.encodeComponent(widget.quoteId)}/dossier',
          'Dossier de fin de chantier');
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(_erreur(err, "Impossible d'ouvrir le document."))));
    }
  }

  Widget _cadre(List<Widget> enfants) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: ClCharte.blanc,
          border: Border.all(color: ClCharte.marine),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (i, e) in enfants.indexed) ...[
              if (i > 0) const SizedBox(height: 10),
              e,
            ],
          ],
        ),
      );

  Widget _formulaireProbleme() {
    final ent = _ent.isEmpty ? "L'entreprise" : _ent;
    return _cadre([
      ClChamp(
        label: 'Ce qui ne va pas',
        controller: _texteProbleme,
        maxLines: 3,
        hint: "Le joint en bas de la douche se décolle dans l'angle.",
        onChanged: (_) => setState(() {}),
      ),
      ClChamp(
        label: 'Où',
        controller: _lieu,
        hint: 'Douche, angle du receveur',
      ),
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Photo', style: ClCharte.texte(12, couleur: ClCharte.gris)),
          const SizedBox(height: 4),
          if (_photo != null) ...[
            SizedBox(
              height: 140,
              child: Image.memory(_photo!,
                  fit: BoxFit.cover,
                  semanticLabel: 'Photo du problème'),
            ),
            const SizedBox(height: 6),
          ],
          ClBouton(_photo == null ? 'Ajouter une photo' : 'Changer la photo',
              secondaire: true, onPressed: _envoi ? null : _choisirPhoto),
        ],
      ),
      ClNote('$ent le reçoit comme une réserve et vous répond dans Koji '
          'Client.'),
      ClBouton('Envoyer',
          charge: _envoi,
          onPressed:
              _texteProbleme.text.trim().isEmpty ? null : _envoyerProbleme),
    ]);
  }

  Widget _formulaireAvis() {
    return _cadre([
      Text("Comment s'est passé votre chantier ?",
          style: ClCharte.texte(15, graisse: FontWeight.w600)),
      ClEtoiles(
        valeur: _note,
        label: 'Note globale',
        grand: true,
        onChanged: (n) => setState(() => _note = n),
      ),
      for (final (id, label) in criteresAvis)
        Row(
          children: [
            Expanded(child: Text(label, style: ClCharte.texte(14))),
            ClEtoiles(
              valeur: _criteres[id] ?? 0,
              label: label,
              onChanged: (n) => setState(() => _criteres[id] = n),
            ),
          ],
        ),
      ClChamp(
        label: 'Votre avis',
        controller: _texteAvis,
        maxLines: 4,
        hint: 'Équipe ponctuelle et propre, chantier tenu dans les temps…',
      ),
      ClCase(
        cochee: _accordPhotos,
        onChanged: (v) => setState(() => _accordPhotos = v),
        label: "J'accepte que les photos avant / après soient publiées, sans "
            'adresse ni visage',
      ),
      const ClNote('Votre avis est publié tel quel sur la page de '
          "l'entreprise, avec votre prénom et l'initiale de votre nom. Aucune "
          'contrepartie n\'est proposée en échange.'),
      ClBouton('Publier mon avis',
          charge: _envoi, onPressed: _note == 0 ? null : _envoyerAvis),
    ]);
  }
}

/// Une étoile pleine à cinq branches (le « ★ » du site), dessinée pour ne
/// dépendre d'aucune police.
class _Etoile extends CustomPainter {
  const _Etoile(this.couleur);

  final Color couleur;

  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    final r = size.shortestSide / 2;
    final chemin = Path();
    for (var k = 0; k < 10; k++) {
      final rayon = k.isEven ? r : r * 0.45;
      final angle = -math.pi / 2 + k * math.pi / 5;
      final p = c + Offset(math.cos(angle), math.sin(angle)) * rayon;
      k == 0 ? chemin.moveTo(p.dx, p.dy) : chemin.lineTo(p.dx, p.dy);
    }
    canvas.drawPath(chemin..close(), Paint()..color = couleur);
  }

  @override
  bool shouldRepaint(_Etoile ancien) => ancien.couleur != couleur;
}

/// Cinq étoiles à toucher (`.cfc-stars`) : marine jusqu'à la note choisie.
class ClEtoiles extends StatelessWidget {
  const ClEtoiles({
    super.key,
    required this.valeur,
    required this.label,
    required this.onChanged,
    this.grand = false,
  });

  final int valeur;
  final String label;
  final ValueChanged<int> onChanged;
  final bool grand;

  @override
  Widget build(BuildContext context) {
    final taille = grand ? 32.0 : 22.0;
    return Semantics(
      label: label,
      container: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var i = 1; i <= 5; i++)
            Semantics(
              button: true,
              inMutuallyExclusiveGroup: true,
              selected: valeur == i,
              label: '$i sur 5',
              excludeSemantics: true,
              child: GestureDetector(
                key: ValueKey('etoile-$label-$i'),
                behavior: HitTestBehavior.opaque,
                onTap: () => onChanged(i),
                child: Padding(
                  padding: EdgeInsets.symmetric(
                      horizontal: grand ? 3 : 2, vertical: 4),
                  child: CustomPaint(
                    size: Size.square(taille),
                    painter: _Etoile(
                        i <= valeur ? ClCharte.marine : ClCharte.ligne),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
