import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart' show MediaType;

import 'koji_web_api_config.dart';

/// Single shared instance for the app's lifetime (keeps the cached session
/// cookie in memory instead of hitting secure storage on every call).
final kojiWebApiClientProvider = Provider<KojiWebApiClient>((ref) {
  final client = KojiWebApiClient();
  ref.onDispose(client.dispose);
  return client;
});

/// One SSE event from a koji-web streaming endpoint (e.g. /api/radar-chat):
/// `event: <name>\ndata: <json>\n\n`.
class SseEvent {
  const SseEvent(this.event, this.data);
  final String event;
  final Map<String, dynamic> data;
}

/// Échéance d'un jeton de session du site (`koji_portal_session`) : le site
/// l'émet en base64url de `idCompte.échéanceEnMs.signature`, ou depuis le
/// lot E `idCompte.échéanceEnMs.version.session.signature`
/// (lib/portal-session.js). Null si le jeton est absent ou illisible ; seul
/// le site décide de sa validité, ceci sert à le renouveler à temps.
DateTime? echeanceJetonPortail(String? jeton) {
  if (jeton == null || jeton.isEmpty) return null;
  try {
    final texte = utf8.decode(base64Url.decode(base64Url.normalize(jeton)));
    final parties = texte.split('.');
    if (parties.length != 3 && parties.length != 5) return null;
    final ms = int.tryParse(parties[1]);
    return ms == null ? null : DateTime.fromMillisecondsSinceEpoch(ms, isUtc: true);
  } catch (_) {
    return null;
  }
}

/// Thrown for any non-2xx response, carrying the server's own error message
/// when the body was JSON `{ error: "..." }` (koji-web's convention, see
/// lib/http.js's `badRequest`).
/// Envoi refusé parce que trop lourd (413, limite de corps de l'hébergeur,
/// ~4,5 Mo) : le plus souvent des photos (lot du 5 déc., audit A6).
const String messageEnvoiTropLourd =
    'Envoi trop lourd : retirez une photo ou deux, puis réessayez.';

/// Message d'une réponse en erreur : celui du site (`{ error }`), sinon un
/// texte clair ; jamais « Erreur serveur (413). ».
String messageErreurHttp(int statusCode, dynamic decoded) {
  if (decoded is Map && decoded['error'] is String) {
    final message = (decoded['error'] as String).trim();
    if (message.isNotEmpty) return message;
  }
  if (statusCode == 413) return messageEnvoiTropLourd;
  return 'Erreur serveur ($statusCode).';
}

class KojiWebApiException implements Exception {
  KojiWebApiException(this.statusCode, this.message, {this.code = ''});
  final int statusCode;
  final String message;

  /// Code d'erreur donné par le site avec le message (`{ error, code }`),
  /// "" quand il n'y en a pas — par ex. « adresse_requise ».
  final String code;

  @override
  String toString() => message;
}

/// Talks to koji-web's own API routes over HTTPS, using the exact same
/// particulier session cookie (`koji_portal_session`, see
/// lib/session-cookies.js) a browser would carry — koji-web never needs to
/// know the caller is this app rather than a browser. We read the cookie
/// manually from `Set-Cookie` on login (an `httpOnly` cookie still reaches a
/// plain HTTP client; that flag only blocks page JavaScript) and resend it
/// ourselves on every call, since Dart's `http` package has no cookie jar.
class KojiWebApiClient {
  KojiWebApiClient({http.Client? httpClient, FlutterSecureStorage? storage})
    : _http = httpClient ?? http.Client(),
      _storage = storage ?? const FlutterSecureStorage();

  static const _cookieName = 'koji_portal_session';
  static const _storageKey = 'koji_web_portal_cookie';
  static const _accountNameKey = 'koji_web_portal_account_name';
  // Compte de l'app (Supabase) pour lequel la session du site a été ouverte
  // par [sessionDepuisApp] (T-55) : un autre compte qui se connecte sur le
  // même téléphone ne doit jamais hériter de cette session.
  static const _ownerKey = 'koji_web_portal_app_user';

  final http.Client _http;
  final FlutterSecureStorage _storage;
  String? _cachedCookie;
  String? _cachedAccountName;
  String? _cachedOwner;

