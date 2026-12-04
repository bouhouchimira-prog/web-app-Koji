import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_chantier_widgets.dart';
import 'package:koji/apps/client/client_fin_chantier.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

// Onglet Chantier de Koji Client (maquettes CLI-02, PRO-02.3, PRO-02.6 et
// PRO-14.1) : ce que la page du site fait déjà et que l'app n'avait pas
// (audit du 1er déc., n° 17, 19 à 22). Gabarit web :
// app/client/chantier/[id]/page.jsx et components/ClientSousTraitant.jsx,
// components/ClientAccordRealisation.jsx. Mêmes routes, mêmes libellés.

String _s(dynamic v) => v is String ? v.trim() : '';

String _erreur(Object err, String defaut) =>
    err is KojiWebApiException && err.message.isNotEmpty ? err.message : defaut;

/// Types d'un signalement (lib/signalement-chantier.js du site).
const typesSignalement = [
  ('autre', 'Autre chose à signaler'),
  ('degat', 'Dégât matériel'),
  ('fuite', 'Fuite ou dégât des eaux'),
  ('incendie', 'Incendie ou fumée'),
  ('urgence', 'Urgence'),
];

final clientSousTraitanceProvider = FutureProvider.autoDispose
    .family<List<Map<String, dynamic>>, String>((ref, quoteId) =>
        ref.watch(marketplaceRepositoryProvider).getSousTraitance(quoteId));

final clientAccordRealisationProvider = FutureProvider.autoDispose
    .family<Map<String, dynamic>?, String>((ref, quoteId) =>
        ref.watch(marketplaceRepositoryProvider).getAccordRealisation(quoteId));

final clientSignalementsProvider = FutureProvider.autoDispose
    .family<List<Map<String, dynamic>>, String>((ref, quoteId) =>
        ref.watch(marketplaceRepositoryProvider).getSignalementsClient(quoteId));

final clientMessagesProjetProvider = FutureProvider.autoDispose
    .family<List<Map<String, dynamic>>, String>((ref, projectId) => projectId
            .isEmpty
        ? Future.value(const <Map<String, dynamic>>[])
        : ref.watch(marketplaceRepositoryProvider).getMessagesProjet(projectId));

final clientFilOuvrageProvider = FutureProvider.autoDispose
    .family<List<Map<String, dynamic>>, String>((ref, taskId) =>
        ref.watch(marketplaceRepositoryProvider).getFilOuvrage(taskId));

/// Cadre blanc d'un bloc (`.cfc`, `.kc2-form`).
class _Cadre extends StatelessWidget {
  const _Cadre({
    required this.children,
    this.marine = false,
    this.espaceAvant = false,
  });

  final List<Widget> children;
  final bool marine;

  /// Écart au-dessus (bloc posé sous un autre, hors de la liste de ClCorps).
  final bool espaceAvant;

  @override
  Widget build(BuildContext context) => Container(
        width: double.infinity,
        margin: EdgeInsets.only(top: espaceAvant ? ClCharte.ecart : 0),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: ClCharte.blanc,
          border: Border.all(color: marine ? ClCharte.marine : ClCharte.ligne),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (i, w) in children.indexed) ...[
              if (i > 0) const SizedBox(height: 10),
              w,
            ],
          ],
        ),
      );
}

/// Choix d'une valeur parmi quelques-unes (étiquettes au trait, la choisie
/// pleine).
class _Choix extends StatelessWidget {
  const _Choix({
    required this.options,
    required this.valeur,
    required this.onChanged,
  });

  final List<(String, String)> options;
  final String valeur;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) => Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          for (final (cle, libelle) in options)
            Semantics(
              button: true,
              selected: cle == valeur,
              child: GestureDetector(
                onTap: () => onChanged(cle),
                behavior: HitTestBehavior.opaque,
                child: Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  decoration: BoxDecoration(
                    color: cle == valeur ? ClCharte.marine : ClCharte.blanc,
                    border: Border.all(color: ClCharte.marine),
                  ),
                  child: Text(libelle,
                      style: ClCharte.texte(13,
                          graisse: FontWeight.w600,
                          couleur: cle == valeur
                              ? ClCharte.blanc
                              : ClCharte.marine)),
                ),
              ),
            ),
        ],
      );
}

