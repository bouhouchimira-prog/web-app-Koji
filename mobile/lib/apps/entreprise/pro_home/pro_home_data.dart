import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart' show MediaType;
import 'package:intl/intl.dart';

import 'package:koji/app/koji_web_api_config.dart';
import 'package:koji/app/blocage_start.dart';
import 'package:koji/apps/entreprise/pro_home/radar_carte.dart';
import 'package:koji/core/supabase_config.dart';

/// Data of the Koji Pro home that lives on koji-web rather than in Supabase
/// tables the app already reads: Radar des chantiers (offers, positions,
/// conversation follow-up) and urgent alerts. Called with the pro's Supabase
/// session as a Bearer token, which koji-web verifies against Supabase Auth
/// (lib/server-auth.js) — the same account as on the website.
class ProKojiWebException implements Exception {
  const ProKojiWebException(this.message);
  final String message;

  @override
  String toString() => message;
}

/// Découpe un flux SSE (« event: x\ndata: {...}\n\n ») en événements.
Stream<(String, Map<String, dynamic>)> tramesSse(Stream<String> texte) async* {
  var tampon = '';
  final evenement = RegExp(r'event: (\w+)');
  final donnees = RegExp(r'data: (.+)');
  await for (final morceau in texte) {
    tampon += morceau.replaceAll('\r\n', '\n');
    final trames = tampon.split('\n\n');
    tampon = trames.removeLast();
    for (final trame in trames) {
      final e = evenement.firstMatch(trame)?.group(1);
      final d = donnees.firstMatch(trame)?.group(1);
      if (e == null || d == null) continue;
      try {
        final data = jsonDecode(d);
        if (data is Map) yield (e, Map<String, dynamic>.from(data));
      } on FormatException {
        continue;
      }
    }
  }
}

class ProKojiWebClient {
  ProKojiWebClient({http.Client? httpClient, String? Function()? accessToken})
      : _http = httpClient ?? http.Client(),
        _accessToken = accessToken ??
            (() => SupabaseConfig.client.auth.currentSession?.accessToken);

  final http.Client _http;
  final String? Function() _accessToken;

  Future<dynamic> _send(String method, String path,
      [Map<String, dynamic>? body]) async {
    final token = _accessToken();
    if (token == null || token.isEmpty) {
      throw const ProKojiWebException('Session expirée. Reconnectez-vous.');
    }
    final uri = Uri.parse('${KojiWebApiConfig.baseUrl}$path');
    final headers = {
      'Authorization': 'Bearer $token',
      'Accept': 'application/json',
      if (body != null) 'Content-Type': 'application/json',
    };
    final res = switch (method) {
      'POST' => await _http.post(uri, headers: headers, body: jsonEncode(body)),
      'PATCH' =>
        await _http.patch(uri, headers: headers, body: jsonEncode(body)),
      'PUT' => await _http.put(uri, headers: headers, body: jsonEncode(body)),
      'DELETE' => await _http.delete(uri, headers: headers),
      _ => await _http.get(uri, headers: headers),
    };
    dynamic data;
    try {
      data = res.body.isEmpty ? null : jsonDecode(res.body);
    } on FormatException {
      data = null;
    }
    if (res.statusCode >= 400) {
      // Limite de Start (note v3) : la feuille de blocage s'ouvre.
      signalerBlocage(data);
      final message = data is Map ? data['error']?.toString() : null;
      throw ProKojiWebException(message ?? 'Erreur ${res.statusCode}');
    }
    return data;
  }

  /// Devis guidé (maquette PRO-03.1) : le même moteur que le site
  /// (/api/devis-chat), lu au fil de l'eau. Chaque trame SSE devient un
  /// couple (événement, données) : delta, action, done, error.
  Stream<(String, Map<String, dynamic>)> devisChat(
      Map<String, dynamic> body) async* {
    final token = _accessToken();
    if (token == null || token.isEmpty) {
      throw const ProKojiWebException('Session expirée. Reconnectez-vous.');
    }
    final req = http.Request(
        'POST', Uri.parse('${KojiWebApiConfig.baseUrl}/api/devis-chat'))
      ..headers.addAll({
        'Authorization': 'Bearer $token',
        'Accept': 'text/event-stream',
        'Content-Type': 'application/json',
      })
      ..body = jsonEncode(body);
    final res = await _http.send(req);
    if (res.statusCode >= 400) {
      final texte = await res.stream.bytesToString();
      String? message;
      try {
        final data = jsonDecode(texte);
        message = data is Map ? data['error']?.toString() : null;
      } on FormatException {
        message = null;
      }
      throw ProKojiWebException(message ?? 'Erreur ${res.statusCode}');
    }
    yield* tramesSse(res.stream.transform(utf8.decoder));
  }

  /// Envoyer le devis (maquette PRO-03.2) : e-mail avec le PDF du serveur,
  /// devis marqué « Envoyé ». Le lien de signature, l'identifiant et le mot
  /// de passe sont créés par le serveur (comme pour un devis du site) et
  /// rendus une seule fois dans `signature` (voir AccesSignatureEnvoye).
  Future<Map<String, dynamic>> envoyerDevisApp(Map<String, dynamic> body) async {
    final data = await _send('POST', '/api/quotes/envoi-app', body);
    return data is Map ? Map<String, dynamic>.from(data) : {};
  }

