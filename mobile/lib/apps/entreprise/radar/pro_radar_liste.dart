import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:koji/apps/entreprise/pro_home/pro_home_data.dart' show proKojiWebProvider, proRadarProvider, prixCourt, RadarOffre;
import 'package:koji/apps/entreprise/pro_home/radar_carte.dart' show RadarCarte, RadarFondBuilder, RadarPoint;
import 'package:koji/apps/entreprise/radar/pro_radar_screens.dart' show ouvrirFicheRadar, ouvrirMesPositions, titreRadar;
import 'package:koji/design/koji_icons.dart';
import 'package:koji/design/koji_page.dart';
import 'package:koji/design/koji_tokens.dart';
import 'package:koji/design/koji_widgets.dart';

// Radar des chantiers en page du menu (maquette PRO-04, audit du 1er déc.,
// messagerie lignes 33 et 35) : solde de jetons en tête, carte (celle de
// l'accueil, RadarCarte), onglets Tous / Nouveaux / Mes positions, tri,
// recherche et filtres (distance, métier, prix à vos prix), et « Me
// prévenir » qui enregistre l'alerte « nouveau chantier », comme le site
// (app/marketplace/page.jsx, lib/radar-filtres.js). Les chantiers complets
// quittent déjà la liste (sauf vos positions) ; l'app ne vend rien
// (recharge sur le site).
const proRadarRoute = '/radar';

const _distances = [5, 10, 20, 50];
const _nouveauHeures = 48;

String _ville(String adresse) {
  final m = RegExp(r'\b\d{5}\s+(.+)$').firstMatch(adresse.trim());
  return m != null ? m.group(1)!.trim() : adresse.trim();
}

bool estNouveau(RadarOffre o, {DateTime? maintenant}) {
  final le = o.publieeLe;
  return le != null && (maintenant ?? DateTime.now()).difference(le).inHours < _nouveauHeures;
}

bool _prise(RadarOffre o) => o.maPosition != null && o.maPosition!['termine'] != true;

/// Liste filtrée et triée (règles de lib/radar-filtres.js et du site).
List<RadarOffre> filtrerRadar(
  List<RadarOffre> offres, {
  String onglet = 'tous',
  String tri = 'recent',
  String recherche = '',
  int distanceMax = 0,
  String metier = '',
  int prixMin = 0,
  int prixMax = 0,
  DateTime? maintenant,
}) {
  final q = recherche.trim().toLowerCase();
  final m = metier.trim().toLowerCase();
  final out = offres.where((o) {
    if (onglet == 'nouveaux' && !estNouveau(o, maintenant: maintenant)) return false;
    if (onglet == 'pris' && !_prise(o)) return false;
    if (q.isNotEmpty && !'${o.description} ${o.metier} ${o.adresse}'.toLowerCase().contains(q)) return false;
    if (distanceMax > 0 && o.distanceKm != null && o.distanceKm! > distanceMax) return false;
    if (m.isNotEmpty && o.metier.toLowerCase() != m) return false;
    // Prix à vos prix : un chantier sans prix calculé reste visible.
    final ttc = o.prixTtc ?? 0;
    if (ttc > 0 && prixMin > 0 && ttc < prixMin) return false;
    if (ttc > 0 && prixMax > 0 && ttc > prixMax) return false;
    return true;
  }).toList();
  int date(RadarOffre o) => o.publieeLe?.millisecondsSinceEpoch ?? 0;
  switch (tri) {
    case 'distance':
      out.sort((a, b) => (a.distanceKm ?? 999).compareTo(b.distanceKm ?? 999));
    case 'montant':
      out.sort((a, b) => (b.prixTtc ?? 0).compareTo(a.prixTtc ?? 0));
    case 'jetons':
      out.sort((a, b) => a.jetons.compareTo(b.jetons));
    default:
      out.sort((a, b) => date(b).compareTo(date(a)));
  }
  return out;
}

/// Filtres actifs (compteur « Filtres · 2 »), comme nombreFiltres du site.
int nombreFiltresRadar({int distanceMax = 0, String metier = '', int prixMin = 0, int prixMax = 0}) =>
    [distanceMax > 0, metier.trim().isNotEmpty, prixMin > 0, prixMax > 0].where((x) => x).length;