// ─── « Signaler quelque chose » pendant les travaux (n° 17) ──────────────

/// Photo, message, type et ouvrages : l'entreprise le reçoit comme une
/// réserve proposée (POST /api/client/reserves) et vous répond.
class ClSignalement extends ConsumerStatefulWidget {
  const ClSignalement({
    super.key,
    required this.quoteId,
    required this.entreprise,
    required this.onFermer,
    this.taches = const [],
    this.tache,
  });

  final String quoteId;
  final String entreprise;
  final VoidCallback onFermer;

  /// Ouvrages du chantier, à cocher (facultatif).
  final List<Map<String, dynamic>> taches;

  /// Signalement sur un seul ouvrage.
  final Map<String, dynamic>? tache;

  @override
  ConsumerState<ClSignalement> createState() => _ClSignalementState();
}

class _ClSignalementState extends ConsumerState<ClSignalement> {
  final _message = TextEditingController();
  String _type = 'autre';
  final _choix = <String>{};
  Uint8List? _photo;
  String _typePhoto = '';
  bool _envoi = false;
  String _erreurTexte = '';
  String _numero = '';
  bool _envoye = false;

  @override
  void dispose() {
    _message.dispose();
    super.dispose();
  }

  Future<void> _choisirPhoto() async {
    final octets = await ref.read(clientChoisirPhotoProvider)(context);
    if (octets == null || !mounted) return;
    final type = typePhotoReserve(octets);
    if (type.isEmpty) {
      setState(() => _erreurTexte = 'Photo en JPEG, PNG ou WebP.');
      return;
    }
    if (octets.length > 8 * 1024 * 1024) {
      setState(() => _erreurTexte = 'Photo trop lourde (8 Mo au plus).');
      return;
    }
    setState(() {
      _photo = octets;
      _typePhoto = type;
      _erreurTexte = '';
    });
  }