  /// Faire signer sur place (maquette PRO-03.7) : signature du client,
  /// cases cochées horodatées, exemplaire par e-mail avec le PDF signé
  /// fabriqué et conservé par le serveur (l'app n'envoie plus de PDF).
  Future<Map<String, dynamic>> signerDevisApp(Map<String, dynamic> body) async {
    final data = await _send('POST', '/api/quotes/signer-app', body);
    return data is Map ? Map<String, dynamic>.from(data) : {};
  }

  /// Relance automatique des devis sans réponse à J+7 (PRO-03.3, audit
  /// signature n° 12) : même réglage du compte que le suivi du site
  /// (GET / POST /api/relances, type « devis », lib/relances-devis.js).
  Future<bool> relanceAutoDevis() async {
    final data = await _send('GET', '/api/relances');
    return data is Map && data['devis'] == true;
  }

  Future<bool> changerRelanceAutoDevis(bool actif) async {
    final data = await _send('POST', '/api/relances', {'type': 'devis', 'actif': actif});
    return data is Map && data['devis'] == true;
  }

  /// Facture d'acompte (maquette PRO-03.4) : création en brouillon depuis
  /// le devis signé, puis envoi par e-mail avec le PDF (la facture est émise).
  Future<Map<String, dynamic>> creerFacture(Map<String, dynamic> body) async {
    final data = await _send('POST', '/api/invoices', body);
    final f = data is Map ? data['invoice'] : null;
    return f is Map ? Map<String, dynamic>.from(f) : {};
  }

  Future<Map<String, dynamic>> envoyerFacture(String id, {required bool email, String to = '', String message = ''}) async {
    final data = await _send('PATCH', '/api/invoices', {'id': id, 'action': 'send', 'email': email, 'to': to, 'message': message});
    final f = data is Map ? data['invoice'] : null;
    return f is Map ? Map<String, dynamic>.from(f) : {};
  }

  /// Zone de travail renvoyée avec la dernière liste d'offres (carte).
  RadarZone? zone;

  /// Solde de jetons renvoyé avec la liste (`{ solde, reserves }`, maquette
  /// PRO-04 : « 12 jetons disponibles · 3 réservés »), null s'il manque.
  Map<String, dynamic>? jetons;

  /// Alerte « Me prévenir » enregistrée (`{ distanceMax, metiers }`), null
  /// sans alerte (lib/radar-filtres.js, normaliserAlerte).
  Map<String, dynamic>? alerte;

  /// Accès avant l'ouverture publique (lib/radar-ouverture.js) :
  /// `{ ouvert, acces, anticipe, le }`, null avec un ancien site.
  Map<String, dynamic>? ouverture;

  Future<List<Map<String, dynamic>>> offres() async {
    final data = await _send('GET', '/api/marketplace/offres');
    zone = RadarZone.fromJson(data is Map ? data['zone'] : null);
    jetons = data is Map && data['jetons'] is Map ? Map<String, dynamic>.from(data['jetons'] as Map) : null;
    alerte = data is Map && data['alerte'] is Map ? Map<String, dynamic>.from(data['alerte'] as Map) : null;
    ouverture = data is Map && data['ouverture'] is Map ? Map<String, dynamic>.from(data['ouverture'] as Map) : null;
    return _list(data, 'offres');
  }

  /// « Me prévenir des nouveaux chantiers comme ceux-ci » (PATCH
  /// /api/marketplace/offres, comme le site) : distance et métiers gardés
  /// pour l'alerte « nouveau chantier ». [nouvelle] nulle : alerte retirée.
  /// Renvoie l'alerte gardée par le site (null si rien à garder).
  Future<Map<String, dynamic>?> enregistrerAlerte(Map<String, dynamic>? nouvelle) async {
    final data = await _send('PATCH', '/api/marketplace/offres', {'alerte': nouvelle});
    final a = data is Map ? data['alerte'] : null;
    alerte = a is Map ? Map<String, dynamic>.from(a) : null;
    return alerte;
  }

  Future<bool> estPositionne(String offreId) async {
    final data =
        await _send('GET', '/api/marketplace/offres/$offreId/positionner');
    if (data is! Map) return false;
    final positionnement = data['positionnement'];
    return data['positionnee'] == true ||
        (positionnement is Map && positionnement['status'] == 'Active');
  }

  Future<void> positionner(String offreId) =>
      _send('POST', '/api/marketplace/offres/$offreId/positionner', const {});

  // ---- Avenants (PRO-05) ----------------------------------------------------

  Future<List<Map<String, dynamic>>> tousAvenants() => liste('/api/avenants', 'avenants');

