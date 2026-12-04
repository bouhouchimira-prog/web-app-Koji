import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:koji/apps/client/client_widgets.dart';
import 'package:koji/design/koji_client_charte.dart';

/// Chantier suivi seulement dans l'app (table `chantiers` de Koji Pro, sans
/// devis sur le site). Audit outils n° 1 et 33 : même charte que le reste de
/// Koji Client (ClEcran, lignes, étiquettes), plus l'écran Koji Pro.
///
/// Volontairement plus sobre que la page CLI-02 du site : ces tâches vivent
/// dans `chantier_tasks`, pas dans un devis (quotes.items) ; « Valider
/// l'ouvrage », les notes et les réponses du site opèrent sur le devis et ne
/// s'appliquent pas ici. Un chantier qui a un devis sur le site s'ouvre sur
/// /client/devis/:quoteId (4 onglets) et n'apparaît pas deux fois à
/// l'accueil.
class ClientChantierDetailScreen extends ConsumerWidget {
  const ClientChantierDetailScreen({super.key, required this.chantier});

  final ClientChantier chantier;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = chantier;
    final (etat, _) = c.status;
    final pourcent = (c.progress * 100).round();

    void retour() {
      if (context.canPop()) {
        context.pop();
      } else {
        context.go('/client-home');
      }
    }

    return ClEcran(
      titre: c.reference,
      sousTitre: etat,
      onRetour: retour,
      corps: ClCorps(children: [
        Text('${c.done} / ${c.total} tâches',
            style: ClCharte.texte(15, graisse: FontWeight.w700)),
        Semantics(
          label: 'Avancement $pourcent %',
          child: ClipRRect(
            borderRadius: BorderRadius.circular(2),
            child: LinearProgressIndicator(
              value: c.progress,
              minHeight: 6,
              color: ClCharte.marine,
              backgroundColor: ClCharte.ligne,
            ),
          ),
        ),
        const ClSection('Travaux'),
        if (c.tasks.isEmpty)
          Text('Aucun ouvrage pour le moment.',
              style: ClCharte.texte(13, couleur: ClCharte.gris))
        else
          for (final t in c.tasks) _ligneTache(t),
        if (c.id != null) ...[
          const SizedBox(height: 6),
          ClBouton('Signaler quelque chose',
              secondaire: true,
              onPressed: () => showClientUrgentAlert(context, ref, c.id!)),
        ],
      ]),
    );
  }

  Widget _ligneTache(Map<String, dynamic> t) {
    final fait = t['is_done'] == true;
    final nom = t['label'] is String
        ? t['label'] as String
        : (t['name'] is String ? t['name'] as String : 'Tâche');
    final piece = t['room'] is String ? (t['room'] as String).trim() : '';
    return ClRangee(
      titre: nom,
      detail: piece,
      fin: ClEtiquette(fait ? 'Terminé' : 'À faire', pleine: fait),
    );
  }
}