  Future<void> _envoyer() async {
    final texte = _message.text.trim();
    if (texte.isEmpty || _envoi) return;
    setState(() {
      _envoi = true;
      _erreurTexte = '';
    });
    final cibles = widget.tache != null
        ? [_s(widget.tache!['id'])]
        : widget.taches
            .map((t) => _s(t['id']))
            .where(_choix.contains)
            .toList();
    try {
      final r = await ref.read(marketplaceRepositoryProvider).signalerReserveClient(
            quoteId: widget.quoteId,
            texte: texte,
            type: _type,
            taskIds: cibles,
            photo: _photo,
            typePhoto: _typePhoto.isEmpty ? 'image/jpeg' : _typePhoto,
          );
      if (!mounted) return;
      _message.clear();
      // « Vos signalements » relu : le nouveau y apparaît.
      ref.invalidate(clientSignalementsProvider(widget.quoteId));
      setState(() {
        _numero = _s(mapSite(r['reserve'])['numero']);
        _envoye = true;
        _photo = null;
        _choix.clear();
      });
    } catch (err) {
      if (mounted) {
        setState(() => _erreurTexte =
            _erreur(err, "Le message n'est pas parti. Réessayez."));
      }
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final nom = widget.entreprise.isEmpty ? "L'entreprise" : widget.entreprise;
    if (_envoye) {
      return _Cadre(marine: true, children: [
        ClInfo("C'est envoyé${_numero.isEmpty ? '' : ' (signalement $_numero)'}"
            ' : $nom est prévenue et vous répond.'),
        ClBouton('Fermer', secondaire: true, onPressed: widget.onFermer),
      ]);
    }
    final tache = widget.tache;
    return _Cadre(marine: true, children: [
      Text("De quoi s'agit-il ?",
          style: ClCharte.texte(13, graisse: FontWeight.w700)),
      _Choix(
        options: typesSignalement,
        valeur: _type,
        onChanged: (v) => setState(() => _type = v),
      ),
      ClChamp(
        label: tache == null
            ? 'Votre message'
            : 'Votre message sur « ${_s(tache['libelle'])} »',
        controller: _message,
        maxLines: 3,
        hint: 'Ce que vous avez remarqué, où, depuis quand.',
        onChanged: (_) => setState(() {}),
      ),
      if (tache == null && widget.taches.isNotEmpty) ...[
        Text('Ouvrages concernés (facultatif)',
            style: ClCharte.texte(12, couleur: ClCharte.gris)),
        for (final t in widget.taches)
          ClCase(
            cochee: _choix.contains(_s(t['id'])),
            label: _s(t['libelle']),
            detail: _s(t['lot']),
            onChanged: (v) => setState(() =>
                v ? _choix.add(_s(t['id'])) : _choix.remove(_s(t['id']))),
          ),
      ],
      ClBouton(_photo == null ? 'Ajouter une photo' : 'Photo ajoutée · changer',
          secondaire: true, onPressed: _envoi ? null : _choisirPhoto),
      ClNote("$nom le reçoit comme une réserve proposée, avec la photo, et "
          'vous répond.'),
      if (_erreurTexte.isNotEmpty)
        Semantics(
          liveRegion: true,
          child: Text(_erreurTexte,
              style: ClCharte.texte(13, graisse: FontWeight.w600)),
        ),
      ClBouton('Envoyer',
          charge: _envoi,
          onPressed: _message.text.trim().isEmpty ? null : _envoyer),
      ClBouton('Annuler', secondaire: true, onPressed: widget.onFermer),
    ]);
  }
}

// ─── Ouvrages du chantier (n° 19) ────────────────────────────────────────

/// « Ouvrages du chantier » : état, « Valider l'ouvrage » quand l'équipe
/// l'a terminé, notes et photos, signalement sur l'ouvrage.
class ClOuvrages extends StatelessWidget {
  const ClOuvrages({
    super.key,
    required this.quoteId,
    required this.projectId,
    required this.entreprise,
    required this.taches,
    required this.onValide,
  });

  final String quoteId;
  final String projectId;
  final String entreprise;
  final List<Map<String, dynamic>> taches;
  final VoidCallback onValide;

  @override
  Widget build(BuildContext context) {
    if (taches.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Text('Ouvrages du chantier', style: ClCharte.titre(18)),
        ),
        for (final (i, t) in taches.indexed) ...[
          if (i > 0) const SizedBox(height: 8),
          _Ouvrage(
            key: ValueKey('ouvrage-${_s(t['id'])}'),
            tache: t,
            quoteId: quoteId,
            projectId: projectId,
            entreprise: entreprise,
            onValide: onValide,
          ),
        ],
      ],
    );
  }
}

class _Ouvrage extends ConsumerStatefulWidget {
  const _Ouvrage({
    super.key,
    required this.tache,
    required this.quoteId,
    required this.projectId,
    required this.entreprise,
    required this.onValide,
  });

  final Map<String, dynamic> tache;
  final String quoteId;
  final String projectId;
  final String entreprise;
  final VoidCallback onValide;

  @override
  ConsumerState<_Ouvrage> createState() => _OuvrageState();
}

class _OuvrageState extends ConsumerState<_Ouvrage> {
  bool _ouvert = false;
  bool _signaler = false;
  bool _envoi = false;
  bool _validation = false;
  String _erreurTexte = '';
  final _note = TextEditingController();
  Uint8List? _photo;
  String _typePhoto = '';