const _moisOuverture = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/// « 15 janvier 2027 » pour la date d'ouverture publique du Radar (minuit à
/// Paris, envoyé en UTC par le site) : +3 h ramène toujours au jour de Paris,
/// quel que soit le fuseau du téléphone.
String jourOuvertureRadar(String iso) {
  final d = DateTime.tryParse(iso);
  if (d == null) return '';
  final j = d.toUtc().add(const Duration(hours: 3));
  return '${j.day} ${_moisOuverture[j.month - 1]} ${j.year}';
}

/// « Alerte : 20 km · Plomberie » d'après l'alerte gardée par le site.
String texteAlerte(Map<String, dynamic> alerte) {
  final d = (alerte['distanceMax'] as num?)?.toInt() ?? 0;
  final metiers = ((alerte['metiers'] as List?) ?? const []).map((m) => '$m').where((m) => m.trim().isNotEmpty);
  return ['Alerte', [if (d > 0) '$d km', ...metiers].join(' · ')].join(' : ');
}

String _pluriel(int n, String un, [String? plusieurs]) => '$n ${n > 1 ? (plusieurs ?? '${un}s') : un}';

class ProRadarListeScreen extends ConsumerStatefulWidget {
  const ProRadarListeScreen({super.key, this.fondCarte});

  /// Fond de la carte (tests : fond uni) ; par défaut celui de l'accueil.
  final RadarFondBuilder? fondCarte;

  @override
  ConsumerState<ProRadarListeScreen> createState() => _ProRadarListeScreenState();
}

class _ProRadarListeScreenState extends ConsumerState<ProRadarListeScreen> {
  String _onglet = 'tous';
  String _tri = 'recent';
  String _q = '';
  int _distance = 0;
  String _metier = '';
  final _prixMin = TextEditingController();
  final _prixMax = TextEditingController();
  bool _filtres = false;
  bool _alerteEnvoi = false;
  String _alerteInfo = '';

  @override
  void dispose() {
    _prixMin.dispose();
    _prixMax.dispose();
    super.dispose();
  }

  int _entier(TextEditingController c) => int.tryParse(c.text.replaceAll(RegExp(r'[^0-9]'), '')) ?? 0;

  Future<void> _ouvrir(String id) async {
    await ouvrirFicheRadar(context, id);
    ref.invalidate(proRadarProvider);
  }