  Uri _uri(String path, [Map<String, dynamic>? query]) => Uri.parse(
    '${KojiWebApiConfig.baseUrl}$path',
  ).replace(queryParameters: query?.map((k, v) => MapEntry(k, '$v')));

  Future<String?> _cookie() async {
    return _cachedCookie ??= await _storage.read(key: _storageKey);
  }

  Future<Map<String, String>> _headers({bool json = true}) async {
    final cookie = await _cookie();
    return {
      if (json) 'Content-Type': 'application/json',
      if (cookie != null) 'Cookie': '$_cookieName=$cookie',
    };
  }

  /// Extracts just the cookie value from a raw `Set-Cookie` header (ignores
  /// the `HttpOnly`/`Secure`/`SameSite`/`Path`/`Max-Age` attributes, we only
  /// need the value to resend on the next request).
  String? _extractCookie(String? setCookieHeader) {
    if (setCookieHeader == null) return null;
    final match = RegExp(
      '$_cookieName=([^;]+)',
    ).firstMatch(setCookieHeader);
    return match?.group(1);
  }

  bool get isLoggedIn => _cachedCookie != null;

  /// Fin de validité de la session du site, lue dans le jeton
  /// (lib/portal-session.js : base64url de `id.échéanceMs.signature`). Null
  /// si pas de session ou jeton illisible.
  DateTime? get echeanceSession => echeanceJetonPortail(_cachedCookie);

  /// Rouvre la session du site quand il répond 401 (session expirée au bout
  /// de 30 jours, audit du 1er déc. 2026, n° 31) : branché au démarrage de
  /// l'app Koji sur `renouvelerSessionSite` (lien_compte_site.dart). Renvoie
  /// true si une nouvelle session est ouverte ; l'appel est alors rejoué une
  /// fois. Null : un 401 reste une erreur.
  Future<bool> Function()? renouvelerSession;
  Future<bool>? _renouvellementEnCours;

  /// Plusieurs écrans reçoivent 401 en même temps : un seul renouvellement.
  Future<bool> _renouveler() {
    final hook = renouvelerSession;
    if (hook == null) return Future.value(false);
    return _renouvellementEnCours ??= hook()
        .catchError((Object _) => false)
        .whenComplete(() => _renouvellementEnCours = null);
  }

  /// Envoie une requête ; sur 401, renouvelle la session du site puis la
  /// rejoue une seule fois (en-têtes recalculés avec le nouveau cookie).
  Future<R> _avecRenouvellement<R>(
    Future<R> Function() envoyer,
    int Function(R) statut, {
    Future<void> Function(R)? abandonner,
  }) async {
    final premiere = await envoyer();
    if (statut(premiere) != 401 || renouvelerSession == null) return premiere;
    if (!await _renouveler()) return premiere;
    if (abandonner != null) await abandonner(premiere);
    return envoyer();
  }

  /// First name only, for personalizing the radar-chat assistant's greeting
  /// (`prenom`, see lib/radar-chat-prompt.js) — empty when unknown, never
  /// required for the app to function.
  String get accountFirstName =>
      (_cachedAccountName ?? '').trim().split(RegExp(r'\s+')).first;

  /// Call once at app startup (before the router's session guard needs to
  /// know) so `isLoggedIn` reflects a session saved on a previous launch,
  /// not just one obtained during the current one.
  Future<void> restoreSession() async {
    _cachedCookie = await _storage.read(key: _storageKey);
    _cachedAccountName = await _storage.read(key: _accountNameKey);
    _cachedOwner = await _storage.read(key: _ownerKey);
  }

  /// Compte de l'app auquel appartient la session du site en cours, s'il
  /// a été relié par [sessionDepuisApp].
  String? get compteAppRelie => _cachedOwner;