  String get _id => _s(widget.tache['id']);

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _valider() async {
    if (_validation) return;
    setState(() {
      _validation = true;
      _erreurTexte = '';
    });
    try {
      await ref.read(marketplaceRepositoryProvider).validerOuvrageClient(_id);
      widget.onValide();
    } catch (err) {
      if (mounted) {
        setState(() => _erreurTexte =
            _erreur(err, "La validation n'a pas pu être enregistrée."));
      }
    } finally {
      if (mounted) setState(() => _validation = false);
    }
  }

  Future<void> _choisirPhoto() async {
    final octets = await ref.read(clientChoisirPhotoProvider)(context);
    if (octets == null || !mounted) return;
    final type = typePhotoReserve(octets);
    if (type.isEmpty) {
      setState(() => _erreurTexte = 'Photo en JPEG, PNG ou WebP.');
      return;
    }
    setState(() {
      _photo = octets;
      _typePhoto = type;
      _erreurTexte = '';
    });
  }

  Future<void> _envoyerNote() async {
    final texte = _note.text.trim();
    if (_envoi || (texte.isEmpty && _photo == null)) return;
    setState(() {
      _envoi = true;
      _erreurTexte = '';
    });
    try {
      final photo = _photo;
      await ref.read(marketplaceRepositoryProvider).envoyerNoteOuvrage(
            taskId: _id,
            projectId: widget.projectId,
            type: photo == null ? 'Note' : 'Photo',
            texte: texte,
            nomFichier: photo == null
                ? ''
                : 'photo.${_typePhoto == 'image/png' ? 'png' : _typePhoto == 'image/webp' ? 'webp' : 'jpg'}',
            url: photo == null
                ? ''
                : 'data:$_typePhoto;base64,${base64Encode(photo)}',
          );
      if (!mounted) return;
      _note.clear();
      setState(() => _photo = null);
      ref.invalidate(clientFilOuvrageProvider(_id));
    } catch (err) {
      if (mounted) {
        setState(() =>
            _erreurTexte = _erreur(err, "La note n'est pas partie."));
      }
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  Future<void> _ouvrirLien(String url) async {
    final uri = Uri.tryParse(url);
    if (uri == null || (uri.scheme != 'https' && uri.scheme != 'http')) return;
    try {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {
      // Pas de navigateur : rien de plus.
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = widget.tache;
    final aValider = t['aValider'] == true;
    final detail =
        [_s(t['lot']), _s(t['detail'])].where((x) => x.isNotEmpty).join(' · ');
    final etiquette = aValider ? 'À valider' : _s(t['etiquette']);
    final entete = Semantics(
      button: true,
      expanded: _ouvert,
      child: InkWell(
        onTap: () => setState(() => _ouvert = !_ouvert),
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(_s(t['libelle']),
                        style: ClCharte.texte(14, graisse: FontWeight.w700)),
                    if (detail.isNotEmpty)
                      Text(detail,
                          style: ClCharte.texte(12, couleur: ClCharte.gris)),
                  ],
                ),
              ),
              if (etiquette.isNotEmpty) ...[
                const SizedBox(width: 8),
                ClEtiquette(etiquette, pleine: aValider || t['etape'] == 3),
              ],
            ],
          ),
        ),
      ),
    );
    final fil = _ouvert
        ? ref.watch(clientFilOuvrageProvider(_id)).valueOrNull ?? const []
        : const <Map<String, dynamic>>[];
    return Container(
      decoration: BoxDecoration(
        color: ClCharte.blanc,
        border: Border.all(color: aValider ? ClCharte.marine : ClCharte.ligne),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Material(color: ClCharte.blanc, child: entete),
          if (_ouvert)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (aValider) ...[
                    const ClInfo("L'équipe a terminé cet ouvrage. Confirmez-vous "
                        'que le travail est correct ?'),
                    const SizedBox(height: 8),
                    ClBouton("Valider l'ouvrage",
                        charge: _validation, onPressed: _valider),
                    const SizedBox(height: 10),
                  ],
                  for (final d in fil) ...[
                    _NoteOuvrage(
                      document: d,
                      entreprise: widget.entreprise,
                      onOuvrir: _ouvrirLien,
                    ),
                    const SizedBox(height: 6),
                  ],
                  ClChamp(
                    label: 'Ajouter une note ou une photo',
                    controller: _note,
                    maxLines: 2,
                    hint: 'Votre message',
                    onChanged: (_) => setState(() {}),
                  ),
                  const SizedBox(height: 8),
                  ClBouton(
                      _photo == null
                          ? 'Joindre une photo'
                          : 'Photo jointe · changer',
                      secondaire: true,
                      onPressed: _envoi ? null : _choisirPhoto),
                  const SizedBox(height: 8),
                  ClBouton('Envoyer',
                      charge: _envoi,
                      onPressed: _note.text.trim().isEmpty && _photo == null
                          ? null
                          : _envoyerNote),
                  if (_erreurTexte.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Text(_erreurTexte,
                        style: ClCharte.texte(13, graisse: FontWeight.w600)),
                  ],
                  const SizedBox(height: 8),
                  if (_signaler)
                    ClSignalement(
                      quoteId: widget.quoteId,
                      entreprise: widget.entreprise,
                      tache: t,
                      onFermer: () => setState(() => _signaler = false),
                    )
                  else
                    Align(
                      alignment: Alignment.centerLeft,
                      child: ClLien('Signaler un problème sur cet ouvrage',
                          onTap: () => setState(() => _signaler = true)),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// Une note du fil d'un ouvrage : de l'entreprise (blanche) ou de vous.
class _NoteOuvrage extends StatelessWidget {
  const _NoteOuvrage({
    required this.document,
    required this.entreprise,
    required this.onOuvrir,
  });

  final Map<String, dynamic> document;
  final String entreprise;
  final ValueChanged<String> onOuvrir;

  @override
  Widget build(BuildContext context) {
    final d = document;
    final deLEntreprise = d['source'] == 'company';
    final auteur = deLEntreprise
        ? (_s(d['senderName']).isNotEmpty ? _s(d['senderName']) : entreprise)
        : 'Vous';
    final titre = _s(d['title']);
    final notes = _s(d['notes']);
    final url = _s(d['url']);
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: deLEntreprise ? ClCharte.riz : ClCharte.sable,
        border: Border.all(color: ClCharte.ligne),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
              [auteur, if (!deLEntreprise && _s(d['type']).isNotEmpty) _s(d['type'])]
                  .join(' · '),
              style: ClCharte.texte(11, couleur: ClCharte.gris)),
          if (titre.isNotEmpty && titre != notes)
            Text(titre, style: ClCharte.texte(13, graisse: FontWeight.w700)),
          if (notes.isNotEmpty) Text(notes, style: ClCharte.texte(13)),
          if (url.startsWith('http'))
            ClLien('Ouvrir le fichier', taille: 12, onTap: () => onOuvrir(url))
          else if (url.startsWith('data:'))
            Text('fichier joint',
                style: ClCharte.texte(12, couleur: ClCharte.gris)),
        ],
      ),
    );
  }
}

