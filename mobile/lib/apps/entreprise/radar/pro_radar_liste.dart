import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:koji/apps/entreprise/pro_home/pro_home_data.dart' show proRadarProvider, RadarOffre;
import 'package:koji/apps/entreprise/radar/pro_radar_screens.dart' show ouvrirFicheRadar, ouvrirMesPositions, titreRadar;
import 'package:koji/design/koji_icons.dart';
import 'package:koji/design/koji_page.dart';
import 'package:koji/design/koji_tokens.dart';
import 'package:koji/design/koji_widgets.dart';

// Radar des chantiers en page du menu (maquette PRO-04, audit du 1er déc.,
// messagerie lignes 33 et 35) : onglets Tous / Nouveaux / Mes positions,
// tri, recherche et filtres (distance, métier), comme la liste du site.
// La carte reste sur l'accueil. Les chantiers complets quittent déjà la
// liste (sauf vos positions) ; l'app ne vend rien (recharge sur le site).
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

class ProRadarListeScreen extends ConsumerStatefulWidget {
  const ProRadarListeScreen({super.key});

  @override
  ConsumerState<ProRadarListeScreen> createState() => _ProRadarListeScreenState();
}

class _ProRadarListeScreenState extends ConsumerState<ProRadarListeScreen> {
  String _onglet = 'tous';
  String _tri = 'recent';
  String _q = '';
  int _distance = 0;
  String _metier = '';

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
    final metiers = {for (final o in offres) if (o.metier.isNotEmpty) o.metier.toLowerCase(): o.metier}.values.toList()..sort();
    final visibles = filtrerRadar(offres, onglet: _onglet, tri: _tri, recherche: _q, distanceMax: _distance, metier: _metier);
    final nouveaux = offres.where((o) => estNouveau(o)).length;
    final prises = offres.where(_prise).length;
    return KojiPage(
      title: 'Radar des chantiers',
      subtitle: '${offres.length} chantier${offres.length > 1 ? 's' : ''} dans votre zone',
      appBarOnPhone: true,
      onRefresh: () async {
        ref.invalidate(proRadarProvider);
        await ref.read(proRadarProvider.future);
      },
      actions: [TextButton(onPressed: () => ouvrirMesPositions(context), child: const Text('Mes positions'))],
      main: [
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
          DropdownButton<int>(
            value: _distance,
            isDense: true,
            items: [
              const DropdownMenuItem(value: 0, child: Text('Toute ma zone')),
              for (final d in _distances) DropdownMenuItem(value: d, child: Text('$d km au plus')),
            ],
            onChanged: (v) => setState(() => _distance = v ?? 0),
          ),
          if (metiers.length > 1)
            DropdownButton<String>(
              value: _metier,
              isDense: true,
              items: [
                const DropdownMenuItem(value: '', child: Text('Tous mes métiers')),
                for (final m in metiers) DropdownMenuItem(value: m, child: Text(m)),
              ],
              onChanged: (v) => setState(() => _metier = v ?? ''),
            ),
        ]),
        if (visibles.isEmpty)
          KojiEmptyState(
            compact: true,
            icon: KojiIcons.radar,
            title: offres.isEmpty ? 'Aucun chantier dans votre zone' : 'Aucun chantier ne correspond',
            subtitle: offres.isEmpty ? 'Koji vous prévient dès qu\'un chantier correspond à vos métiers. Zone et métiers se règlent dans votre profil.' : 'Changez le filtre ou la recherche.',
          ),
        for (final o in visibles)
          InkWell(
            onTap: () async {
              await ouvrirFicheRadar(context, o.id);
              ref.invalidate(proRadarProvider);
            },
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