  /// Koji prépare l'avenant depuis les notes de chantier (prix du devis ou
  /// de la bibliothèque, jamais inventés).
  Future<Map<String, dynamic>> preparerAvenant(String quoteId, String notes) async {
    final data = await _send('POST', '/api/avenants/preparer', {'quoteId': quoteId, 'notes': notes});
    return data is Map ? Map<String, dynamic>.from(data) : {};
  }

  Future<Map<String, dynamic>> creerAvenant(Map<String, dynamic> body) async {
    final data = await _send('POST', '/api/avenants', body);
    final a = data is Map ? data['avenant'] : null;
    return a is Map ? Map<String, dynamic>.from(a) : {};
  }

  /// Envoi pour signature en ligne (lien unique, e-mail avec le PDF).
  Future<Map<String, dynamic>> envoyerAvenant(String id, {bool email = true}) async {
    final data = await _send('PATCH', '/api/avenants', {'id': id, 'action': 'send', 'email': email});
    final a = data is Map ? data['avenant'] : null;
    return a is Map ? Map<String, dynamic>.from(a) : {};
  }

  // ---- Radar, fiche et positions (PRO-04) ---------------------------------

  /// Fiche d'un chantier : projet, votre prix, jetons, places, créneaux
  /// tirés du calendrier, message proposé, points à vérifier.
  Future<Map<String, dynamic>> offreDetail(String offreId) async {
    final data = await _send('GET', '/api/marketplace/offres/$offreId');
    final o = data is Map ? data['offre'] : null;
    return o is Map ? Map<String, dynamic>.from(o) : {};
  }

  /// Se positionner : message, créneaux de visite, devis estimatif joint ;
  /// les jetons sont réservés (débités seulement au rendez-vous confirmé).
  /// Enchère (chantier de plus de 60 000 €) : [mise] en jetons.
  Future<void> positionnerAvec(String offreId, {required String message, required List<String> creneaux, bool joindreDevis = false, int? mise}) =>
      _send('POST', '/api/marketplace/offres/$offreId/positionner', {'message': message, 'creneaux': creneaux, 'joindreDevis': joindreDevis, if (mise != null) 'mise': mise});

  Future<void> retirerPosition(String offreId) => _send('DELETE', '/api/marketplace/offres/$offreId/positionner');

  /// « Demander l'accès aux photos » du client (fil du Radar).
  Future<void> demanderPhotos(String offreId) => _send('POST', '/api/marketplace/offres/$offreId/messages', {'kind': 'photo_request'});

  Future<void> masquerOffre(String offreId, String raison) => _send('POST', '/api/marketplace/offres/$offreId/masquer', {'raison': raison});

  Future<Map<String, dynamic>> mesPositions() async {
    final data = await _send('GET', '/api/marketplace/positions');
    return data is Map ? Map<String, dynamic>.from(data) : {};
  }

  Future<List<Map<String, dynamic>>> messages(String offreId) async => _list(
      await _send('GET', '/api/marketplace/offres/$offreId/messages'),
      'messages');

  Future<List<Map<String, dynamic>>> alertesUrgentes() async =>
      _list(await _send('GET', '/api/urgent-alerts'), 'alerts');

  // ---- Démarrage guidé (PRO-01.1) : mêmes routes que le site ----------

  /// Profil au format du site : business, professions, logoUrl.
  Future<Map<String, dynamic>> profil() async {
    final data = await _send('GET', '/api/auth/profile');
    final user = data is Map ? data['user'] : null;
    if (user is! Map) throw const ProKojiWebException('Profil introuvable.');
    return Map<String, dynamic>.from(user);
  }

  Future<Map<String, dynamic>> majProfil(Map<String, dynamic> body) async {
    final data = await _send('PATCH', '/api/auth/profile', body);
    final user = data is Map ? data['user'] : null;
    return user is Map ? Map<String, dynamic>.from(user) : await profil();
  }

  /// Fiche de l'annuaire des entreprises, sans rien enregistrer.
  Future<Map<String, dynamic>> ficheSiren(String siren) async {
    final data = await _send('GET',
        '/api/entreprise/fiche-siren?siren=${Uri.encodeQueryComponent(siren)}');
    final fiche = data is Map ? data['fiche'] : null;
    if (fiche is! Map) {
      throw const ProKojiWebException(
          "Aucune entreprise trouvée pour ce SIREN dans l'annuaire.");
    }
    return Map<String, dynamic>.from(fiche);
  }

  /// Taux horaires par métier (€ HT/h).
  Future<Map<String, num>> tauxMetiers() async =>
      _taux(await _send('GET', '/api/entreprise/taux'));

  Future<Map<String, num>> enregistrerTaux(Map<String, num?> taux) async =>
      _taux(await _send('PUT', '/api/entreprise/taux', {'taux': taux, 'valider': taux.keys.toList()}));

  static Map<String, num> _taux(dynamic data) {
    final taux = data is Map ? data['taux'] : null;
    if (taux is! Map) return const {};
    return {
      for (final e in taux.entries)
        if (e.value is num) '${e.key}': e.value as num,
    };
  }

  // ---- Lancer le chantier (PRO-02.1) -------------------------------------

