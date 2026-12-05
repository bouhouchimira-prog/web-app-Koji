import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import 'package:koji/app/koji_web_api_config.dart';
import 'package:koji/apps/entreprise/devis/devis_guide.dart' show euros;
import 'package:koji/apps/entreprise/devis/devis_suivi.dart' show heureDeParis;
import 'package:koji/apps/entreprise/pro_home/pro_da.dart';
import 'package:koji/apps/entreprise/pro_home/pro_home_data.dart' show proKojiWebProvider, proRadarProvider, ProKojiWebException;
import 'package:koji/apps/entreprise/visite/pro_visite_screen.dart' show ouvrirVisite, visiteStoreProvider;
import 'package:koji/features/factures/factures_widgets.dart' show errorText;
import 'package:koji/features/messages_pro/messages_pro.dart' show FilScreen, messagesRepositoryProvider;

// Radar côté téléphone (maquette PRO-04) : fiche du chantier, « Me
// positionner » en plein écran, « Mes positions ». Les jetons sont réservés
// au positionnement, débités seulement si le client confirme un rendez-vous.
// L'app ne vend rien : la recharge de jetons se fait sur getkoji.io.

String _s(dynamic v) => v == null ? '' : '$v';
String _pluriel(int n, String un, String plusieurs) => '$n ${n > 1 ? plusieurs : un}';
String _jour(String iso) {
  final d = DateTime.tryParse(iso);
  return d == null ? '' : DateFormat('EEE d MMM', 'fr_FR').format(heureDeParis(d));
}

String _heure(String iso) {
  final d = DateTime.tryParse(iso);
  if (d == null) return '';
  final p = heureDeParis(d);
  return '${p.hour} h${p.minute == 0 ? '' : ' ${p.minute.toString().padLeft(2, '0')}'}';
}

String _ville(String adresse) {
  final m = RegExp(r'\b\d{5}\s+(.+)$').firstMatch(adresse.trim());
  return m != null ? m.group(1)!.trim() : adresse.trim();
}

String titreRadar(String description) {
  var t = description.replaceAll(RegExp(r'\s+'), ' ').trim();
  if (t.isEmpty) return 'Chantier';
  for (final sep in [',', '.', ';', ' : ', ' - ', ' pour ', ' avec ', ' et ']) {
    final i = t.indexOf(sep);
    if (i >= 15) t = t.substring(0, i);
  }
  if (t.length > 48) t = '${t.substring(0, 48).substring(0, t.substring(0, 48).lastIndexOf(' '))}…';
  return t[0].toUpperCase() + t.substring(1);
}

PreferredSizeWidget _barre(BuildContext context, ProDa da, String titre, String sousTitre) => PreferredSize(
      preferredSize: const Size.fromHeight(56),
      child: Material(
        color: da.card,
        child: SafeArea(
          bottom: false,
          child: Container(
            height: 56,
            decoration: BoxDecoration(border: Border(bottom: BorderSide(color: da.line))),
            child: Row(children: [
              IconButton(onPressed: () => Navigator.of(context).maybePop(), tooltip: 'Retour', icon: Icon(Icons.chevron_left, color: da.ink, size: 26)),
              Expanded(
                child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(titre, maxLines: 1, overflow: TextOverflow.ellipsis, style: da.text(15, weight: FontWeight.w700)),
                  if (sousTitre.isNotEmpty) Text(sousTitre, maxLines: 1, overflow: TextOverflow.ellipsis, style: da.text(12, color: da.grey)),
                ]),
              ),
              const SizedBox(width: 12),
            ]),
          ),
        ),
      ),
    );

Widget _tag(ProDa da, String t, {bool plein = false}) => Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(color: plein ? da.fill : da.card, border: Border.all(color: plein ? da.fill : da.ink)),
      child: Text(t, style: da.text(11.5, weight: FontWeight.w700, color: plein ? da.onFill : da.ink)),
    );

Widget _jetonsCarte(ProDa da, String titre, String detail) => Container(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
      decoration: BoxDecoration(color: da.soft, border: Border.all(color: da.line)),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(Icons.add_circle_outline, size: 20, color: da.ink),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(titre, style: da.text(14, weight: FontWeight.w700)),
            Text(detail, style: da.text(12, color: da.grey, height: 1.35)),
          ]),
        ),
      ]),
    );

Widget _points(ProDa da, int prises, int max) => Row(mainAxisSize: MainAxisSize.min, children: [
      for (var i = 0; i < max; i++) ...[
        Container(width: 16, height: 7, color: i < prises ? da.ink : da.pill),
        const SizedBox(width: 3),
      ],
    ]);

/// Photo du chantier telle que le site la donne : adresse (complète ou du
/// site) ou image jointe en data URL.
Widget _photo(String src) {
  Widget erreur(BuildContext context, Object e, StackTrace? s) => const ColoredBox(color: Color(0xFFE9E6DF));
  if (src.startsWith('data:')) {
    try {
      return Image.memory(UriData.parse(src).contentAsBytes(), fit: BoxFit.cover, errorBuilder: erreur);
    } catch (_) {
      return const ColoredBox(color: Color(0xFFE9E6DF));
    }
  }
  return Image.network(src.startsWith('/') ? '${KojiWebApiConfig.baseUrl}$src' : src, fit: BoxFit.cover, errorBuilder: erreur);
}

/// « Demander l'accès aux photos » : un envoi, puis le bouton reste grisé.
class _DemandePhotos extends StatefulWidget {
  const _DemandePhotos({required this.nombre, required this.onDemander});
  final int nombre;
  final Future<String?> Function() onDemander;

  @override
  State<_DemandePhotos> createState() => _DemandePhotosState();
}

