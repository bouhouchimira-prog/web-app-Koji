import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:http/http.dart' as http;

/// A geocoded chantier address — mirrors what koji-web's
/// geocodeAddressText()/RadarAddressAutocomplete produce from the BAN
/// (Base Adresse Nationale) API: ville/code postal/lat/lon are needed for
/// geographic matching with entreprises (see app/api/chantier-offres).
class MarketplaceAddress {
  const MarketplaceAddress({
    required this.address,
    this.city = '',
    this.postalCode = '',
    this.lat,
    this.lon,
  });

  final String address;
  final String city;
  final String postalCode;
  final double? lat;
  final double? lon;

  bool get isEmpty => address.trim().isEmpty;

  /// Ville et code postal à 5 chiffres : assez pour publier une demande
  /// (maquette PRO-13.5, lib/adresse-demande.js du site). La recherche
  /// passe par api-adresse.data.gouv.fr (public, sans session), pas par
  /// KojiWebApiClient.
  bool get lieuValide =>
      city.trim().isNotEmpty && _codePostal.hasMatch(postalCode.trim());

  /// « 75011 Paris 11e Arrondissement », comme le particulier le relit.
  String get villeAffichee =>
      [postalCode.trim(), city.trim()].where((s) => s.isNotEmpty).join(' ');
}

/// Message du site quand la ville ou le code postal manquent.
const messageLieuChantier = 'Indiquez la ville et le code postal du chantier.';

final _codePostal = RegExp(r'^\d{5}$');

/// « Ville du chantier » (maquette PRO-13.5) : la commune seule, cherchée
/// dans la BAN avec `type=municipality`. Le résultat garde la ville, le code
/// postal et le centre de la commune ; `address` reste vide, l'adresse
/// exacte n'est demandée qu'à la confirmation d'une visite.
///
/// Un code postal tapé fait foi (« Paris 75011 » ne devient pas 75001). Sans
/// réseau, ce qui est tapé est gardé tel quel (« 69003 Lyon »), sans
/// coordonnées ; sans code postal, [MarketplaceAddress.lieuValide] est faux.
Future<MarketplaceAddress> geocodeFrenchCity(String text,
    {http.Client? client}) async {
  final saisie = text.replaceAll(RegExp(r'\s+'), ' ').trim();
  if (saisie.isEmpty) return const MarketplaceAddress(address: '');
  final cp = RegExp(r'\b(\d{5})\b').firstMatch(saisie)?.group(1);
  final reste = (cp == null ? saisie : saisie.replaceFirst(cp, ''))
      .replaceAll(RegExp(r'^[\s,–-]+|[\s,–-]+$'), '')
      .trim();
  final tapee = MarketplaceAddress(
    address: '',
    city: cp == null ? '' : reste,
    postalCode: cp ?? '',
  );
  final q = cp == null ? saisie : '$cp $reste'.trim();
  final get = client?.get ?? http.get;
  try {
    final res = await get(Uri.parse(
      'https://api-adresse.data.gouv.fr/search/'
      '?q=${Uri.encodeQueryComponent(q)}&type=municipality&limit=10',
    ));
    if (res.statusCode >= 400) return tapee;
    final data = jsonDecode(res.body) as Map<String, dynamic>;
    final features = (data['features'] as List? ?? const [])
        .whereType<Map<String, dynamic>>()
        .toList();
    Map<String, dynamic>? choisie;
    for (final f in features) {
      final props = f['properties'] as Map<String, dynamic>? ?? const {};
      if (cp == null || props['postcode'] == cp) {
        choisie = f;
        break;
      }
    }
    if (choisie == null) return tapee;
    final props = choisie['properties'] as Map<String, dynamic>;
    final coords = (choisie['geometry'] as Map<String, dynamic>)['coordinates']
        as List;
    final ville = ((props['city'] ?? props['name']) as String?)?.trim() ?? '';
    return MarketplaceAddress(
      address: '',
      city: ville.isEmpty ? tapee.city : ville,
      postalCode: (props['postcode'] as String?) ?? tapee.postalCode,
      lon: (coords[0] as num).toDouble(),
      lat: (coords[1] as num).toDouble(),
    );
  } catch (_) {
    return tapee;
  }
}

/// Recherche de la ville du chantier, remplacée dans les tests (jamais de
/// réseau en test).
final villeChantierGeocodeurProvider =
    Provider<Future<MarketplaceAddress> Function(String)>(
        (ref) => geocodeFrenchCity);

/// Budget facultatif tel que donné, ou "" (rien, ou « je préfère ne pas le
/// dire ») — même règle que budgetDonne() du site.
String budgetDonne(dynamic valeur) {
  final b = (valeur is String ? valeur : '')
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim();
  if (b.isEmpty ||
      RegExp(r'ne pas (le )?dire|pas de budget|je ne sais pas',
              caseSensitive: false)
          .hasMatch(b)) {
    return '';
  }
  return b.length > 60 ? b.substring(0, 60) : b;
}

/// L'adresse exacte manque-t-elle (demande publiée avec la ville seule) ?
/// Même règle que adresseExacteManquante() du site.
bool adresseExacteManquante(Map<dynamic, dynamic>? offre) {
  String t(dynamic v) =>
      (v is String ? v : '').replaceAll(RegExp(r'\s+'), ' ').trim();
  final a = t(offre?['address']);
  if (a.isEmpty) return true;
  final ville = t(offre?['city']);
  final villeCp = [t(offre?['postalCode']), ville]
      .where((s) => s.isNotEmpty)
      .join(' ');
  return a == villeCp || (ville.isNotEmpty && a == ville);
}