  /// Crée (sans id) ou met à jour une tâche du chantier.
  Future<Map<String, dynamic>> enregistrerTache(Map<String, dynamic> tache,
      {String? id}) async {
    final data = id == null
        ? await _send('POST', '/api/tasks', tache)
        : await _send('PATCH', '/api/tasks', {'id': id, ...tache});
    final task = data is Map ? data['task'] : null;
    return task is Map ? Map<String, dynamic>.from(task) : {...tache};
  }

  /// « Marquer fait » / « Rouvrir » une tâche (même action que le site).
  Future<Map<String, dynamic>> basculerTache(String id) async {
    final data =
        await _send('PATCH', '/api/tasks', {'id': id, 'action': 'toggle'});
    final task = data is Map ? data['task'] : null;
    return task is Map ? Map<String, dynamic>.from(task) : {'id': id};
  }

  /// Photos avant / après / pendant du chantier (PRO-02.2).
  Future<
      List<
          Map<String,
              dynamic>>> photosChantier(String projectId) async => _list(
      await _send('GET',
          '/api/chantier-photos?projectId=${Uri.encodeQueryComponent(projectId)}'),
      'photos');

  /// Envoie une photo prise dans l'app ; le serveur pose date, heure et
  /// auteur (non modifiables).
  Future<Map<String, dynamic>> envoyerPhoto({
    required String projectId,
    required String lot,
    required String phase,
    required List<int> octets,
    String type = 'image/jpeg',
    String reserveId = '',
  }) async {
    final token = _accessToken();
    if (token == null || token.isEmpty) {
      throw const ProKojiWebException('Session expirée. Reconnectez-vous.');
    }
    final requete = http.MultipartRequest(
        'POST', Uri.parse('${KojiWebApiConfig.baseUrl}/api/chantier-photos'))
      ..headers['Authorization'] = 'Bearer $token'
      ..fields['projectId'] = projectId
      ..fields['lot'] = lot
      ..fields['phase'] = phase
      ..fields['reserveId'] = reserveId
      ..files.add(http.MultipartFile.fromBytes('file', octets,
          filename: 'photo.${type == 'image/png' ? 'png' : 'jpg'}',
          contentType: MediaType.parse(type)));
    final reponse = await http.Response.fromStream(await _http.send(requete));
    dynamic data;
    try {
      data = jsonDecode(reponse.body);
    } on FormatException {
      data = null;
    }
    if (reponse.statusCode >= 400) {
      throw ProKojiWebException(
          (data is Map ? data['error']?.toString() : null) ??
              'Erreur ${reponse.statusCode}');
    }
    final photo = data is Map ? data['photo'] : null;
    return photo is Map ? Map<String, dynamic>.from(photo) : {};
  }

  // ---- Mode visite (PRO-03.8) -------------------------------------------

  /// Envoie la visite telle qu'elle est sur le téléphone (même id à chaque
  /// envoi) ; le serveur contrôle l'heure du téléphone.
  Future<Map<String, dynamic>> enregistrerVisite(Map<String, dynamic> visite) async {
    final data = await _send('POST', '/api/visites', {'visite': visite, 'envoyeLe': DateTime.now().toUtc().toIso8601String()});
    return data is Map ? Map<String, dynamic>.from(data) : {};
  }

  Future<void> envoyerPhotoVisite({
    required String visiteId,
    required String photoId,
    required String pieceId,
    required List<int> octets,
    String pointId = '',
    String prisLe = '',
  }) async {
    final token = _accessToken();
    if (token == null || token.isEmpty) {
      throw const ProKojiWebException('Session expirée. Reconnectez-vous.');
    }
    final requete = http.MultipartRequest('POST', Uri.parse('${KojiWebApiConfig.baseUrl}/api/visites/photos'))
      ..headers['Authorization'] = 'Bearer $token'
      ..fields['visiteId'] = visiteId
      ..fields['photoId'] = photoId
      ..fields['pieceId'] = pieceId
      ..fields['pointId'] = pointId
      ..fields['prisLe'] = prisLe
      ..files.add(http.MultipartFile.fromBytes('file', octets, filename: 'photo.jpg', contentType: MediaType.parse('image/jpeg')));
    final reponse = await http.Response.fromStream(await _http.send(requete));
    if (reponse.statusCode >= 400) {
      dynamic data;
      try {
        data = jsonDecode(reponse.body);
      } on FormatException {
        data = null;
      }
      throw ProKojiWebException((data is Map ? data['error']?.toString() : null) ?? 'Erreur ${reponse.statusCode}');
    }
  }

  /// Résumé au client et rappel « envoyer le devis » la veille au soir.
  Future<Map<String, dynamic>> resumeVisite(String id, {required String message, required String devisPromis, String email = '', bool envoyer = true}) async {
    final data = await _send('POST', '/api/visites', {'action': 'resume', 'id': id, 'message': message, 'devisPromis': devisPromis, 'email': email, 'envoyer': envoyer});
    return data is Map ? Map<String, dynamic>.from(data) : {};
  }