class _DemandePhotosState extends State<_DemandePhotos> {
  bool _envoi = false;
  bool _envoye = false;
  String _erreur = '';

  Future<void> _demander() async {
    setState(() {
      _envoi = true;
      _erreur = '';
    });
    final erreur = await widget.onDemander();
    if (!mounted) return;
    setState(() {
      _envoi = false;
      _envoye = erreur == null;
      _erreur = erreur ?? '';
    });
  }

  @override
  Widget build(BuildContext context) {
    final da = ProDa.of(context);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('${_pluriel(widget.nombre, 'photo jointe', 'photos jointes')} par le client, visibles quand il vous en donne l\'accès.', style: da.text(12.5, color: da.grey, height: 1.35)),
      const SizedBox(height: 6),
      OutlinedButton(
        onPressed: _envoi || _envoye ? null : _demander,
        style: OutlinedButton.styleFrom(foregroundColor: da.ink, side: const BorderSide(color: Color(0xFF8A8F98))),
        child: Text(_envoye ? 'Demande envoyée au client' : _envoi ? 'Envoi…' : "Demander l'accès aux photos", style: da.text(13.5, weight: FontWeight.w600)),
      ),
      if (_erreur.isNotEmpty) Text(_erreur, style: da.text(12.5, color: const Color(0xFFC4452D))),
    ]);
  }
}

/// « Le projet en détail » : résumé, pièces, ajouts et infos pratiques tels
/// que le site les renvoie (`details`, null pour une demande ancienne).
List<Widget> _detailsProjet(ProDa da, dynamic details) {
  if (details is! Map) return const [];
  final resume = _s(details['resume']).trim();
  final pieces = [for (final p in (details['pieces'] as List? ?? const [])) if (p is Map) p];
  final ajouts = [for (final c in (details['complements'] as List? ?? const [])) if (c is Map) c];
  final champs = [for (final c in (details['champs'] as List? ?? const [])) if (c is Map && _s(c['valeur']).trim().isNotEmpty) c];
  if (resume.isEmpty && pieces.isEmpty && ajouts.isEmpty && champs.isEmpty) return const [];
  Widget ligne(String t) => Padding(padding: const EdgeInsets.symmetric(vertical: 2), child: Text(t, style: da.text(13.5, height: 1.4)));
  return [
    const SizedBox(height: 14),
    Text('Le projet en détail', style: da.text(11, weight: FontWeight.w700, color: da.grey, letterSpacing: 0.6)),
    const SizedBox(height: 4),
    if (resume.isNotEmpty) Text(resume, style: da.text(13.5, height: 1.45)),
    for (final p in pieces)
      ligne([
        '· ${_s(p['label'])}${_s(p['summary']).isNotEmpty ? ' : ${_s(p['summary'])}' : ''}',
        if ((p['metiers'] as List?)?.isNotEmpty == true) '(${(p['metiers'] as List).join(', ')})',
      ].join(' ')),
    for (final c in ajouts) ligne('· ${_s(c['item'])}${_s(c['precision']).isNotEmpty ? ' (${_s(c['precision'])})' : ''}'),
    if (champs.isNotEmpty) const SizedBox(height: 6),
    for (final c in champs)
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(width: 130, child: Text(_s(c['libelle']), style: da.text(12.5, color: da.grey))),
          Expanded(child: Text(_s(c['valeur']), style: da.text(13.5, weight: FontWeight.w600))),
        ]),
      ),
  ];
}

// ── Fiche du chantier ─────────────────────────────────────────────────────

class ProRadarFicheView extends StatelessWidget {
  const ProRadarFicheView({
    super.key,
    required this.offre,
    required this.onPositionner,
    required this.onMesPositions,
    this.onRetirer,
    this.onPasInteresse,
    this.onPreparerVisite,
    this.onDemanderPhotos,
    this.onOuvrirFil,
  });

  final Map<String, dynamic> offre;
  final VoidCallback onPositionner;
  final VoidCallback onMesPositions;
  final VoidCallback? onRetirer;
  final VoidCallback? onPasInteresse;
  final VoidCallback? onPreparerVisite;

  /// « Demander l'accès aux photos » ; renvoie une erreur à afficher, ou null.
  final Future<String?> Function()? onDemanderPhotos;

  /// « Ouvrir le fil » avec le client (une position existe).
  final VoidCallback? onOuvrirFil;