  /// « Me prévenir des nouveaux chantiers comme ceux-ci » : distance et
  /// métier enregistrés pour l'alerte (PATCH /api/marketplace/offres).
  Future<void> _mePrevenir({bool retirer = false}) async {
    if (_alerteEnvoi) return;
    setState(() {
      _alerteEnvoi = true;
      _alerteInfo = '';
    });
    try {
      final gardee = await ref.read(proKojiWebProvider).enregistrerAlerte(retirer
          ? null
          : {'distanceMax': _distance, 'metiers': [if (_metier.isNotEmpty) _metier]});
      if (!mounted) return;
      setState(() => _alerteInfo = retirer
          ? 'Alerte retirée : vous êtes prévenu pour toute votre zone et vos métiers.'
          : gardee != null
              ? "Alerte enregistrée : Koji vous prévient d'un nouveau chantier qui correspond."
              : "Choisissez une distance ou un métier pour l'alerte.");
    } catch (e) {
      if (mounted) setState(() => _alerteInfo = '$e');
    } finally {
      if (mounted) setState(() => _alerteEnvoi = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(proRadarProvider);
    final p = context.koji;
    if (async.hasError && !async.hasValue) {
      return const KojiPage(title: 'Radar des chantiers', appBarOnPhone: true, main: [KojiEmptyState(title: 'Radar indisponible', subtitle: 'Vérifiez la connexion, puis réessayez.', icon: KojiIcons.radar)]);
    }
    if (!async.hasValue) {
      return const KojiPage(title: 'Radar des chantiers', appBarOnPhone: true, main: [Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator()))]);
    }
    final offres = async.value!;
    final web = ref.watch(proKojiWebProvider);
    final jetons = web.jetons;
    final alerte = web.alerte;
    final zone = web.zone;
    // Avant l'ouverture publique (lib/radar-ouverture.js) : accès pionnier,
    // ou positions en cours seulement. Aucun lien d'achat dans l'app.
    final ouverture = web.ouverture;
    final ferme = ouverture != null && ouverture['acces'] == false;
    final anticipe = ouverture?['anticipe'] == true;
    final jourOuverture = jourOuvertureRadar('${ouverture?['le'] ?? ''}');
    final metiers ={for (final o in offres) if (o.metier.isNotEmpty) o.metier.toLowerCase(): o.metier}.values.toList()..sort();
    final prixMin = _entier(_prixMin);
    final prixMax = _entier(_prixMax);
    final visibles = filtrerRadar(offres, onglet: _onglet, tri: _tri, recherche: _q, distanceMax: _distance, metier: _metier, prixMin: prixMin, prixMax: prixMax);
    final nouveaux = offres.where((o) => estNouveau(o)).length;
    final prises = offres.where(_prise).length;
    final nbFiltres = nombreFiltresRadar(distanceMax: _distance, metier: _metier, prixMin: prixMin, prixMax: prixMax);
    final solde = (jetons?['solde'] as num?)?.toInt();
    final reserves = (jetons?['reserves'] as num?)?.toInt() ?? 0;
    // En tête, comme le site : chantiers de la zone, solde, réservés.
    final entete = [
      '${_pluriel(offres.length, 'chantier')}${zone == null ? ' dans votre zone' : ' · ${zone.ville.isEmpty ? 'Votre zone' : zone.ville} et ${zone.radiusKm.round()} km autour'}',
      if (solde != null) _pluriel(solde, 'jeton disponible', 'jetons disponibles'),
      if (reserves > 0) '$reserves réservé${reserves > 1 ? 's' : ''}',
    ].join(' · ');
    final points = [
      for (final o in visibles)
        if (o.position != null)
          RadarPoint(id: o.id, lat: o.position!.lat, lon: o.position!.lon, label: o.prixTtc != null ? prixCourt(o) : _pluriel(o.jetons, 'jeton'), taken: _prise(o)),
    ];
    return KojiPage(
      title: 'Radar des chantiers',
      subtitle: entete,
      appBarOnPhone: true,
      onRefresh: () async {
        ref.invalidate(proRadarProvider);
        await ref.read(proRadarProvider.future);
      },
      actions: [TextButton(onPressed: () => ouvrirMesPositions(context), child: const Text('Mes positions'))],
      main: [
        if (anticipe)
          Text('Accès pionnier : vous voyez le Radar avant son ouverture à toutes les entreprises, le $jourOuverture.', style: TextStyle(fontSize: 13, color: p.muted)),
        if (ferme)
          KojiEmptyState(
            compact: true,
            icon: KojiIcons.radar,
            title: 'Le Radar ouvre le $jourOuverture',
            subtitle: 'D\'ici là, les nouveaux chantiers sont réservés aux pionniers Koji. Vos positions en cours restent ici.',
          ),
        if (points.isNotEmpty)
          SizedBox(
            height: 240,
            child: RadarCarte(points: points, zone: zone, onSelect: _ouvrir, fond: widget.fondCarte, caption: '${_pluriel(points.length, 'chantier')} sur la carte'),
          ),
        TextField(decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'Métier, ville, travaux', isDense: true), onChanged: (v) => setState(() => _q = v)),
        KojiFilterChips<String>(
          options: {'tous': 'Tous ${offres.length}', 'nouveaux': 'Nouveaux $nouveaux', 'pris': 'Mes positions $prises'},
          value: _onglet,
          onChanged: (v) => setState(() => _onglet = v),
        ),
        Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
          DropdownButton<String>(
            value: _tri,
            isDense: true,
            items: const [
              DropdownMenuItem(value: 'recent', child: Text('Plus récents')),
              DropdownMenuItem(value: 'distance', child: Text('Distance')),
              DropdownMenuItem(value: 'montant', child: Text('Montant')),
              DropdownMenuItem(value: 'jetons', child: Text('Jetons')),
            ],
            onChanged: (v) => setState(() => _tri = v ?? 'recent'),
          ),
          TextButton.icon(
            onPressed: () => setState(() => _filtres = !_filtres),
            icon: const Icon(Icons.tune, size: 18),
            label: Text(nbFiltres > 0 ? 'Filtres · $nbFiltres' : 'Filtres'),
          ),
        ]),
        if (alerte != null)
          Wrap(crossAxisAlignment: WrapCrossAlignment.center, children: [
            Text(texteAlerte(alerte), style: TextStyle(fontSize: 12.5, color: p.muted)),
            TextButton(onPressed: _alerteEnvoi ? null : () => _mePrevenir(retirer: true), child: const Text('Retirer')),
          ]),
        if (_filtres)
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(border: Border.all(color: p.lineSoft), borderRadius: BorderRadius.circular(4)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              DropdownButton<int>(
                value: _distance,
                isExpanded: true,
                items: [
                  const DropdownMenuItem(value: 0, child: Text('Toute ma zone')),
                  for (final d in _distances) DropdownMenuItem(value: d, child: Text('$d km au plus')),
                ],
                onChanged: (v) => setState(() => _distance = v ?? 0),
              ),
              if (metiers.isNotEmpty)
                DropdownButton<String>(
                  value: metiers.any((m) => m.toLowerCase() == _metier.toLowerCase()) ? metiers.firstWhere((m) => m.toLowerCase() == _metier.toLowerCase()).toLowerCase() : '',
                  isExpanded: true,
                  items: [
                    const DropdownMenuItem(value: '', child: Text('Tous mes métiers')),
                    for (final m in metiers) DropdownMenuItem(value: m.toLowerCase(), child: Text(m)),
                  ],
                  onChanged: (v) => setState(() => _metier = v == null || v.isEmpty ? '' : metiers.firstWhere((m) => m.toLowerCase() == v)),
                ),
              Row(children: [
                Expanded(child: TextField(controller: _prixMin, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Prix à vos prix, de (€ TTC)', isDense: true), onChanged: (_) => setState(() {}))),
                const SizedBox(width: 8),
                Expanded(child: TextField(controller: _prixMax, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'à (€ TTC)', isDense: true), onChanged: (_) => setState(() {}))),
              ]),
              const SizedBox(height: 8),
              Text('Les chantiers complets (3 entreprises) quittent déjà la liste. Un chantier sans prix calculé reste visible.', style: TextStyle(fontSize: 12, color: p.faint)),
              Wrap(spacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
                TextButton(
                  onPressed: () => setState(() {
                    _distance = 0;
                    _metier = '';
                    _prixMin.clear();
                    _prixMax.clear();
                  }),
                  child: const Text('Effacer'),
                ),
                OutlinedButton(
                  onPressed: _alerteEnvoi || (_distance == 0 && _metier.isEmpty) ? null : () => _mePrevenir(),
                  child: const Text('Me prévenir des nouveaux chantiers comme ceux-ci'),
                ),
              ]),
            ]),
          ),
        if (_alerteInfo.isNotEmpty) Text(_alerteInfo, style: TextStyle(fontSize: 12.5, color: p.muted)),
        if (visibles.isEmpty && !(ferme && offres.isEmpty))
          KojiEmptyState(
            compact: true,
            icon: KojiIcons.radar,
            title: offres.isEmpty ? 'Aucun chantier dans votre zone' : 'Aucun chantier ne correspond',
            subtitle: offres.isEmpty ? 'Koji vous prévient dès qu\'un chantier correspond à vos métiers. Zone et métiers se règlent dans votre profil.' : 'Changez le filtre ou la recherche.',
          ),
        for (final o in visibles)
          InkWell(
            onTap: () => _ouvrir(o.id),
            child: Container(
              padding: const EdgeInsets.symmetric(vertical: 10),
              decoration: BoxDecoration(border: Border(top: BorderSide(color: p.lineSoft))),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(titreRadar(o.description), maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, color: p.heading)),
                    Text(
                      [
                        if (o.metier.isNotEmpty) o.metier,
                        if (_ville(o.adresse).isNotEmpty) _ville(o.adresse),
                        if (o.distanceKm != null) '${o.distanceKm!.toStringAsFixed(1).replaceAll('.', ',').replaceAll(',0', '')} km',
                      ].join(' · '),
                      style: TextStyle(fontSize: 12.5, color: p.muted),
                    ),
                    Text(
                      [
                        if (o.prixTtc != null) 'à vos prix ${o.prixTtc} € TTC${o.prixPartiel ? ', partiel' : ''}',
                        '${o.jetons} jeton${o.jetons > 1 ? 's' : ''}',
                        '${o.placesPrises}/${o.placesMax} places',
                      ].join(' · '),
                      style: TextStyle(fontSize: 12, color: p.faint),
                    ),
                  ]),
                ),
                const SizedBox(width: 8),
                if (_prise(o))
                  KojiPill(o.maPosition!['etat'] == 'rdv' ? 'RDV confirmé' : 'Position prise', tone: KojiTone.grey)
                else if (estNouveau(o))
                  const KojiPill('Nouveau', tone: KojiTone.amber),
              ]),
            ),
          ),
      ],
    );
  }
}