  Future<void> lierVisite(String id, String quoteId) => _send('POST', '/api/visites', {'action': 'lier', 'id': id, 'quoteId': quoteId});

  /// Rendez-vous à venir (calendrier partagé site / app), pour préparer
  /// une visite.
  Future<List<Map<String, dynamic>>> rendezVousAVenir() async {
    final tous = await liste('/api/calendar-events', 'calendarEvents');
    final maintenant = DateTime.now().toUtc().subtract(const Duration(hours: 2));
    return tous
        .where((e) => (DateTime.tryParse('${e['startAt'] ?? ''}')?.isAfter(maintenant) ?? false))
        .take(20)
        .toList();
  }

  // ---- Réserves (PRO-02.3) ---------------------------------------------

  Future<List<Map<String, dynamic>>> reserves(String projectId) async => _list(
      await _send('GET',
          '/api/reserves?projectId=${Uri.encodeQueryComponent(projectId)}'),
      'reserves');

  Future<Map<String, dynamic>> creerReserve(
      Map<String, dynamic> reserve) async {
    final data = await _send('POST', '/api/reserves', reserve);
    final r = data is Map ? data['reserve'] : null;
    return r is Map ? Map<String, dynamic>.from(r) : {};
  }

  /// action : faite | valider | refuser | attribuer.
  Future<Map<String, dynamic>> actionReserve(String id, String action,
      [Map<String, dynamic> extra = const {}]) async {
    final data = await _send(
        'PATCH', '/api/reserves', {'id': id, 'action': action, ...extra});
    final r = data is Map ? data['reserve'] : null;
    return r is Map ? Map<String, dynamic>.from(r) : {};
  }

  /// Clôture du chantier (PRO-02.4) : PV signé, retenue, avis.
  Future<Map<String, dynamic>?> cloture(String projectId) async {
    final data = await _send('GET',
        '/api/cloture?projectId=${Uri.encodeQueryComponent(projectId)}');
    final c = data is Map ? data['cloture'] : null;
    return c is Map ? Map<String, dynamic>.from(c) : null;
  }

  /// Procès-verbal signé sur place : deux signatures PNG ; le serveur fige
  /// la date, le numéro et les réserves non levées.
  Future<Map<String, dynamic>?> signerPv({
    required String projectId,
    required String signataire,
    required List<int> signatureClient,
    required List<int> signaturePro,
  }) async {
    String png(List<int> o) => 'data:image/png;base64,${base64Encode(o)}';
    final data = await _send('POST', '/api/cloture', {
      'projectId': projectId,
      'signataire': signataire,
      'signatureClient': png(signatureClient),
      'signaturePro': png(signaturePro),
      'source': 'app',
    });
    final c = data is Map ? data['cloture'] : null;
    return c is Map ? Map<String, dynamic>.from(c) : null;
  }

  /// Nouveau chantier (retours du build 64, sprint 2) : créé par le site,
  /// qui range aussi le client dans le carnet de contacts.
  Future<Map<String, dynamic>> creerChantier(Map<String, dynamic> corps) async {
    final data = await _send('POST', '/api/projects', corps);
    final p = data is Map ? data['project'] : null;
    if (p is! Map) {
      throw const ProKojiWebException("Le chantier n'a pas pu être créé.");
    }
    return Map<String, dynamic>.from(p);
  }

  /// action : retenue (taux 0 | 5) | rappel | avis (programme).
  Future<Map<String, dynamic>?> majCloture(String projectId, String action,
      [Map<String, dynamic> extra = const {}]) async {
    final data = await _send('PATCH', '/api/cloture',
        {'projectId': projectId, 'action': action, ...extra});
    final c = data is Map ? data['cloture'] : null;
    return c is Map ? Map<String, dynamic>.from(c) : null;
  }

  /// Dossier de fin de chantier (PRO-02.5) : { dossier, decennale }.
  Future<Map<String, dynamic>> dossierFin(String projectId) async {
    final data = await _send('GET',
        '/api/dossier-fin?projectId=${Uri.encodeQueryComponent(projectId)}');
    return data is Map ? Map<String, dynamic>.from(data) : {};
  }

  /// Envoie le dossier au client (e-mail avec le PDF, la facture de solde
  /// et les notices ; visible dans Koji Client).
  Future<Map<String, dynamic>?> envoyerDossier(String projectId) async {
    final data = await _send(
        'POST', '/api/dossier-fin', {'projectId': projectId, 'action': 'envoyer'});
    final c = data is Map ? data['cloture'] : null;
    return c is Map ? Map<String, dynamic>.from(c) : null;
  }