  @override
  Widget build(BuildContext context) {
    final da = ProDa.of(context);
    final titre = titreRadar(_s(offre['description']));
    final ville = _ville(_s(offre['address']));
    final distance = offre['distanceKm'] is num ? '${'${offre['distanceKm']}'.replaceAll('.', ',')} km' : '';
    final publie = DateTime.tryParse(_s(offre['publieLe'] ?? offre['createdAt']));
    final postes = [for (final l in (offre['ouvrages'] as List? ?? const [])) if (l is Map) ...(l['postes'] as List? ?? const []).map((x) => '$x')];
    final places = offre['places'] is Map ? offre['places'] as Map : const {};
    final prises = (places['prises'] as num?)?.toInt() ?? 0;
    final max = (places['max'] as num?)?.toInt() ?? 3;
    final jetons = (offre['jetons'] as num?)?.toInt() ?? 0;
    // Catégorie du chantier : Bronze, Argent, Or,
    // Diamant ; au-delà de 60 000 € la tranche, le nom n'étant pas choisi.
    final cat = offre['categorie'] is Map ? offre['categorie'] as Map : const {};
    final categorie = _s(cat['nom']).isNotEmpty ? _s(cat['nom']) : _s(cat['tranche']);
    final solde = ((offre['solde'] as Map?)?['solde'] as num?)?.toInt() ?? 0;
    final prix = (offre['prixRecommande'] as Map?)?['ttc'] as num?;
    final pos = offre['maPosition'] is Map ? offre['maPosition'] as Map : null;
    final etat = _s(pos?['etat']);
    final insuffisant = pos == null && solde < jetons;
    final complet = places['complet'] == true;
    final expire = offre['expiree'] == true || offre['retiree'] == true;
    final budget = _s(offre['budget']).trim();
    final rdvConfirme = offre['rdvConfirmed'] == true;
    final adresseApresVisite = offre['adresseApresVisite'] == true;
    // Photos du client : visibles quand il en a donné l'accès.
    final photos = offre['photosUnlocked'] == true
        ? [
            for (final p in (offre['photos'] as List? ?? const []))
              if (p is String && p.isNotEmpty) p else if (p is Map && _s(p['url']).isNotEmpty) _s(p['url']),
          ]
        : const <String>[];
    final nbPhotos = (offre['photosCount'] as num?)?.toInt() ?? 0;
    final jetonsTexte = _s((pos?['jetons'] as Map?)?['texte']);
    final filBouton = pos != null && onOuvrirFil != null
        ? OutlinedButton(onPressed: onOuvrirFil, style: OutlinedButton.styleFrom(foregroundColor: da.ink, side: const BorderSide(color: Color(0xFF8A8F98))), child: Text('Ouvrir le fil', style: da.text(13.5, weight: FontWeight.w600)))
        : null;
    final chips = [
      if (_s(offre['metierCorrespond']).isNotEmpty) 'Vos métiers' else if (_s(offre['metier']).isNotEmpty) _s(offre['metier']),
      if (offre['dansZone'] == true) 'Dans votre zone',
      if (offre['delaiEstimeJours'] is num) '${offre['delaiEstimeJours']} jours estimés',
    ];

    Widget bas;
    if (etat == 'retiree' || etat == 'non-retenu' || etat == 'retenu') {
      // Le client a retiré sa demande, en a choisi une autre, ou vous a
      // choisi : l'état et les jetons tels que le site les écrit.
      final titreEtat = switch (etat) {
        'retiree' => 'Le client a retiré sa demande',
        'non-retenu' => 'Le client a choisi une autre entreprise',
        _ => 'Le client vous a choisi',
      };
      bas = Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(child: Text(titreEtat, style: da.text(14, weight: FontWeight.w700))),
          if (_s(pos!['libelle']).isNotEmpty) _tag(da, _s(pos['libelle']), plein: etat == 'retenu'),
        ]),
        Text([_s(pos['etape']), jetonsTexte].where((x) => x.isNotEmpty).join(' · '), style: da.text(12.5, color: da.grey, height: 1.35)),
        if (filBouton != null) ...[const SizedBox(height: 8), filBouton],
      ]);
    } else if (etat == 'rdv') {
      bas = Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('Visite confirmée · ${_jour(_s(pos!['rdvDate']))} ${_heure(_s(pos['rdvDate']))}', style: da.text(14, weight: FontWeight.w700)),
        Text('${_s((pos['jetons'] as Map?)?['texte'])} · coordonnées disponibles', style: da.text(12.5, color: da.grey)),
        const SizedBox(height: 10),
        ProPrimaryButton(label: 'Préparer la visite', expand: true, onPressed: onPreparerVisite),
        if (filBouton != null) ...[const SizedBox(height: 8), filBouton],
      ]);
    } else if (etat == 'attente') {
      bas = Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [Expanded(child: Text('Proposition envoyée', style: da.text(14, weight: FontWeight.w700))), _tag(da, 'Envoyé')]),
        Text(_s((pos!['jetons'] as Map?)?['texte']), style: da.text(12.5, color: da.grey)),
        const SizedBox(height: 8),
        Row(children: [
          if (onRetirer != null) TextButton(onPressed: onRetirer, style: TextButton.styleFrom(foregroundColor: da.ink), child: Text('Retirer', style: da.text(13.5, weight: FontWeight.w600))),
          const Spacer(),
          if (onOuvrirFil != null) TextButton(onPressed: onOuvrirFil, style: TextButton.styleFrom(foregroundColor: da.ink), child: Text('Ouvrir le fil', style: da.text(13.5, weight: FontWeight.w600))),
          OutlinedButton(onPressed: onMesPositions, style: OutlinedButton.styleFrom(foregroundColor: da.ink, side: const BorderSide(color: Color(0xFF8A8F98))), child: Text('Mes positions', style: da.text(13.5, weight: FontWeight.w600))),
        ]),
      ]);
    } else if (pos != null && pos['termine'] == true || expire) {
      final fin = Text(pos != null ? '${pos['etape']} · ${_s((pos['jetons'] as Map?)?['texte'])}' : 'Ce chantier a quitté le Radar.', style: da.text(13, color: da.grey));
      bas = filBouton == null ? fin : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [fin, const SizedBox(height: 8), filBouton]);
    } else if (offre['enchere'] is Map) {
      // Enchère (plus de 60 000 €) : la place au rendez-vous se gagne par la
      // mise ; les 3 meilleures l'emportent, les autres récupèrent tout.
      final e = offre['enchere'] as Map;
      final ouverte = e['ouverte'] == true;
      final mises = [for (final m in (e['mises'] as List? ?? const [])) if (m is Map) '${m['rang']}. ${m['jetons']}${m['moi'] == true ? ' (vous)' : ''}'];
      final maMise = (e['maMise'] as num?)?.toInt() ?? 0;
      bas = Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        _jetonsCarte(
          da,
          'Enchère · ${ouverte ? 'fin dans ${e['heuresRestantes']} h' : 'résultat en cours'} · dès ${e['miseMinimale']} jetons',
          'Les ${e['gagnants']} meilleures mises gagnent la place au rendez-vous ; les autres récupèrent tout. Mises : ${mises.isEmpty ? 'aucune' : mises.take(6).join(' · ')}.',
        ),
        if (maMise > 0) ...[
          const SizedBox(height: 6),
          Text('Votre mise : ${_pluriel(maMise, 'jeton', 'jetons')} · rang ${e['monRang']} · solde $solde', style: da.text(12.5, color: da.grey)),
        ],
        const SizedBox(height: 10),
        Row(children: [
          if (maMise > 0 && onRetirer != null)
            TextButton(onPressed: onRetirer, style: TextButton.styleFrom(foregroundColor: da.ink), child: Text('Retirer ma mise', style: da.text(13, weight: FontWeight.w600)))
          else if (onPasInteresse != null)
            TextButton(onPressed: onPasInteresse, style: TextButton.styleFrom(foregroundColor: da.ink), child: Text('Pas intéressé', style: da.text(13, weight: FontWeight.w600))),
          const SizedBox(width: 8),
          Expanded(child: ProPrimaryButton(label: maMise > 0 ? 'Monter ma mise' : 'Miser', expand: true, onPressed: ouverte ? onPositionner : null)),
        ]),
      ]);
    } else if (complet) {
      bas = Text('Trois entreprises sont positionnées. Si l\'une se retire, la place se rouvre.', style: da.text(13, color: da.grey));
    } else {
      bas = Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (insuffisant)
          _jetonsCarte(da, '${categorie.isNotEmpty ? '$categorie · ' : ''}Il faut ${_pluriel(jetons, 'jeton', 'jetons')}, il vous en reste $solde', 'Les jetons se rechargent depuis votre compte Koji Pro sur getkoji.io.')
        else
          _jetonsCarte(da, '${categorie.isNotEmpty ? 'Chantier $categorie · ' : ''}${_pluriel(jetons, 'jeton', 'jetons')}', 'débités seulement si le client confirme un rendez-vous'),
        const SizedBox(height: 10),
        Row(children: [
          if (onPasInteresse != null)
            TextButton(onPressed: onPasInteresse, style: TextButton.styleFrom(foregroundColor: da.ink), child: Text('Pas intéressé', style: da.text(13, weight: FontWeight.w600))),
          const SizedBox(width: 8),
          Expanded(child: ProPrimaryButton(label: 'Me positionner', expand: true, onPressed: insuffisant ? null : onPositionner)),
        ]),
      ]);
    }

    return Scaffold(
      backgroundColor: da.page,
      appBar: _barre(context, da, titre, [ville, distance, if (publie != null) DateFormat('d MMM', 'fr_FR').format(publie)].where((x) => x.isNotEmpty).join(' · ')),
      body: Column(children: [
        Expanded(
          child: ListView(padding: const EdgeInsets.fromLTRB(16, 14, 16, 16), children: [
            if (chips.isNotEmpty)
              Wrap(spacing: 6, runSpacing: 6, children: [
                for (final (i, c) in chips.indexed)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
                    decoration: BoxDecoration(color: da.card, border: Border.all(color: i < 2 && c != _s(offre['metier']) ? da.ink : da.line)),
                    child: Text(c, style: da.text(12, weight: i < 2 ? FontWeight.w600 : FontWeight.w400)),
                  ),
              ]),
            const SizedBox(height: 12),
            Text('Projet du client', style: da.text(11, weight: FontWeight.w700, color: da.grey, letterSpacing: 0.6)),
            const SizedBox(height: 4),
            Text(postes.isNotEmpty ? postes.join(' · ') : _s(offre['description']), style: da.text(14, height: 1.5)),
            if (postes.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text('« ${_s(offre['description'])} »', style: da.text(13, color: da.grey, height: 1.45)),
            ],
            // Budget facultatif donné par le client (maquette PRO-13.5).
            if (budget.isNotEmpty) ...[
              const SizedBox(height: 10),
              Text('Budget du client : $budget', style: da.text(13.5, weight: FontWeight.w600)),
            ],
            // Ce que l'assistant Koji a recueilli et que le client a relu
            // (lot D, audit A1) : jamais son identité ni son adresse.
            ..._detailsProjet(da, offre['details']),
            // Photos du client (PRO-04) : visibles une fois l'accès donné,
            // sinon « Demander l'accès aux photos ».
            if (photos.isNotEmpty) ...[
              const SizedBox(height: 12),
              Text('Photos du client', style: da.text(11, weight: FontWeight.w700, color: da.grey, letterSpacing: 0.6)),
              const SizedBox(height: 6),
              GridView.count(
                crossAxisCount: 3,
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                mainAxisSpacing: 6,
                crossAxisSpacing: 6,
                children: [for (final p in photos) ClipRect(child: _photo(p))],
              ),
            ] else if (nbPhotos > 0 && onDemanderPhotos != null) ...[
              const SizedBox(height: 12),
              _DemandePhotos(nombre: nbPhotos, onDemander: onDemanderPhotos!),
            ],
            const SizedBox(height: 14),
            Container(
              decoration: BoxDecoration(color: da.card, border: Border.all(color: da.line)),
              child: IntrinsicHeight(
                child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text('Votre prix', style: da.text(11.5, color: da.grey)),
                        Text(prix == null ? 'À chiffrer' : euros(prix.round()).replaceAll(',00', ''), style: da.text(20, weight: FontWeight.w700)),
                        Text("d'après votre bibliothèque", style: da.text(11, color: da.grey)),
                      ]),
                    ),
                  ),
                  VerticalDivider(width: 1, color: da.line),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text('Positions', style: da.text(11.5, color: da.grey)),
                        Text('$prises / $max', style: da.text(20, weight: FontWeight.w700)),
                        _points(da, prises, max),
                      ]),
                    ),
                  ),
                ]),
              ),
            ),
            if ((offre['aVerifier'] as List?)?.isNotEmpty == true) ...[
              const SizedBox(height: 14),
              Text('À vérifier pendant la visite · préparé par Koji', style: da.text(11, weight: FontWeight.w700, color: da.grey, letterSpacing: 0.4)),
              const SizedBox(height: 4),
              for (final p in (offre['aVerifier'] as List)) Padding(padding: const EdgeInsets.symmetric(vertical: 3), child: Text('· $p', style: da.text(13.5))),
            ],
            const SizedBox(height: 12),
            // Demande publiée avec la ville seule (PRO-13.5) : le client donne
            // son adresse exacte quand il confirme la visite.
            if (adresseApresVisite) ...[
              Text('Adresse exacte communiquée à la confirmation de la visite', style: da.text(12.5, weight: FontWeight.w600)),
              const SizedBox(height: 4),
            ],
            Text(
              rdvConfirme
                  ? [_s(offre['clientName']), _s(offre['address']), _s(offre['clientPhone'])].where((x) => x.isNotEmpty).join(' · ')
                  : adresseApresVisite
                      ? "Nom et téléphone du client visibles après la confirmation d'un rendez-vous."
                      : "Adresse exacte, nom et téléphone du client visibles après la confirmation d'un rendez-vous.",
              style: da.text(12, color: da.grey),
            ),
          ]),
        ),
        Container(
          decoration: BoxDecoration(color: da.card, border: Border(top: BorderSide(color: da.line))),
          child: SafeArea(top: false, child: Padding(padding: const EdgeInsets.fromLTRB(16, 12, 16, 12), child: bas)),
        ),
      ]),
    );
  }
}

