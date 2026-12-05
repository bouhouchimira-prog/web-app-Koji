import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/design/koji_client_charte.dart';

// Koji Client · ce que le client fait sur un devis en plus de le signer
// (audit 5, n° 31 et 57), dans l'app Koji comme sur le site :
// - « Demander une modification » d'un devis à signer : la demande part
//   dans le fil du devis, l'entreprise est prévenue
//   (POST /api/client/chantier/{id}/modification, lib/demande-modification.js) ;
// - les avenants du devis signé, avec leur PDF et « Signer l'avenant », qui
//   ouvre la page de signature de l'avenant
//   (GET /api/client/chantier/{id}/avenants, lib/avenants-client.js).

/// Appels du site pour ces deux actions (session Koji Client de l'app).
class ClientDevisDemandes {
  ClientDevisDemandes(this._api);

  final KojiWebApiClient _api;

  /// Envoie la demande ; renvoie la confirmation à afficher.
  Future<String> demanderModification(String quoteId, String texte) async {
    final r = await _api.postJson(
        '/api/client/chantier/${Uri.encodeComponent(quoteId)}/modification',
        {'texte': texte});
    final confirmation = r is Map ? '${r['confirmation'] ?? ''}' : '';
    return confirmation.isEmpty ? "Demande envoyée à l'entreprise." : confirmation;
  }

  /// Avenants envoyés pour ce devis (`id, titre, etat, detail, motif,
  /// lienSignature, pdf`).
  Future<List<Map<String, dynamic>>> avenants(String quoteId) async {
    final r = await _api
        .get('/api/client/chantier/${Uri.encodeComponent(quoteId)}/avenants');
    final liste = r is Map ? r['avenants'] : null;
    return liste is List
        ? liste.whereType<Map>().map((a) => Map<String, dynamic>.from(a)).toList()
        : const [];
  }
}

final clientDevisDemandesProvider = Provider<ClientDevisDemandes>(
    (ref) => ClientDevisDemandes(ref.watch(kojiWebApiClientProvider)));

/// Avenants d'un devis ; liste vide si le site ne répond pas (le devis
/// reste lisible).
final clientAvenantsDevisProvider = FutureProvider.autoDispose
    .family<List<Map<String, dynamic>>, String>((ref, quoteId) async {
  try {
    return await ref.watch(clientDevisDemandesProvider).avenants(quoteId);
  } catch (_) {
    return const [];
  }
});

/// « Demander une modification » (maquette PRO-03.6), charte Client : un
/// bouton en contour, puis le champ et « Envoyer la demande ». [onEnvoyer]
/// renvoie la confirmation ou lève une erreur lisible.
class ClDemandeModification extends StatefulWidget {
  const ClDemandeModification({super.key, required this.onEnvoyer});

  final Future<String> Function(String texte) onEnvoyer;

  @override
  State<ClDemandeModification> createState() => _ClDemandeModificationState();
}

class _ClDemandeModificationState extends State<ClDemandeModification> {
  final _texte = TextEditingController();
  bool _ouvert = false;
  bool _envoi = false;
  String _erreur = '';
  String _confirmation = '';

  @override
  void dispose() {
    _texte.dispose();
    super.dispose();
  }

  Future<void> _envoyer() async {
    final texte = _texte.text.trim();
    if (texte.isEmpty || _envoi) return;
    setState(() {
      _envoi = true;
      _erreur = '';
    });
    try {
      final confirmation = await widget.onEnvoyer(texte);
      if (!mounted) return;
      setState(() {
        _confirmation = confirmation;
        _ouvert = false;
        _texte.clear();
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _erreur = err is KojiWebApiException && err.message.isNotEmpty
          ? err.message
          : "La demande n'est pas partie. Réessayez.");
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_confirmation.isNotEmpty) return ClInfo(_confirmation);
    if (!_ouvert) {
      return ClBouton('Demander une modification',
          secondaire: true, onPressed: () => setState(() => _ouvert = true));
    }
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
      decoration: BoxDecoration(
        color: ClCharte.blanc,
        border: Border.all(color: ClCharte.marine),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text('Demander une modification',
              style: ClCharte.texte(14, graisse: FontWeight.w700)),
          const SizedBox(height: 4),
          Text(
              "Dites à l'entreprise ce que vous souhaitez changer (un poste, "
              'une quantité, un matériau). Elle vous enverra une nouvelle '
              'version à signer.',
              style: ClCharte.texte(12, couleur: ClCharte.gris, hauteur: 1.45)),
          const SizedBox(height: 10),
          ClChamp(
            label: 'Ce que vous souhaitez changer',
            controller: _texte,
            maxLines: 4,
            hint: 'Par exemple : remplacer le carrelage par du parquet dans '
                'la chambre.',
            onChanged: (_) => setState(() => _erreur = ''),
          ),
          if (_erreur.isNotEmpty) ...[
            const SizedBox(height: 8),
            Semantics(
              liveRegion: true,
              child: Text(_erreur,
                  style: ClCharte.texte(13, graisse: FontWeight.w600)),
            ),
          ],
          const SizedBox(height: 10),
          ClBouton('Envoyer la demande',
              charge: _envoi,
              onPressed: _texte.text.trim().isEmpty ? null : _envoyer),
          const SizedBox(height: 8),
          ClBouton('Annuler',
              secondaire: true,
              onPressed: _envoi
                  ? null
                  : () => setState(() {
                        _ouvert = false;
                        _erreur = '';
                      })),
        ],
      ),
    );
  }
}