  /// Ajoute une pièce au dossier (kind : notice | plan), ici une photo.
  Future<void> ajouterPieceDossier({
    required String projectId,
    required String kind,
    required List<int> octets,
    String type = 'image/jpeg',
    String titre = '',
  }) async {
    final token = _accessToken();
    if (token == null || token.isEmpty) {
      throw const ProKojiWebException('Session expirée. Reconnectez-vous.');
    }
    final requete = http.MultipartRequest(
        'POST', Uri.parse('${KojiWebApiConfig.baseUrl}/api/dossier-fin'))
      ..headers['Authorization'] = 'Bearer $token'
      ..fields['projectId'] = projectId
      ..fields['kind'] = kind
      ..fields['titre'] = titre
      ..files.add(http.MultipartFile.fromBytes('file', octets,
          filename: 'piece.${type == 'image/png' ? 'png' : 'jpg'}',
          contentType: MediaType.parse(type)));
    final reponse = await http.Response.fromStream(await _http.send(requete));
    if (reponse.statusCode >= 400) {
      dynamic data;
      try {
        data = jsonDecode(reponse.body);
      } on FormatException {
        data = null;
      }
      throw ProKojiWebException(
          (data is Map ? data['error']?.toString() : null) ??
              'Erreur ${reponse.statusCode}');
    }
  }

  /// Relance d'un devis envoyé (PRO-03) : e-mail avec le lien de signature.
  Future<Map<String, dynamic>> relancerDevis(String id, String message) async {
    final data = await _send(
        'PATCH', '/api/quotes', {'id': id, 'action': 'relancer', 'message': message});
    final q = data is Map ? data['quote'] : null;
    return q is Map ? Map<String, dynamic>.from(q) : {};
  }

  /// Duplique un devis expiré ou refusé : nouveau brouillon, nouveau numéro.
  Future<Map<String, dynamic>> dupliquerDevis(Map<String, dynamic> devis) async {
    const champs = ['client', 'clientReference', 'clientEmail', 'clientPhone', 'clientType', 'clientFirstName', 'clientLastName', 'clientCompanyName', 'project', 'projectId', 'projectReference', 'contactId', 'chantierAddress', 'chantierAddressDetails', 'workDescription', 'expectedDuration', 'company', 'rooms', 'items', 'notes', 'surcharges', 'situationFactors', 'vatRate', 'totalHt', 'totalTtc'];
    final data = await _send('POST', '/api/quotes', {
      for (final k in champs)
        if (devis[k] != null) k: devis[k],
      'status': 'Brouillon',
      'quoteDate': DateTime.now().toIso8601String().substring(0, 10),
    });
    final q = data is Map ? data['quote'] : null;
    return q is Map ? Map<String, dynamic>.from(q) : {};
  }

  /// Avis du chantier (PRO-02.6) : { avis, stats, site, accesClient }.
  Future<Map<String, dynamic>> avis(String projectId) async {
    final data = await _send(
        'GET', '/api/avis?projectId=${Uri.encodeQueryComponent(projectId)}');
    return data is Map ? Map<String, dynamic>.from(data) : {};
  }

  /// action : demander | repondre (texte) | realisation (titre, texte).
  Future<Map<String, dynamic>> actionAvis(String projectId, String action,
      [Map<String, dynamic> extra = const {}]) async {
    final data = await _send('POST', '/api/avis',
        {'projectId': projectId, 'action': action, ...extra});
    return data is Map ? Map<String, dynamic>.from(data) : {};
  }

  Future<List<Map<String, dynamic>>> avenants(String quoteId) async => _list(
      await _send('GET',
          '/api/avenants?quoteId=${Uri.encodeQueryComponent(quoteId)}'),
      'avenants');

  /// Fiche d'un chantier en une seule requête (KPRO-47) : le site lit ses
  /// données une fois au lieu de neuf. Réponse déjà filtrée sur le chantier.
  Future<Map<String, dynamic>> ficheChantier(String projectId) async {
    final data = await _send('GET',
        '/api/fiche-chantier?projectId=${Uri.encodeQueryComponent(projectId)}');
    return data is Map ? Map<String, dynamic>.from(data) : const {};
  }

  /// Accès Koji Client du chantier (null s'il n'existe pas encore).
  Future<Map<String, dynamic>?> accesClient(String projectId) async {
    final data = await _send('GET',
        '/api/client-portal-info?projectId=${Uri.encodeQueryComponent(projectId)}');
    final access = data is Map ? data['access'] : null;
    return access is Map ? Map<String, dynamic>.from(access) : null;
  }

  Future<void> activerSuiviClient(
          String projectId, String email, String phone) =>
      _send('POST', '/api/client-portal-info',
          {'projectId': projectId, 'email': email, 'phone': phone});

  /// Any list route of the site (factures, devis, chantiers, dépenses).
  Future<List<Map<String, dynamic>>> liste(String path, String key) async =>
      _list(await _send('GET', path), key);

  static List<Map<String, dynamic>> _list(dynamic data, String key) {
    final raw = data is Map ? data[key] : null;
    if (raw is! List) return const [];
    return raw
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
  }
}

/// Where a position stands, read from the offer's conversation (same rules
/// as the website's home).
class RadarSuivi {
  const RadarSuivi({this.clientARepondu = false, this.visite, this.visiteLe});

  final bool clientARepondu;

  /// 'confirmee' | 'proposee' | 'refusee', or null when no visit was proposed.
  final String? visite;
  final DateTime? visiteLe;