// ── Me positionner (plein écran) ──────────────────────────────────────────

class ProMePositionnerScreen extends StatefulWidget {
  const ProMePositionnerScreen({super.key, required this.offre, required this.onEnvoyer, this.onMiser});
  final Map<String, dynamic> offre;

  /// Renvoie une erreur à afficher, ou null.
  final Future<String?> Function(String message, List<String> creneaux, bool joindreDevis) onEnvoyer;

  /// Enchère (chantier de plus de 60 000 €) : mise en jetons, plus le
  /// message et les créneaux envoyés au client si la mise gagne.
  final Future<String?> Function(int mise, String message, List<String> creneaux, bool joindreDevis)? onMiser;

  @override
  State<ProMePositionnerScreen> createState() => _ProMePositionnerScreenState();
}

class _ProMePositionnerScreenState extends State<ProMePositionnerScreen> {
  late final _message = TextEditingController(text: _s(widget.offre['messagePropose']));
  late final List<String> _tous = [for (final c in (widget.offre['creneaux'] as List? ?? const [])) '$c'];
  late final Set<String> _choisis = _tous.take(2).toSet();
  bool _devis = true;
  bool _envoi = false;
  String _erreur = '';

  // Enchère : mise proposée = au-dessus de la 3e meilleure, ou de la sienne.
  late final Map? _enchere = widget.offre['enchere'] is Map && widget.onMiser != null ? widget.offre['enchere'] as Map : null;
  late final int _maMise = (_enchere?['maMise'] as num?)?.toInt() ?? 0;
  late final int _plancher = [(_enchere?['miseMinimale'] as num?)?.toInt() ?? 25, _maMise + 1].reduce((a, b) => a > b ? a : b);
  late final _mise = TextEditingController(text: '${[_plancher, ((_enchere?['seuil'] as num?)?.toInt() ?? 0) + 1].reduce((a, b) => a > b ? a : b)}');