// ─── Sous-traitant (n° 20, PRO-14.1) ─────────────────────────────────────

/// « Un sous-traitant pour votre chantier » : accepter ou refuser, comme
/// la loi le demande pour les travaux sous-traités.
class ClSousTraitance extends ConsumerStatefulWidget {
  const ClSousTraitance({super.key, required this.quoteId});

  final String quoteId;

  @override
  ConsumerState<ClSousTraitance> createState() => _ClSousTraitanceState();
}

class _ClSousTraitanceState extends ConsumerState<ClSousTraitance> {
  final _repondus = <String>{};
  String _message = '';
  String _erreurTexte = '';
  bool _envoi = false;

  Future<void> _repondre(String id, bool accord) async {
    if (_envoi) return;
    setState(() {
      _envoi = true;
      _erreurTexte = '';
    });
    try {
      await ref
          .read(marketplaceRepositoryProvider)
          .repondreSousTraitance(widget.quoteId, id, accord);
      if (!mounted) return;
      setState(() {
        _repondus.add(id);
        _message = accord
            ? 'Merci : le sous-traitant est accepté.'
            : "C'est noté : l'entreprise est prévenue.";
      });
    } catch (err) {
      if (mounted) {
        setState(() => _erreurTexte =
            _erreur(err, "La réponse n'a pas pu être enregistrée."));
      }
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final liste = (ref
                .watch(clientSousTraitanceProvider(widget.quoteId))
                .valueOrNull ??
            const <Map<String, dynamic>>[])
        .where((c) => !_repondus.contains(_s(c['id'])))
        .toList();
    if (liste.isEmpty && _message.isEmpty) return const SizedBox.shrink();
    return _Cadre(espaceAvant: true, children: [
      Text('Un sous-traitant pour votre chantier', style: ClCharte.titre(18)),
      for (final c in liste) ...[
        Text(_s(c['message']), style: ClCharte.texte(14, hauteur: 1.45)),
        ClRangee(
            titre: 'Paiement du sous-traitant', detail: _s(c['paiement'])),
        const ClNote(
            'Votre accord est demandé par la loi pour les travaux sous-traités.'),
        ClBouton('Accepter le sous-traitant',
            charge: _envoi, onPressed: () => _repondre(_s(c['id']), true)),
        ClBouton('Refuser',
            secondaire: true,
            onPressed: _envoi ? null : () => _repondre(_s(c['id']), false)),
      ],
      if (_message.isNotEmpty) ClInfo(_message),
      if (_erreurTexte.isNotEmpty)
        Text(_erreurTexte, style: ClCharte.texte(13, graisse: FontWeight.w600)),
    ]);
  }
}

// ─── Montrer votre chantier (n° 21, PRO-02.6) ────────────────────────────

/// L'entreprise demande l'accord pour publier la réalisation sur sa page
/// Koji : photos avant / après et la ville, jamais l'adresse ni le nom.
class ClAccordRealisation extends ConsumerStatefulWidget {
  const ClAccordRealisation({
    super.key,
    required this.quoteId,
    required this.entreprise,
  });

