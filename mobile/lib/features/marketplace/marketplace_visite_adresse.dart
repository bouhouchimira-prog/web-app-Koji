import 'package:flutter/material.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/apps/client/client_chantier_widgets.dart' show ClNote;
import 'package:koji/design/koji_client_charte.dart';

// Confirmation d'une visite sur une demande publiée avec la ville seule
// (maquette PRO-13.5) : l'adresse exacte est demandée à ce moment-là, et le
// site ne la montre qu'à l'entreprise de cette visite.

/// Fenêtre « Adresse exacte du chantier » : renvoie l'adresse tapée, ou null
/// si le particulier annule. [erreur] : message du site à montrer (refus
/// « adresse_requise »).
///
/// [action] : titre et bouton de la fenêtre (« Proposer la visite » quand
/// c'est le particulier qui propose un créneau).
Future<String?> demanderAdresseExacte(BuildContext context,
    {String? erreur, String action = 'Confirmer la visite'}) {
  return showDialog<String>(
    context: context,
    builder: (_) => _AdresseExacteDialog(erreur: erreur, action: action),
  );
}

/// Accepte une visite : demande d'abord l'adresse exacte quand elle manque
/// ([adresseManquante]), puis envoie. Si le site la réclame quand même
/// (400, code « adresse_requise »), son message est montré dans la fenêtre
/// et l'adresse redemandée. Annuler n'envoie rien. Les autres erreurs
/// remontent à l'écran.
Future<void> confirmerVisite(
  BuildContext context, {
  required bool adresseManquante,
  required Future<void> Function(String adresseExacte) envoyer,
  String action = 'Confirmer la visite',
}) async {
  var demander = adresseManquante;
  String? erreur;
  while (true) {
    var adresse = '';
    if (demander) {
      if (!context.mounted) return;
      final saisie =
          await demanderAdresseExacte(context, erreur: erreur, action: action);
      if (saisie == null) return;
      adresse = saisie;
    }
    try {
      await envoyer(adresse);
      return;
    } on KojiWebApiException catch (e) {
      if (e.code != 'adresse_requise' || !context.mounted) rethrow;
      erreur = e.message;
      demander = true;
    }
  }
}

class _AdresseExacteDialog extends StatefulWidget {
  const _AdresseExacteDialog({this.erreur, required this.action});
  final String? erreur;
  final String action;

  @override
  State<_AdresseExacteDialog> createState() => _AdresseExacteDialogState();
}

class _AdresseExacteDialogState extends State<_AdresseExacteDialog> {
  final _adresse = TextEditingController();
  late String? _erreur = widget.erreur;

  @override
  void dispose() {
    _adresse.dispose();
    super.dispose();
  }

  void _valider() {
    final a = _adresse.text.replaceAll(RegExp(r'\s+'), ' ').trim();
    // Même seuil que le site (6 caractères au moins).
    if (a.length < 6) {
      setState(() => _erreur = "Indiquez l'adresse exacte du chantier : "
          'numéro, rue et ville.');
      return;
    }
    Navigator.of(context).pop(a);
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: ClCharte.riz,
      shape: const RoundedRectangleBorder(),
      insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 24),
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(widget.action,
                style: ClCharte.texte(16, graisse: FontWeight.w700)),
            const SizedBox(height: 12),
            ClChamp(
              label: 'Adresse exacte du chantier',
              controller: _adresse,
              hint: '12 rue de la Paix, 75002 Paris',
              keyboardType: TextInputType.streetAddress,
              textInputAction: TextInputAction.done,
              onSubmitted: (_) => _valider(),
            ),
            const ClNote(
                'Donnée à cette entreprise seulement, pour la visite.'),
            if (_erreur != null && _erreur!.isNotEmpty) ...[
              const SizedBox(height: 10),
              ClInfo(_erreur!),
            ],
            const SizedBox(height: 14),
            ClBouton(widget.action, onPressed: _valider),
            const SizedBox(height: 8),
            ClBouton('Annuler',
                secondaire: true,
                onPressed: () => Navigator.of(context).pop()),
          ],
        ),
      ),
    );
  }
}