  @override
  void dispose() {
    _message.dispose();
    _mise.dispose();
    super.dispose();
  }

  Future<void> _envoyer() async {
    setState(() {
      _envoi = true;
      _erreur = '';
    });
    final prix = (widget.offre['prixRecommande'] as Map?)?['ttc'];
    final erreur = _enchere != null
        ? await widget.onMiser!(int.tryParse(_mise.text.trim()) ?? 0, _message.text.trim(), _tous.where(_choisis.contains).toList(), _devis && prix != null)
        : await widget.onEnvoyer(_message.text.trim(), _tous.where(_choisis.contains).toList(), _devis && prix != null);
    if (!mounted) return;
    if (erreur == null) {
      Navigator.of(context).pop(true);
      return;
    }
    setState(() {
      _envoi = false;
      _erreur = erreur;
    });
  }

  @override
  Widget build(BuildContext context) {
    final da = ProDa.of(context);
    final jetons = (widget.offre['jetons'] as num?)?.toInt() ?? 0;
    final prix = (widget.offre['prixRecommande'] as Map?)?['ttc'] as num?;
    Widget lab(String t) => Text(t.toUpperCase(), style: da.text(11, weight: FontWeight.w700, color: da.grey, letterSpacing: 0.6));
    return Scaffold(
      backgroundColor: da.page,
      appBar: _barre(context, da, 'Me positionner', [titreRadar(_s(widget.offre['description'])), _ville(_s(widget.offre['address']))].where((x) => x.isNotEmpty).join(' · ')),
      body: Column(children: [
        Expanded(
          child: ListView(padding: const EdgeInsets.fromLTRB(16, 14, 16, 16), children: [
            if (_enchere != null) ...[
              lab(_maMise > 0 ? 'Monter ma mise (jetons)' : 'Ma mise (jetons)'),
              const SizedBox(height: 6),
              TextField(
                controller: _mise,
                keyboardType: TextInputType.number,
                style: da.text(16, weight: FontWeight.w700),
                onChanged: (_) => setState(() {}),
                decoration: InputDecoration(
                  filled: true,
                  fillColor: da.card,
                  helperText: 'Au moins $_plancher. On ne mise que les jetons qu\'on a.',
                  border: OutlineInputBorder(borderRadius: BorderRadius.circular(2), borderSide: BorderSide(color: da.line)),
                ),
              ),
              const SizedBox(height: 14),
            ],
            lab('Message'),
            const SizedBox(height: 6),
            TextField(
              controller: _message,
              maxLines: 6,
              minLines: 4,
              style: da.text(14, height: 1.45),
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                filled: true,
                fillColor: da.card,
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(2), borderSide: BorderSide(color: da.line)),
              ),
            ),
            const SizedBox(height: 14),
            lab('Créneaux'),
            const SizedBox(height: 6),
            GridView.count(
              crossAxisCount: 2,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 8,
              crossAxisSpacing: 8,
              childAspectRatio: 3.2,
              children: [
                for (final c in _tous)
                  Material(
                    color: da.card,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(2), side: BorderSide(color: _choisis.contains(c) ? da.ink : da.line, width: _choisis.contains(c) ? 2 : 1)),
                    child: InkWell(
                      onTap: () => setState(() => _choisis.contains(c) ? _choisis.remove(c) : _choisis.add(c)),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                        child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(_jour(c), style: da.text(13, weight: FontWeight.w700)),
                          Text(_heure(c), style: da.text(12, color: da.grey)),
                        ]),
                      ),
                    ),
                  ),
              ],
            ),
            if (prix != null) ...[
              const SizedBox(height: 14),
              Material(
                color: da.card,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(2), side: BorderSide(color: _devis ? da.ink : da.line)),
                child: InkWell(
                  onTap: () => setState(() => _devis = !_devis),
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Row(children: [
                      Icon(_devis ? Icons.check_box : Icons.check_box_outline_blank, color: da.ink, size: 20),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text('Devis estimatif · ${euros(prix.round()).replaceAll(',00', '')} TTC', style: da.text(14, weight: FontWeight.w700)),
                          Text('à vos prix, à confirmer après visite', style: da.text(12, color: da.grey)),
                        ]),
                      ),
                    ]),
                  ),
                ),
              ),
            ],
            const SizedBox(height: 14),
            if (_enchere != null)
              _jetonsCarte(da, 'Jetons misés réservés pendant l\'enchère', 'les 3 meilleures mises gagnent la place ; votre message part au client si vous gagnez ; sinon tout vous est rendu')
            else
              _jetonsCarte(da, _pluriel(jetons, 'jeton réservé', 'jetons réservés'), 'débités si visite confirmée, rendus après 7 jours sans réponse'),
            if (_erreur.isNotEmpty) ...[
              const SizedBox(height: 10),
              Text(_erreur, style: da.text(13, color: const Color(0xFFC4452D))),
            ],
          ]),
        ),
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
            child: Row(children: [
              TextButton(onPressed: _envoi ? null : () => Navigator.of(context).maybePop(), style: TextButton.styleFrom(foregroundColor: da.ink), child: Text('Annuler', style: da.text(14, weight: FontWeight.w600))),
              const SizedBox(width: 8),
              Expanded(
                child: ProPrimaryButton(
                  label: _envoi ? 'Envoi…' : _enchere != null ? 'Miser' : 'Envoyer',
                  expand: true,
                  // Monter une mise déjà placée : message et créneaux déjà donnés.
                  onPressed: _envoi
                      ? null
                      : _enchere != null
                          ? ((int.tryParse(_mise.text.trim()) ?? 0) >= _plancher && (_maMise > 0 || (_message.text.trim().isNotEmpty && _choisis.isNotEmpty)) ? _envoyer : null)
                          : (_message.text.trim().isEmpty || _choisis.isEmpty ? null : _envoyer),
                ),
              ),
            ]),
          ),
        ),
      ]),
    );
  }
}

