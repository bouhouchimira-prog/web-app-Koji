import 'package:koji/apps/client/client_chantier_widgets.dart';

// Liens reçus qui ouvrent l'app Koji (audit du 1er déc. 2026, n° 3 et 11,
// lot E).
//
// - Android App Links et iOS Universal Links : un lien https://getkoji.io/
//   client/… ou /signature/… touché dans un e-mail ouvre l'app quand elle est
//   installée (android/app/src/client/AndroidManifest.xml,
//   ios/Runner/RunnerClient.entitlements, et côté site
//   public/.well-known/assetlinks.json et
//   app/.well-known/apple-app-site-association). Le routeur reçoit alors le
//   chemin du site : il devient la page de l'app qui lui correspond.
// - Démarrage sans session : « Retrouver mon projet » (maquette CLI-05,
//   CLI-00), « Se connecter » et « Créer un compte » en liens secondaires.
//   La page demandée part en `?next=` et s'ouvre après la connexion.

/// Pages accessibles sans session.
const pagesPubliquesClient = {
  '/splash',
  '/login',
  '/signup',
  '/paiement',
  '/client/marketplace/login',
  '/client/connexion',
  '/client/signature-lien',
  // « Décrire mon projet » (maquette CLI-01, audit messagerie n° 3) : le
  // visiteur parle à l'assistant sans compte ; l'espace se crée à l'analyse
  // ou à la publication (« Recevoir les propositions »).
  '/client/marketplace/new',
};

/// Écran des personnes déconnectées.
const ecranDeconnecte = '/client/marketplace/login';

/// Compte suspendu par l'équipe (audit n° 34) : même écran, avec le message.
const ecranCompteSuspendu = '$ecranDeconnecte?suspendu=1';
const messageCompteSuspendu =
    'Ce compte est suspendu. Écrivez à contact@getkoji.io.';

/// Adresse de la page « Retrouver mon projet » qui rouvre [cible] ensuite.
String ecranDeconnecteVers(String? cible) {
  final retour = cheminRetourApp(cible);
  if (retour == null || retour == '/client-home') return ecranDeconnecte;
  return '$ecranDeconnecte?next=${Uri.encodeQueryComponent(retour)}';
}

/// `?next=` accepté : une page de l'app seulement (chemin interne, jamais
/// une adresse venue d'ailleurs), ni une page de connexion.
String? cheminRetourApp(String? valeur) {
  final v = (valeur ?? '').trim();
  if (v.isEmpty || !v.startsWith('/') || v.startsWith('//')) return null;
  final uri = Uri.tryParse(v);
  if (uri == null || uri.hasScheme || uri.hasAuthority) return null;
  if (pagesPubliquesClient.contains(uri.path)) return null;
  if (!(uri.path == '/client-home' || uri.path.startsWith('/client/'))) {
    return null;
  }
  return v;
}

/// Page de l'app pour un chemin reçu de l'extérieur (lien du site ouvert
/// dans l'app). Nul : le chemin est déjà une page de l'app, à garder.
/// [chantierCharge] : la route interne `/client/chantier/:key` est ouverte
/// avec ses données (depuis l'accueil) ; sans elles, c'est le lien du site
/// vers un devis ou un chantier.
String? routeAppDuLienEntrant(Uri uri, {bool chantierCharge = false}) {
  final m = uri.pathSegments.where((s) => s.isNotEmpty).toList();
  if (m.isEmpty) return null;

  // Signature d'un devis (CLI-07) : le lien entier va à l'écran de
  // signature de l'app, qui sait le lire.
  if (m[0] == 'signature') {
    if (m.length >= 2 && m[1] == 'avenant') return null;
    final lien = Uri.https('getkoji.io', uri.path,
            uri.queryParameters.isEmpty ? null : uri.queryParameters)
        .toString();
    final avecLien = m.length >= 2 || uri.queryParameters.isNotEmpty;
    return avecLien
        ? '/client/signature-lien?lien=${Uri.encodeQueryComponent(lien)}'
        : '/client/signature-lien';
  }
  if (m[0] != 'client') return null;
  if (m.length == 1) return '/client-home';

  final rubrique = m[1];
  switch (rubrique) {
    case 'chantier':
      if (m.length == 3 && !chantierCharge) {
        return routeAppDuLienSite(uri.toString());
      }
      return null;
    case 'radar':
      if (m.length == 2) return '/client-home';
      if (m[2] == 'new' || m[2] == 'new-chat') return '/client/marketplace/new';
      if (m.length == 3) {
        return routeAppDuLienSite(uri.toString()) ??
            '/client/projet/${Uri.encodeComponent(m[2])}';
      }
      return '/client-home';
    case 'chantiers':
      return '/client-home';
    case 'devis':
      return m.length == 2 ? '/client-home' : null;
    case 'notifications':
      return m.length > 2 ? '/client/notifications' : null;
    default:
      return null;
  }
}

/// Redirection du routeur de l'app Koji : lien du site traduit, puis
/// garde de session. [sessionApp] : compte de l'app (Supabase) ;
/// [sessionSite] : espace du site ouvert (code, mot de passe du site).
String? redirectionClient(
  Uri uri, {
  required bool sessionApp,
  required bool sessionSite,
  bool chantierCharge = false,
}) {
  final traduit = routeAppDuLienEntrant(uri, chantierCharge: chantierCharge);
  if (traduit != null && traduit != uri.toString()) return traduit;
  if (pagesPubliquesClient.contains(uri.path)) return null;
  if (sessionApp || sessionSite) return null;
  return ecranDeconnecteVers(uri.toString());
}