  factory RadarSuivi.depuisMessages(List<Map<String, dynamic>> fil) {
    if (fil.isEmpty) return const RadarSuivi();
    final dernier = fil.last;
    final propositions = fil
        .where((m) => m['kind'] == 'rdv_proposal' && m['rdvDate'] != null)
        .toList();
    final proposition = propositions.isEmpty ? null : propositions.last;
    Map<String, dynamic>? reponse;
    if (proposition != null) {
      for (final m in fil) {
        if (m['kind'] == 'rdv_response' &&
            m['respondsToId'] == proposition['id']) {
          reponse = m;
          break;
        }
      }
    }
    final statut = reponse?['rdvStatus'];
    return RadarSuivi(
      clientARepondu: dernier['senderType'] == 'particulier' &&
          (dernier['kind'] ?? 'text') == 'text',
      visite: proposition == null
          ? null
          : statut == 'accepted'
              ? 'confirmee'
              : statut == 'declined'
                  ? 'refusee'
                  : 'proposee',
      visiteLe:
          DateTime.tryParse('${proposition?['rdvDate'] ?? ''}')?.toLocal(),
    );
  }
}

class RadarOffre {
  const RadarOffre({required this.data, this.prise = false, this.suivi});

  final Map<String, dynamic> data;
  final bool prise;
  final RadarSuivi? suivi;

  String get id => '${data['id']}';
  String get description => (data['description'] ?? '').toString();
  String get metier => (data['metier'] ?? '').toString().trim();
  String get adresse => (data['address'] ?? '').toString();
  int get photos => (data['photosCount'] as num?)?.toInt() ?? 0;

  /// Budget facultatif du client (maquette PRO-13.5), tel qu'il l'a donné ;
  /// "" sans budget. Ne change aucun calcul.
  String get budget => (data['budget'] ?? '').toString().trim();

  /// Demande publiée avec la ville seule : l'adresse exacte arrive à la
  /// confirmation de la visite.
  bool get adresseApresVisite => data['adresseApresVisite'] == true;

  /// Jetons et places (maquette PRO-04), calculés par le site.
  int get jetons => (data['jetons'] as num?)?.toInt() ?? 0;
  Map get _places => data['places'] is Map ? data['places'] as Map : const {};
  int get placesPrises => (_places['prises'] as num?)?.toInt() ?? 0;
  int get placesMax => (_places['max'] as num?)?.toInt() ?? 3;
  bool get complet => _places['complet'] == true;
  double? get distanceKm => (data['distanceKm'] as num?)?.toDouble();
  Map<String, dynamic>? get maPosition => data['maPosition'] is Map ? Map<String, dynamic>.from(data['maPosition'] as Map) : null;
  int? get delaiJours => (data['delaiEstimeJours'] as num?)?.toInt();
  DateTime? get publieeLe =>
      DateTime.tryParse('${data['createdAt'] ?? ''}')?.toLocal();

  /// Prix recommandé calculé par le site avec la bibliothèque et le taux de
  /// l'entreprise (lib/prix-recommande.js) : TTC arrondi à la centaine, null
  /// quand aucun poste n'a pu être chiffré. Jamais montré au particulier.
  Map<String, dynamic>? get _prix => data['prixRecommande'] is Map
      ? Map<String, dynamic>.from(data['prixRecommande'] as Map)
      : null;
  int? get prixTtc => (_prix?['ttc'] as num?)?.round();
  int get prixManquants => (_prix?['manquants'] as num?)?.toInt() ?? 0;
  int get prixPostes => (_prix?['postes'] as num?)?.toInt() ?? 0;
  bool get tauxManquant => _prix?['tauxManquant'] == true;

  /// Prix calculé sur une partie des postes seulement.
  bool get prixPartiel => prixTtc != null && prixManquants > 0;

  /// Centre de la maille de ~2 km du chantier (jamais l'adresse), null sans
  /// géocodage : le chantier reste dans la liste, pas sur la carte.
  ({double lat, double lon})? get position {
    final p = data['position'];
    if (p is! Map) return null;
    final lat = (p['lat'] as num?)?.toDouble();
    final lon = (p['lon'] as num?)?.toDouble();
    if (lat == null || lon == null) return null;
    return (lat: lat, lon: lon);
  }
}

final _euro =
    NumberFormat.currency(locale: 'fr_FR', symbol: '€', decimalDigits: 0);

/// « 6 000 € » ou « À chiffrer » (même texte que le site).
String prixCourt(RadarOffre offre) =>
    offre.prixTtc == null ? 'À chiffrer' : _euro.format(offre.prixTtc);