// ── Mes positions ─────────────────────────────────────────────────────────

class ProMesPositionsView extends StatelessWidget {
  const ProMesPositionsView({super.key, required this.donnees, required this.onOuvrir, required this.onPreparerVisite, this.onOuvrirFil, this.onRelancer});
  final Map<String, dynamic> donnees;
  final ValueChanged<String> onOuvrir;
  final ValueChanged<Map<String, dynamic>> onPreparerVisite;
  /// « Ouvrir le fil » (fil Radar de Messages) et « Relancer » le client.
  final ValueChanged<Map<String, dynamic>>? onOuvrirFil;
  final ValueChanged<Map<String, dynamic>>? onRelancer;

  @override
  Widget build(BuildContext context) {
    final da = ProDa.of(context);
    final positions = [for (final p in (donnees['positions'] as List? ?? const [])) if (p is Map) Map<String, dynamic>.from(p)];
    final solde = ((donnees['jetons'] as Map?)?['solde'] as num?)?.toInt() ?? 0;
    final v = donnees['visiteConfirmee'] is Map ? Map<String, dynamic>.from(donnees['visiteConfirmee'] as Map) : null;
    return Scaffold(
      backgroundColor: da.page,
      appBar: _barre(context, da, 'Mes positions', _pluriel(solde, 'jeton disponible', 'jetons disponibles')),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 14, 16, 24), children: [
        if (v != null) ...[
          Container(
            padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
            decoration: BoxDecoration(color: da.card, border: Border(left: BorderSide(color: da.ink, width: 4), top: BorderSide(color: da.ink), right: BorderSide(color: da.ink), bottom: BorderSide(color: da.ink))),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text('Visite confirmée · ${_jour(_s(v['rdvDate']))} ${_heure(_s(v['rdvDate']))}', style: da.text(15, weight: FontWeight.w700)),
              Text([
                [_s(v['titre']), _s(v['ville'])].where((x) => x.isNotEmpty).join(', '),
                _s((v['jetons'] as Map?)?['texte']),
                'coordonnées disponibles',
              ].where((x) => x.isNotEmpty).join(' · '), style: da.text(12.5, color: da.grey, height: 1.35)),
              const SizedBox(height: 10),
              ProPrimaryButton(label: 'Préparer la visite', expand: true, height: 44, onPressed: () => onPreparerVisite(v)),
            ]),
          ),
          const SizedBox(height: 14),
        ],
        if (positions.isEmpty)
          Text("Aucune position pour l'instant. Les jetons ne sont débités que si le client confirme un rendez-vous.", style: da.text(13, color: da.grey)),
        for (final p in positions)
          InkWell(
            onTap: () => onOuvrir(_s(p['offerId'])),
            child: Container(
              padding: const EdgeInsets.symmetric(vertical: 12),
              decoration: BoxDecoration(border: Border(bottom: BorderSide(color: da.rule))),
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(_s(p['titre']), style: da.text(14, weight: FontWeight.w700, color: p['termine'] == true ? da.grey : da.ink)),
                    Text(_s(p['etape']), style: da.text(12.5, color: da.grey)),
                    Text(_s((p['jetons'] as Map?)?['texte']), style: da.text(12, color: da.grey)),
                    if (p['termine'] != true && (onOuvrirFil != null || (onRelancer != null && (p['relance'] as Map?)?['possible'] == true)))
                      Wrap(spacing: 4, children: [
                        if (onOuvrirFil != null) TextButton(onPressed: () => onOuvrirFil!(p), child: const Text('Ouvrir le fil')),
                        if (onRelancer != null && (p['relance'] as Map?)?['possible'] == true) TextButton(onPressed: () => onRelancer!(p), child: const Text('Relancer')),
                      ]),
                  ]),
                ),
                const SizedBox(width: 8),
                _tag(da, _s(p['libelle']), plein: p['etat'] == 'rdv'),
              ]),
            ),
          ),
        const SizedBox(height: 12),
        Text('Jetons réservés au positionnement, débités à la confirmation d\'un rendez-vous, rendus sinon.', style: da.text(12, color: da.grey)),
      ]),
    );
  }
}