  /// Un seul compte (T-55) : POST /api/auth/particulier-depuis-app avec la
  /// session de l'app. Le site la fait vérifier par Supabase, retrouve ou
  /// crée l'espace Koji de ce compte et ouvre sa session (même cookie que
  /// [login]). [appUserId] = l'identifiant Supabase, gardé pour savoir à qui
  /// appartient la session.
  /// [consentement] : la case des conditions a été cochée (nécessaire
  /// quand l'espace du site est créé, lot E).
  Future<Map<String, dynamic>> sessionDepuisApp({
    required String accessToken,
    required String appUserId,
    bool consentement = false,
    String? versionConditions,
  }) async {
    final res = await _http.post(
      _uri('/api/auth/particulier-depuis-app'),
      headers: {'Content-Type': 'application/json', 'Authorization': 'Bearer $accessToken'},
      // Champ toujours envoyé : son absence désigne, pour le site, une app
      // d'avant le lot E, à qui il ne demande pas l'accord
      // (lib/consentement-inscription.js, appSansChampAccord).
      body: jsonEncode({
        'consentement': consentement,
        if (versionConditions != null) 'version': versionConditions,
      }),
    );
    final body = await _garderSession(res, 'Votre espace Koji ne peut pas être ouvert.');
    _cachedOwner = appUserId;
    await _storage.write(key: _ownerKey, value: appUserId);
    return body;
  }

  void dispose() => _http.close();