  final String quoteId;
  final String entreprise;

  @override
  ConsumerState<ClAccordRealisation> createState() =>
      _ClAccordRealisationState();
}

class _ClAccordRealisationState extends ConsumerState<ClAccordRealisation> {
  String _fait = '';
  String _erreurTexte = '';
  bool _envoi = false;

  Future<void> _repondre(bool accord) async {
    if (_envoi) return;
    setState(() {
      _envoi = true;
      _erreurTexte = '';
    });
    try {
      await ref
          .read(marketplaceRepositoryProvider)
          .repondreAccordRealisation(widget.quoteId, accord);
      if (!mounted) return;
      setState(() => _fait = accord
          ? "Merci : la réalisation est publiée sur la page de l'entreprise."
          : "C'est noté : rien n'est publié.");
    } catch (err) {
      if (mounted) {
        setState(() => _erreurTexte =
            _erreur(err, "La réponse n'a pas pu être enregistrée."));
      }
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = _fait.isNotEmpty
        ? null
        : ref.watch(clientAccordRealisationProvider(widget.quoteId)).valueOrNull;
    if (d == null && _fait.isEmpty) return const SizedBox.shrink();
    final nom = widget.entreprise.isEmpty ? "L'entreprise" : widget.entreprise;
    final photos = <String>[
      ...((d?['avant'] as List?) ?? const []).whereType<String>().take(2),
      ...((d?['apres'] as List?) ?? const []).whereType<String>().take(2),
    ];
    return _Cadre(espaceAvant: true, children: [
      Text('Montrer votre chantier', style: ClCharte.titre(18)),
      if (d != null) ...[
        Text(
            '$nom souhaite publier « ${_s(d['titre'])} » sur sa page Koji : '
            'photos avant / après et la ville '
            '(${_s(d['lieu']).isEmpty ? 'sans adresse' : _s(d['lieu'])}), '
            'jamais votre adresse ni votre nom.',
            style: ClCharte.texte(13, hauteur: 1.45)),
        if (photos.isNotEmpty)
          SizedBox(
            height: 80,
            child: ListView(
              scrollDirection: Axis.horizontal,
              children: [
                for (final u in photos)
                  Padding(
                    padding: const EdgeInsets.only(right: 6),
                    child: Image.network(u,
                        width: 80,
                        height: 80,
                        fit: BoxFit.cover,
                        errorBuilder: (_, __, ___) =>
                            const SizedBox(width: 80, height: 80)),
                  ),
              ],
            ),
          ),
        ClBouton("J'accepte", charge: _envoi, onPressed: () => _repondre(true)),
        ClBouton('Je refuse',
            secondaire: true,
            onPressed: _envoi ? null : () => _repondre(false)),
      ] else
        ClInfo(_fait),
      if (_erreurTexte.isNotEmpty)
        Text(_erreurTexte, style: ClCharte.texte(13, graisse: FontWeight.w600)),
    ]);
  }
}

// ─── Vos signalements (n° 25) ────────────────────────────────────────────

/// Ce que le client a signalé sur le chantier, avec son numéro (R2…) et
/// où en est la réserve, comme le site (components/ClientSignalements.jsx).
class ClSignalements extends ConsumerWidget {
  const ClSignalements({super.key, required this.quoteId});