// ── Branchement (données du site) ─────────────────────────────────────────

/// Ouvre la fiche d'un chantier du Radar.
Future<void> ouvrirFicheRadar(BuildContext context, String offreId) =>
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => FicheRadarChargee(offreId: offreId)));

Future<void> ouvrirMesPositions(BuildContext context) =>
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => const _PositionsChargees()));

/// Fiche d'un chantier du Radar chargée depuis le site : ouverte depuis
/// l'accueil, « Mes positions » ou un lien `/marketplace/{id}` (push).
class FicheRadarChargee extends ConsumerStatefulWidget {
  const FicheRadarChargee({super.key, required this.offreId});
  final String offreId;

  @override
  ConsumerState<FicheRadarChargee> createState() => _FicheChargeeState();
}

class _FicheChargeeState extends ConsumerState<FicheRadarChargee> {
  late Future<Map<String, dynamic>> _offre = ref.read(proKojiWebProvider).offreDetail(widget.offreId);

  void _recharger() => setState(() => _offre = ref.read(proKojiWebProvider).offreDetail(widget.offreId));

  Future<void> _pasInteresse(Map<String, dynamic> offre) async {
    final raisons = [for (final r in (offre['raisonsPasInteresse'] as List? ?? const [])) '$r'];
    final raison = await showModalBottomSheet<String>(
      context: context,
      builder: (ctx) {
        final da = ProDa.of(ctx);
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text('Pourquoi ce chantier ne vous intéresse pas ?', style: da.text(15, weight: FontWeight.w700)),
              Text('Facultatif. Le client n\'est jamais informé.', style: da.text(12, color: da.grey)),
              const SizedBox(height: 10),
              Wrap(spacing: 6, runSpacing: 6, children: [
                for (final r in raisons) ActionChip(label: Text(r), onPressed: () => Navigator.pop(ctx, r)),
              ]),
              TextButton(onPressed: () => Navigator.pop(ctx, ''), child: const Text('Retirer sans raison')),
            ]),
          ),
        );
      },
    );
    if (raison == null) return;
    await ref.read(proKojiWebProvider).masquerOffre(widget.offreId, raison).catchError((_) {});
    ref.invalidate(proRadarProvider);
    if (mounted) Navigator.of(context).maybePop();
  }

  @override
  Widget build(BuildContext context) {
    final da = ProDa.of(context);
    return FutureBuilder<Map<String, dynamic>>(
      future: _offre,
      builder: (context, s) {
        if (s.hasError) {
          // Avant l'ouverture publique, le site explique pourquoi (fiche
          // réservée aux pionniers) ; sinon, message neutre.
          final e = s.error;
          final texte = e is ProKojiWebException && e.message.startsWith('Le Radar ouvre') ? e.message : 'Chantier indisponible pour le moment.';
          return Scaffold(backgroundColor: da.page, appBar: _barre(context, da, 'Chantier', ''), body: Padding(padding: const EdgeInsets.all(16), child: Text(texte, style: da.text(13, color: da.grey))));
        }
        if (!s.hasData) return Scaffold(backgroundColor: da.page, body: const Center(child: CircularProgressIndicator(strokeWidth: 2)));
        final offre = s.data!;
        return ProRadarFicheView(
          offre: offre,
          onMesPositions: () => ouvrirMesPositions(context),
          onPasInteresse: () => _pasInteresse(offre),
          onRetirer: () async {
            await ref.read(proKojiWebProvider).retirerPosition(widget.offreId).catchError((_) {});
            ref.invalidate(proRadarProvider);
            _recharger();
          },
          onPreparerVisite: () => preparerVisiteRadar(context, ref, offre, _s((offre['maPosition'] as Map?)?['rdvDate'])),
          onDemanderPhotos: () async {
            try {
              await ref.read(proKojiWebProvider).demanderPhotos(widget.offreId);
              return null;
            } on ProKojiWebException catch (e) {
              return e.message;
            } catch (_) {
              return "La demande n'est pas partie. Vérifiez la connexion.";
            }
          },
          onOuvrirFil: () async {
            await Navigator.of(context).push(MaterialPageRoute(builder: (_) => FilScreen(cle: 'radar:${widget.offreId}')));
            if (mounted) _recharger();
          },
          onPositionner: () async {
            final envoye = await Navigator.of(context).push<bool>(MaterialPageRoute(
              builder: (_) => ProMePositionnerScreen(
                offre: offre,
                onEnvoyer: (message, creneaux, devis) async {
                  try {
                    await ref.read(proKojiWebProvider).positionnerAvec(widget.offreId, message: message, creneaux: creneaux, joindreDevis: devis);
                    return null;
                  } on ProKojiWebException catch (e) {
                    return e.message;
                  } catch (_) {
                    return "La proposition n'est pas partie. Vérifiez la connexion.";
                  }
                },
                onMiser: (mise, message, creneaux, devis) async {
                  try {
                    await ref.read(proKojiWebProvider).positionnerAvec(widget.offreId, message: message, creneaux: creneaux, joindreDevis: devis, mise: mise);
                    return null;
                  } on ProKojiWebException catch (e) {
                    return e.message;
                  } catch (_) {
                    return "La mise n'est pas passée. Vérifiez la connexion.";
                  }
                },
              ),
            ));
            if (envoye == true) {
              ref.invalidate(proRadarProvider);
              _recharger();
            }
          },
        );
      },
    );
  }
}

