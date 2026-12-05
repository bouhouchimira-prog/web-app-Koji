import 'package:flutter/material.dart';

/// Limite de Start (note v3, lot 2) dans l'app Koji Pro : le serveur refuse
/// une action qui dépasse une limite de Start (2e devis du mois, 2e facture,
/// avenant, 4e chantier actif, Réseau pro…) avec le code « limite_start ».
/// L'app ne vend rien et ne pousse à aucun achat (App Store 3.1.3(f)) : la
/// feuille dit seulement ce qui n'est pas inclus, sans prix ni lien. Sur le
/// site, l'écran de blocage propose Pro et le module.
final blocageStart = ValueNotifier<Map<String, dynamic>?>(null);

/// Appelé par les clients de l'API sur toute réponse refusée.
void signalerBlocage(dynamic data) {
  if (data is! Map || data['code'] != 'limite_start' || data['blocage'] is! Map) return;
  blocageStart.value = Map<String, dynamic>.from(data['blocage'] as Map);
}

/// Écoute [blocageStart] et ouvre la feuille ; placé autour des pages
/// connectées (EntrepriseShell). La première écoute qui la prend la vide :
/// une seule feuille, même si plusieurs pages sont empilées.
class BlocageStartEcoute extends StatefulWidget {
  const BlocageStartEcoute({super.key, required this.child});
  final Widget child;

  @override
  State<BlocageStartEcoute> createState() => _BlocageStartEcouteState();
}

class _BlocageStartEcouteState extends State<BlocageStartEcoute> {
  @override
  void initState() {
    super.initState();
    blocageStart.addListener(_ouvrir);
  }

  @override
  void dispose() {
    blocageStart.removeListener(_ouvrir);
    super.dispose();
  }

  void _ouvrir() {
    final b = blocageStart.value;
    if (b == null || !mounted) return;
    blocageStart.value = null;
    showModalBottomSheet<void>(
      context: context,
      builder: (context) => FeuilleBlocageStart(blocage: b),
    );
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

class FeuilleBlocageStart extends StatelessWidget {
  const FeuilleBlocageStart({super.key, required this.blocage});
  final Map<String, dynamic> blocage;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Non inclus dans votre formule', style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700)),
            const SizedBox(height: 10),
            Text('${blocage['message'] ?? ''}', style: theme.textTheme.bodyMedium),
            const SizedBox(height: 16),
            FilledButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Compris')),
          ],
        ),
      ),
    );
  }
}
