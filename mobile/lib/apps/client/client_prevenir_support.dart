import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

/// Texte envoyé à l'équipe Koji quand un écran ne se charge pas (maquette
/// PRO-19 « Quelque chose n'a pas marché », audit outils n° 67). Même texte
/// que le site (components/PrevenirSupport.jsx).
String messageSupportErreur(String page) =>
    'Koji Client : un écran ne se charge pas (« Réessayer » sans succès). '
    'Page : $page.';

/// « Prévenir le support » sous un « Réessayer » : un signalement technique
/// (/api/support/report), puis « Merci : l'équipe Koji est prévenue. »
class ClPrevenirSupport extends ConsumerStatefulWidget {
  const ClPrevenirSupport({super.key, required this.page});

  /// Écran concerné, pour l'équipe (ex. « app/client/projets »).
  final String page;

  @override
  ConsumerState<ClPrevenirSupport> createState() => _ClPrevenirSupportState();
}

class _ClPrevenirSupportState extends ConsumerState<ClPrevenirSupport> {
  bool _envoi = false;
  String _etat = '';

  Future<void> _prevenir() async {
    if (_envoi) return;
    setState(() {
      _envoi = true;
      _etat = '';
    });
    try {
      await ref
          .read(marketplaceRepositoryProvider)
          .sendSupportReport(messageSupportErreur(widget.page));
      if (mounted) setState(() => _etat = 'ok');
    } catch (_) {
      if (mounted) setState(() => _etat = 'erreur');
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_etat == 'ok') {
      return Text("Merci : l'équipe Koji est prévenue.",
          style: ClCharte.texte(12, couleur: ClCharte.gris));
    }
    return Align(
      alignment: Alignment.centerLeft,
      child: ClLien(
        _etat == 'erreur'
            ? 'Prévenir le support (pas parti, réessayer)'
            : (_envoi ? 'Envoi…' : 'Prévenir le support'),
        taille: 12,
        onTap: _prevenir,
      ),
    );
  }
}
