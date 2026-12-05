import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:koji/app/koji_web_api_config.dart';

// Pièces jointes des fils (audit du 1er déc., messagerie ligne 20), dans les
// deux apps : une photo de la galerie (réduite à 2 000 px) ou un PDF de 3 Mo
// au plus, envoyés en data URL comme sur le site (components/PieceJointe.jsx,
// lib/fichier-client.js). Le serveur refait les contrôles (lib/pieces-radar.js :
// JPEG, PNG, WebP ou PDF, 4 Mo au plus).

/// Une pièce prête à partir : `{ nom, dataUrl }` du site.
class PieceChoisie {
  const PieceChoisie(this.nom, this.dataUrl);

  final String nom;
  final String dataUrl;

  Map<String, String> toJson() => {'nom': nom, 'dataUrl': dataUrl};
}

/// PDF de 3 Mo au plus, comme sur le site.
const pdfMaxOctets = 3 * 1024 * 1024;

/// Erreur lisible (« PDF trop lourd… ») à afficher telle quelle.
class PieceRefusee implements Exception {
  const PieceRefusee(this.message);
  final String message;
  @override
  String toString() => message;
}

/// Data URL d'un fichier lu ; [type] est le type MIME.
String dataUrlDe(List<int> octets, String type) =>
    'data:$type;base64,${base64Encode(octets)}';

/// Contrôle et mise en forme d'un PDF choisi.
PieceChoisie piecePdf(String nom, List<int> octets) {
  if (octets.isEmpty) throw const PieceRefusee('Pièce jointe vide.');
  if (octets.length > pdfMaxOctets) {
    throw PieceRefusee('$nom : PDF trop lourd (3 Mo au plus).');
  }
  final propre = nom.trim().isEmpty ? 'document.pdf' : nom.trim();
  return PieceChoisie(propre, dataUrlDe(octets, 'application/pdf'));
}

/// « Joindre une photo ou un PDF » : choix, puis lecture du fichier. Nul si
/// la personne renonce. Remplacé dans les tests (aucun sélecteur ouvert).
final choisirPieceProvider =
    Provider<Future<PieceChoisie?> Function(BuildContext context)>(
        (ref) => choisirPiece);

Future<PieceChoisie?> choisirPiece(BuildContext context) async {
  final choix = await showModalBottomSheet<String>(
    context: context,
    shape: const RoundedRectangleBorder(),
    builder: (ctx) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          ListTile(
            leading: const Icon(Icons.photo_outlined),
            title: const Text('Une photo'),
            onTap: () => Navigator.of(ctx).pop('photo'),
          ),
          ListTile(
            leading: const Icon(Icons.picture_as_pdf_outlined),
            title: const Text('Un PDF'),
            onTap: () => Navigator.of(ctx).pop('pdf'),
          ),
        ],
      ),
    ),
  );
  if (choix == 'photo') {
    final photo = await ImagePicker().pickImage(
        source: ImageSource.gallery,
        maxWidth: 2000,
        maxHeight: 2000,
        imageQuality: 80);
    if (photo == null) return null;
    final octets = await photo.readAsBytes();
    final nom = photo.name.isEmpty ? 'photo.jpg' : photo.name;
    final type =
        nom.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
    return PieceChoisie(nom, dataUrlDe(octets, type));
  }
  if (choix == 'pdf') {
    final r = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: const ['pdf'],
        withData: true);
    final f = r == null || r.files.isEmpty ? null : r.files.first;
    if (f == null || f.bytes == null) return null;
    return piecePdf(f.name, f.bytes!);
  }
  return null;
}

/// Pièces d'un message (`pieces` : { nom, type, url }), nom non vide.
List<Map<dynamic, dynamic>> piecesDuMessage(Map<dynamic, dynamic> m) =>
    ((m['pieces'] as List?) ?? const [])
        .whereType<Map>()
        .where((p) => '${p['nom'] ?? ''}'.trim().isNotEmpty)
        .toList();

/// Ouvre une pièce par son lien signé (ou une adresse du site) dans le
/// navigateur. Faux si rien n'a pu s'ouvrir.
Future<bool> ouvrirLienPiece(String url) async {
  final uri = Uri.tryParse(
      url.startsWith('/') ? '${KojiWebApiConfig.baseUrl}$url' : url);
  if (uri == null || (uri.scheme != 'https' && uri.scheme != 'http')) {
    return false;
  }
  try {
    return await launchUrl(uri, mode: LaunchMode.externalApplication);
  } catch (_) {
    return false;
  }
}