/// Ce qui a servi au calcul et ce qui manque (lib/radar-display.js::notePrix).
String notePrix(RadarOffre offre) {
  final postes = offre.prixPostes;
  if (postes == 0) return '';
  final n = offre.prixManquants;
  if (n > 0 && offre.tauxManquant) {
    return "Renseignez votre taux de main-d'œuvre (Bibliothèque › Mes prix) : "
        'sans lui, Koji ne chiffre pas les ouvrages au temps.';
  }
  if (offre.prixTtc == null) {
    return "Aucun poste de ce chantier n'a de prix dans votre bibliothèque : "
        "Koji n'invente pas de montant.";
  }
  if (n > 0) {
    return '$n poste${n > 1 ? 's' : ''} sur $postes sans prix dans votre '
        "bibliothèque : ${n > 1 ? 'ils ne sont pas comptés' : "il n'est pas compté"}.";
  }
  return 'Calculé avec vos prix sur $postes poste${postes > 1 ? 's' : ''}, '
      'TTC arrondi à la centaine.';
}

/// Tri « Prix recommandé, du plus haut » ; sans prix en dernier, puis le
/// plus récent.
int comparerPrix(RadarOffre a, RadarOffre b) {
  final prix = (b.prixTtc ?? 0).compareTo(a.prixTtc ?? 0);
  if (prix != 0) return prix;
  return (b.publieeLe ?? DateTime(0)).compareTo(a.publieeLe ?? DateTime(0));
}

final proKojiWebProvider =
    Provider<ProKojiWebClient>((ref) => ProKojiWebClient());

/// Offers of the pro's zone and trades, with their position status and, for
/// taken ones, the conversation follow-up. A single unreadable offer does not
/// fail the list.
final proRadarProvider =
    FutureProvider.autoDispose<List<RadarOffre>>((ref) async {
  final api = ref.watch(proKojiWebProvider);
  final offres = await api.offres();
  return Future.wait(offres.map((data) async {
    final id = '${data['id']}';
    // Position calculée par le site (PRO-04) ; sinon l'ancien appel.
    final mp = data['maPosition'];
    final prise = data.containsKey('maPosition')
        ? mp is Map && mp['termine'] != true
        : await api.estPositionne(id).catchError((_) => false);
    if (!prise) return RadarOffre(data: data);
    final suivi = await api
        .messages(id)
        .then(RadarSuivi.depuisMessages)
        .catchError((_) => const RadarSuivi());
    return RadarOffre(data: data, prise: true, suivi: suivi);
  }));
});

/// Zone de travail de l'entreprise, lue avec les offres (centre et légende
/// de la carte du Radar).
final proRadarZoneProvider = Provider.autoDispose<RadarZone?>((ref) {
  ref.watch(proRadarProvider);
  return ref.watch(proKojiWebProvider).zone;
});

/// Urgent alerts raised by clients or workers on the pro's chantiers. Empty on
/// error: the home must still open when koji-web is unreachable.
final proUrgentAlertsProvider =
    FutureProvider.autoDispose<List<Map<String, dynamic>>>((ref) async {
  try {
    return await ref.watch(proKojiWebProvider).alertesUrgentes();
  } catch (_) {
    return const [];
  }
});

/// Données des chiffres du mois (PRO-01.2), lues sur le site comme la page
/// Factures : factures, devis, chantiers et dépenses de l'entreprise.
class ChiffresSource {
  const ChiffresSource({
    this.invoices = const [],
    this.quotes = const [],
    this.projects = const [],
    this.expenses = const [],
  });
  final List<Map<String, dynamic>> invoices;
  final List<Map<String, dynamic>> quotes;
  final List<Map<String, dynamic>> projects;
  final List<Map<String, dynamic>> expenses;
}

final proChiffresSourceProvider =
    FutureProvider.autoDispose<ChiffresSource>((ref) async {
  final api = ref.watch(proKojiWebProvider);
  Future<List<Map<String, dynamic>>> lire(String path, String key) =>
      api.liste(path, key).catchError((_) => <Map<String, dynamic>>[]);
  final r = await Future.wait([
    api.liste('/api/invoices', 'invoices'),
    lire('/api/quotes', 'quotes'),
    lire('/api/projects', 'projects'),
    lire('/api/expenses', 'expenses'),
  ]);
  return ChiffresSource(
      invoices: r[0], quotes: r[1], projects: r[2], expenses: r[3]);
});

/// Factures envoyées, échues et pas encore payées (mêmes règles que
/// l'« À traiter » du site). Lues sur le site : c'est là que vivent les
/// factures depuis le passage de Factures sur l'API (a2de5f5). Vide en cas
/// d'erreur : l'accueil doit s'ouvrir même sans réseau.
final proOverdueInvoicesProvider =
    FutureProvider.autoDispose<List<Map<String, dynamic>>>((ref) async {
  try {
    final source = await ref.watch(proChiffresSourceProvider.future);
    final now = DateTime.now();
    final today =
        '${now.year}-${now.month.toString().padLeft(2, '0')}-${now.day.toString().padLeft(2, '0')}';
    return source.invoices.where((f) {
      final echeance = '${f['dueDate'] ?? ''}';
      return f['kind'] != 'avoir' &&
          f['archived'] != true &&
          (f['status'] == 'Emise' || f['status'] == 'Partielle') &&
          echeance.length >= 10 &&
          echeance.substring(0, 10).compareTo(today) < 0;
    }).toList();
  } catch (_) {
    return const [];
  }
});