class _PositionsChargees extends ConsumerStatefulWidget {
  const _PositionsChargees();

  @override
  ConsumerState<_PositionsChargees> createState() => _PositionsChargeesState();
}

class _PositionsChargeesState extends ConsumerState<_PositionsChargees> {
  late Future<Map<String, dynamic>> _donnees = ref.read(proKojiWebProvider).mesPositions();

  /// « Relancer » : le message proposé par le site, relu et modifiable.
  Future<void> _relancer(Map<String, dynamic> p, String propose) async {
    final texte = TextEditingController(text: propose);
    final envoyer = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Relancer le client'),
        content: TextField(controller: texte, maxLines: 6, maxLength: 2000, decoration: const InputDecoration(helperText: 'Une seule relance par chantier.')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Annuler')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Envoyer la relance')),
        ],
      ),
    );
    // Pas de dispose ici : la boîte se ferme encore en animation.
    final t = texte.text.trim();
    if (envoyer != true || t.isEmpty) return;
    String message = 'Relance envoyée : le client la reçoit dans Koji.';
    try {
      await ref.read(messagesRepositoryProvider).relancer(_s(p['offerId']), t);
    } catch (e) {
      message = errorText(e);
    }
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
    setState(() => _donnees = ref.read(proKojiWebProvider).mesPositions());
  }

  @override
  Widget build(BuildContext context) {
    final da = ProDa.of(context);
    return FutureBuilder<Map<String, dynamic>>(
      future: _donnees,
      builder: (context, s) {
        if (!s.hasData) {
          return Scaffold(
            backgroundColor: da.page,
            appBar: _barre(context, da, 'Mes positions', ''),
            body: Center(child: s.hasError ? Text('Positions indisponibles pour le moment.', style: da.text(13, color: da.grey)) : const CircularProgressIndicator(strokeWidth: 2)),
          );
        }
        return ProMesPositionsView(
          donnees: s.data!,
          onOuvrir: (id) => ouvrirFicheRadar(context, id),
          onOuvrirFil: (p) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => FilScreen(cle: _s(p['fil']).isNotEmpty ? _s(p['fil']) : 'radar:${p['offerId']}'))),
          onRelancer: (p) => _relancer(p, _s(s.data!['messageRelance'])),
          onPreparerVisite: (v) async {
            final offre = await ref.read(proKojiWebProvider).offreDetail(_s(v['offerId'])).catchError((_) => <String, dynamic>{});
            if (!context.mounted) return;
            await preparerVisiteRadar(context, ref, {...offre, 'id': v['offerId']}, _s(v['rdvDate']));
          },
        );
      },
    );
  }
}

/// « Préparer la visite » (rendez-vous confirmé) : ouvre le Mode visite
/// (PRO-03.8) prérempli avec le client, l'adresse et le projet ; la même
/// visite est rouverte si elle existe déjà.
Future<void> preparerVisiteRadar(BuildContext context, WidgetRef ref, Map<String, dynamic> offre, String rdvLe) async {
  final store = ref.read(visiteStoreProvider);
  final offreId = _s(offre['id']);
  final existante = store.visites.where((v) => v['offreId'] == offreId && offreId.isNotEmpty).firstOrNull;
  final postes = [for (final l in (offre['ouvrages'] as List? ?? const [])) if (l is Map) ...(l['postes'] as List? ?? const []).map((x) => '$x')];
  final v = existante ??
      await store.creer(
        client: _s(offre['clientName']).isEmpty ? 'Client du Radar' : _s(offre['clientName']),
        email: _s(offre['clientEmail']),
        adresse: _s(offre['address']),
        demande: [_s(offre['description']), if (postes.isNotEmpty) 'Projet : ${postes.join(', ')}.'].where((x) => x.isNotEmpty).join(' '),
        rdvLe: rdvLe,
        offreId: offreId,
      );
  if (context.mounted) ouvrirVisite(context, '${v['id']}');
}