  final String quoteId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final liste =
        ref.watch(clientSignalementsProvider(quoteId)).valueOrNull ?? const [];
    if (liste.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: ClCharte.ecart, bottom: 8),
          child: Text('Vos signalements', style: ClCharte.titre(18)),
        ),
        for (final s in liste)
          ClRangee(
            titre: [_s(s['numero']), _s(s['titre'])]
                .where((x) => x.isNotEmpty)
                .join(' · '),
            detail: [_s(s['detail']), _s(s['libelle'])]
                .where((x) => x.isNotEmpty)
                .join(' · '),
          ),
      ],
    );
  }
}

// ─── Messages de l'entreprise (n° 22) ────────────────────────────────────

/// SMS et e-mails envoyés par l'entreprise sur le chantier.
class ClMessagesEntreprise extends ConsumerWidget {
  const ClMessagesEntreprise({super.key, required this.projectId});

  final String projectId;

  static String _quand(String iso) {
    final d = DateTime.tryParse(iso)?.toLocal();
    if (d == null) return '';
    const mois = [
      'janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin',
      'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.',
    ];
    final h = d.hour.toString().padLeft(2, '0');
    final m = d.minute.toString().padLeft(2, '0');
    return '${d.day} ${mois[d.month - 1]} ${d.year} à $h:$m';
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final messages =
        ref.watch(clientMessagesProjetProvider(projectId)).valueOrNull ??
            const [];
    if (messages.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: ClCharte.ecart, bottom: 8),
          child: Text("Messages de l'entreprise", style: ClCharte.titre(18)),
        ),
        for (final m in messages)
          Container(
            margin: const EdgeInsets.only(bottom: 6),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: ClCharte.blanc,
              border: Border.all(color: ClCharte.ligne),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                    [
                      m['channel'] == 'email' ? 'E-mail' : 'SMS',
                      _quand(_s(m['createdAt'])),
                    ].where((x) => x.isNotEmpty).join(' · '),
                    style: ClCharte.texte(11, couleur: ClCharte.gris)),
                Text(_s(m['subject']).isNotEmpty ? _s(m['subject']) : _s(m['text']),
                    style: ClCharte.texte(13)),
              ],
            ),
          ),
      ],
    );
  }
}