  /// POST /api/auth/particulier-login — identifiant can be the particulier's
  /// email or their chantier "portal identifier". Returns the account JSON
  /// on success (`{ kind, account: {...} }`), stores the session cookie.
  Future<Map<String, dynamic>> login({
    required String identifier,
    required String password,
  }) async {
    final res = await _http.post(
      _uri('/api/auth/particulier-login'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({'identifier': identifier, 'password': password}),
    );
    return _garderSession(res, 'Connexion impossible.');
  }

  /// « Retrouver mon projet » (CLI-05), étape 1 : POST
  /// /api/auth/particulier-code. Le site répond toujours la même chose, que
  /// l'adresse existe ou non ; seule une panne réseau ou serveur lève une
  /// erreur.
  Future<void> demanderCodeParticulier(String email) async {
    final res = await _http.post(
      _uri('/api/auth/particulier-code'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({'email': email}),
    );
    if (res.statusCode >= 400) {
      throw KojiWebApiException(res.statusCode, 'Erreur serveur (${res.statusCode}).');
    }
  }

  /// « Recevoir les propositions » (CLI-01, audit messagerie n° 3) : POST
  /// /api/auth/particulier-inscription crée l'espace Koji Client sans mot
  /// de passe s'il n'existe pas, avec l'accord donné à l'écran (jamais
  /// pré-coché). Le code par e-mail ([demanderCodeParticulier]) puis
  /// [connexionParCode] ouvrent ensuite la session. Erreur : le message du
  /// site (prénom, adresse, accord, trop d'essais).
  Future<void> inscriptionParticulier({
    required String email,
    required String prenom,
    String? versionConditions,
  }) async {
    final res = await _http.post(
      _uri('/api/auth/particulier-inscription'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({
        'email': email,
        'prenom': prenom,
        'consentement': true,
        if (versionConditions != null) 'version': versionConditions,
      }),
    );
    if (res.statusCode >= 400) {
      final body = _decodeJson(res.body);
      throw KojiWebApiException(
        res.statusCode,
        (body?['error'] as String?) ?? "L'envoi n'a pas abouti. Réessayez.",
      );
    }
  }

  /// « Mot de passe oublié » d'un compte particulier : POST
  /// /api/auth/forgot-password avec `accountType: "particulier"`, comme la
  /// page /forgot-password?type=particulier du site. Le site répond le même
  /// message neutre, que le compte existe ou non ; l'e-mail envoyé mène à
  /// /set-password sur le site. Seule une panne réseau ou serveur lève une
  /// erreur.
  Future<String> demanderReinitialisationParticulier(String email) async {
    final res = await _http.post(
      _uri('/api/auth/forgot-password'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({'email': email, 'accountType': 'particulier'}),
    );
    if (res.statusCode >= 400) {
      throw KojiWebApiException(res.statusCode, 'Une erreur est survenue. Réessayez.');
    }
    final message = _decodeJson(res.body)?['message'];
    return message is String && message.trim().isNotEmpty
        ? message
        : 'Si ce compte existe, un e-mail a été envoyé.';
  }

  /// Étape 2 : POST /api/auth/particulier-code/verifier. Même réponse et même
  /// cookie `koji_portal_session` que [login], gardés de la même façon.
  Future<Map<String, dynamic>> connexionParCode({
    required String email,
    required String code,
  }) async {
    final res = await _http.post(
      _uri('/api/auth/particulier-code/verifier'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({'email': email, 'code': code}),
    );
    return _garderSession(res, 'Code incorrect ou expiré.');
  }

  /// Réponse d'une connexion (mot de passe ou code) : garde le cookie de
  /// session et le nom du compte, ou lève l'erreur du site.
  Future<Map<String, dynamic>> _garderSession(
    http.Response res,
    String erreurParDefaut,
  ) async {
    final body = _decodeJson(res.body);
    if (res.statusCode >= 400) {
      throw KojiWebApiException(
        res.statusCode,
        (body?['error'] as String?) ?? erreurParDefaut,
        code: body?['code'] is String ? body!['code'] as String : '',
      );
    }
    final cookie = _extractCookie(res.headers['set-cookie']);
    if (cookie == null) {
      throw KojiWebApiException(500, 'Session non reçue, réessayez.');
    }
    _cachedCookie = cookie;
    await _storage.write(key: _storageKey, value: cookie);
    final name = (body?['account'] as Map?)?['name'] as String?;
    if (name != null && name.isNotEmpty) {
      _cachedAccountName = name;
      await _storage.write(key: _accountNameKey, value: name);
    }
    return body!;
  }

  /// Ferme la session du site. [serveur] : le site la révoque aussi (lot E,
  /// audit n° 29) ; avant, l'app l'oubliait seulement sur le téléphone et le
  /// jeton restait valable 30 jours. Jamais bloquant (réseau absent : la
  /// session est oubliée ici quand même).
  Future<void> logout({bool serveur = true}) async {
    final cookie = _cachedCookie ?? await _storage.read(key: _storageKey);
    final echeance = echeanceJetonPortail(cookie);
    // Session déjà expirée : rien à révoquer.
    final valable = echeance == null || echeance.isAfter(DateTime.now().toUtc());
    if (serveur && cookie != null && valable) {
      try {
        await _http
            .post(_uri('/api/auth/logout'),
                headers: {'Content-Type': 'application/json', 'Cookie': '$_cookieName=$cookie'},
                body: '{}')
            .timeout(const Duration(seconds: 5));
      } catch (_) {
        // Hors ligne : la session expirera d'elle-même.
      }
    }
    _cachedCookie = null;
    _cachedAccountName = null;
    _cachedOwner = null;
    await _storage.delete(key: _storageKey);
    await _storage.delete(key: _accountNameKey);
    await _storage.delete(key: _ownerKey);
  }

  /// Corps JSON d'une réponse d'erreur, ou null s'il n'en est pas un.
  dynamic _jsonTolerant(String body) {
    if (body.isEmpty) return null;
    try {
      return jsonDecode(body);
    } catch (_) {
      return null;
    }
  }

  Map<String, dynamic>? _decodeJson(String body) {
    if (body.isEmpty) return null;
    final decoded = jsonDecode(body);
    return decoded is Map<String, dynamic> ? decoded : {'value': decoded};
  }

  Future<dynamic> get(String path, {Map<String, dynamic>? query}) async {
    final res = await _avecRenouvellement(
      () async => _http.get(_uri(path, query), headers: await _headers()),
      (r) => r.statusCode,
    );
    return _unwrap(res);
  }

  /// Like [get], but for a binary response (e.g. the PDF entreprise-card) —
  /// never JSON-decoded. Still carries the session cookie, unlike opening
  /// the same URL in an external browser (which has no idea about our
  /// secure-storage cookie, see the class doc above).
  Future<Uint8List> getBytes(String path, {Map<String, dynamic>? query}) async {
    final res = await _avecRenouvellement(
      () async => _http.get(_uri(path, query), headers: await _headers(json: false)),
      (r) => r.statusCode,
    );
    if (res.statusCode >= 400) {
      throw KojiWebApiException(
          res.statusCode, messageErreurHttp(res.statusCode, _jsonTolerant(utf8.decode(res.bodyBytes, allowMalformed: true))));
    }
    return res.bodyBytes;
  }

  Future<dynamic> postJson(String path, Map<String, dynamic> body) async {
    final res = await _avecRenouvellement(
      () async => _http.post(
        _uri(path),
        headers: await _headers(),
        body: jsonEncode(body),
      ),
      (r) => r.statusCode,
    );
    return _unwrap(res);
  }

  Future<dynamic> patchJson(String path, Map<String, dynamic> body) async {
    final res = await _avecRenouvellement(
      () async => _http.patch(
        _uri(path),
        headers: await _headers(),
        body: jsonEncode(body),
      ),
      (r) => r.statusCode,
    );
    return _unwrap(res);
  }

  /// Envoi d'un formulaire (`multipart/form-data`) avec la session, comme
  /// un `FormData` du navigateur : champs texte et, s'il y en a un, un
  /// fichier sous [champFichier] avec son type (le site le vérifie).
  Future<dynamic> postMultipart(
    String path, {
    required Map<String, String> champs,
    Uint8List? fichier,
    String typeFichier = '',
    String nomFichier = 'fichier',
    String champFichier = 'file',
  }) async {
    // Une requête multipart ne s'envoie qu'une fois : reconstruite à chaque
    // essai.
    Future<http.Response> envoyer() async {
      final requete = http.MultipartRequest('POST', _uri(path))
        ..headers.addAll(await _headers(json: false))
        ..fields.addAll(champs);
      if (fichier != null) {
        requete.files.add(http.MultipartFile.fromBytes(champFichier, fichier,
            filename: nomFichier,
            contentType: typeFichier.isEmpty ? null : MediaType.parse(typeFichier)));
      }
      return http.Response.fromStream(await _http.send(requete));
    }

    final res = await _avecRenouvellement(envoyer, (r) => r.statusCode);
    return _unwrap(res);
  }

  dynamic _unwrap(http.Response res) {
    // Session renouvelée par le site (mot de passe changé : les autres
    // sessions tombent, celle-ci reçoit un nouveau jeton, lot E).
    final nouveau = _extractCookie(res.headers['set-cookie']);
    if (nouveau != null && res.statusCode < 400) {
      _cachedCookie = nouveau;
      unawaited(_storage.write(key: _storageKey, value: nouveau));
    }
    if (res.statusCode >= 400) {
      // Corps d'erreur lu de façon tolérante : une réponse 413 de
      // l'hébergeur n'est pas du JSON (lot du 5 déc., audit A6).
      final decoded = _jsonTolerant(res.body);
      final code = decoded is Map && decoded['code'] is String
          ? decoded['code'] as String
          : '';
      throw KojiWebApiException(
          res.statusCode, messageErreurHttp(res.statusCode, decoded),
          code: code);
    }
    return res.body.isEmpty ? null : jsonDecode(res.body);
  }

  /// Streams Server-Sent Events from a koji-web streaming endpoint (currently
  /// only /api/radar-chat). `event:`/`data:` lines are koji-web's own frames
  /// (see app/api/radar-chat/route.js's `sseFrame`) — this just decodes them,
  /// it does not interpret the event names (the caller's provider does).
  Stream<SseEvent> postSse(String path, Map<String, dynamic> body) async* {
    final streamed = await _avecRenouvellement(
      () async => _http.send(http.Request('POST', _uri(path))
        ..headers.addAll(await _headers())
        ..body = jsonEncode(body)),
      (r) => r.statusCode,
      // Réponse 401 abandonnée : son flux est vidé avant de rejouer.
      abandonner: (r) => r.stream.drain<void>(),
    );

    if (streamed.statusCode >= 400) {
      final text = await streamed.stream.bytesToString();
      throw KojiWebApiException(streamed.statusCode,
          messageErreurHttp(streamed.statusCode, _jsonTolerant(text)));
    }

    String? pendingEvent;
    final buffer = StringBuffer();
    await for (final chunk in streamed.stream.transform(utf8.decoder)) {
      buffer.write(chunk);
      // Frames are separated by a blank line ("\n\n"); a chunk may contain
      // zero, one, or several complete frames plus a partial one to keep.
      while (true) {
        final text = buffer.toString();
        final boundary = text.indexOf('\n\n');
        if (boundary == -1) break;
        final frame = text.substring(0, boundary);
        buffer
          ..clear()
          ..write(text.substring(boundary + 2));

        String? dataLine;
        for (final line in frame.split('\n')) {
          if (line.startsWith('event:')) {
            pendingEvent = line.substring(6).trim();
          } else if (line.startsWith('data:')) {
            dataLine = line.substring(5).trim();
          }
        }
        if (pendingEvent != null && dataLine != null) {
          final decoded = jsonDecode(dataLine);
          yield SseEvent(
            pendingEvent,
            decoded is Map<String, dynamic> ? decoded : {'value': decoded},
          );
        }
      }
    }
  }
}
