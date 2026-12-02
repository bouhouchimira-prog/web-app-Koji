import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import 'package:koji/app/router_location.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:koji/apps/client/client_shell.dart';
import 'package:koji/apps/client/signature_lien/client_signature_lien_screen.dart';
import 'package:koji/apps/client/screens/client_accueil_screen.dart';
import 'package:koji/apps/client/client_widgets.dart';
import 'package:koji/apps/client/liens_entrants.dart';
import 'package:koji/apps/client/screens/client_aide_screen.dart';
import 'package:koji/apps/client/screens/client_chantier_detail_screen.dart';
import 'package:koji/apps/client/screens/client_devis_chantier_screen.dart';
import 'package:koji/apps/client/screens/client_messages_inbox_screen.dart';
import 'package:koji/apps/client/screens/client_notifications_screen.dart';
import 'package:koji/apps/client/screens/client_paiements_screen.dart';
import 'package:koji/apps/client/screens/client_parametres_screen.dart';
import 'package:koji/apps/client/screens/client_profil_screen.dart';
import 'package:koji/apps/client/screens/client_propositions_screen.dart';
import 'package:koji/apps/client/screens/client_retrouver_screen.dart';
import 'package:koji/apps/client/screens/client_urgence_screen.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/features/auth/koji_auth_screen.dart';
import 'package:koji/features/marketplace/marketplace_login_screen.dart';
import 'package:koji/features/marketplace/marketplace_new_screen.dart';
import 'package:koji/features/marketplace/marketplace_offer_detail_screen.dart';
import 'package:koji/features/splash/splash_screen.dart';

// Routes of the client app (Koji). The paths used by the existing client
// screens ('/client-home', '/client/…') are kept so those
// screens keep working unchanged inside the new shell.

Page<dynamic> _fade(GoRouterState state, Widget child) {
  return CustomTransitionPage(
    key: state.pageKey,
    child: child,
    transitionDuration: const Duration(milliseconds: 150),
    transitionsBuilder: (context, animation, secondaryAnimation, child) {
      return FadeTransition(
        opacity: CurveTween(curve: Curves.easeInOut).animate(animation),
        child: child,
      );
    },
  );
}

GoRoute _page(String path, Widget Function(GoRouterState state) build) =>
    GoRoute(
      path: path,
      pageBuilder: (context, state) => _fade(state, build(state)),
    );

bool _sessionAppOuverte() {
  try {
    return Supabase.instance.client.auth.currentSession != null;
  } catch (_) {
    return false; // Supabase non initialisé (tests).
  }
}

/// [sessionSite] : l'espace du site est-il ouvert (KojiWebApiClient) ? Lot E
/// (audit du 1er déc. 2026, n° 3 et 11) : une personne entrée par « Retrouver
/// mon projet » (sans compte de l'app) n'est plus renvoyée à la connexion ;
/// un lien du site (App Links, Universal Links) ouvre la page de l'app qui
/// lui correspond ; sans session, « Retrouver mon projet » puis la page.
GoRouter buildClientRouter({
  bool requireSession = true,
  bool Function()? sessionSite,
}) =>
    GoRouter(
      initialLocation: '/splash',
      // Route inconnue (maquette PRO-19, audit n° 65) : une page de la
      // charte client, en français, avec le retour à Mes projets.
      errorBuilder: (context, state) => const ClientPageIntrouvable(),
      redirect: (context, state) {
        if (!requireSession) {
          final t = routeAppDuLienEntrant(state.uri,
              chantierCharge: state.extra is ClientChantier);
          return t != null && t != state.uri.toString() ? t : null;
        }
        return redirectionClient(
          state.uri,
          sessionApp: _sessionAppOuverte(),
          sessionSite: sessionSite?.call() ?? false,
          chantierCharge: state.extra is ClientChantier,
        );
      },
      routes: [
        _page('/splash', (_) => const SplashScreen()),
        // Retour d'un paiement en ligne (com.koji.client://paiement).
        GoRoute(path: '/paiement', redirect: (_, __) => '/client/paiements'),
        _page(
          '/login',
          (state) => KojiAuthScreen(
            ensuite: cheminRetourApp(state.uri.queryParameters['next']),
          ),
        ),
        _page(
          '/signup',
          (state) => KojiAuthScreen(
            initialTab: KojiAuthTab.signup,
            ensuite: cheminRetourApp(state.uri.queryParameters['next']),
          ),
        ),
        // Session du site absente : « Retrouver mon projet » par code
        // (maquette CLI-05). L'adresse historique est gardée, tous les
        // écrans y envoient déjà ; le mot de passe reste en lien secondaire.
        _page(
          '/client/marketplace/login',
          (state) => ClientRetrouverScreen(
            ensuite: cheminRetourApp(state.uri.queryParameters['next']),
            suspendu: state.uri.queryParameters['suspendu'] == '1',
          ),
        ),
        _page('/client/connexion', (_) => const MarketplaceLoginScreen()),
        // « J'ai reçu un lien de signature » (maquette CLI-07) : le devis
        // reçu par e-mail se signe dans l'app, sans compte. « ?lien= » : le
        // lien ou l'identifiant déjà connu.
        _page(
          '/client/signature-lien',
          (state) => ClientSignatureLienScreen(
            lien: state.uri.queryParameters['lien'] ?? '',
          ),
        ),
        // Un devis ou chantier du site (maquette CLI-02), 4 onglets ;
        // « ?onglet=devis|chantier|paiements|documents ». Hors coquille : la
        // page pose elle-même la barre du bas, absente pendant la signature.
        // Distinct de /client/chantier/:key (chantier suivi dans l'app).
        _page(
          '/client/devis/:quoteId',
          (state) => ClientDevisChantierScreen(
            quoteId: state.pathParameters['quoteId']!,
            onglet: state.uri.queryParameters['onglet'],
          ),
        ),
        // « ?draftId= » : reprise d'un brouillon depuis « Vos projets ».
        _page(
          '/client/marketplace/new',
          (state) => MarketplaceNewScreen(
            draftId: state.uri.queryParameters['draftId'],
          ),
        ),
        // Propositions reçues pour une demande : plein écran, sans la barre
        // du bas (maquette CLI-01).
        _page(
          '/client/projet/:offerId',
          (state) => ClientPropositionsScreen(
            offerId: state.pathParameters['offerId']!,
          ),
        ),
        // Urgences (maquette PRO-17, Koji Client › Urgence) : plein écran.
        _page('/client/urgence', (_) => const ClientUrgenceScreen()),
        _page(
          '/client/urgence/nouvelle/:categorie',
          (state) => ClientUrgenceScreen(
            categorie: state.pathParameters['categorie'],
          ),
        ),
        _page(
          '/client/urgence/:id',
          (state) => ClientUrgenceSuiviScreen(id: state.pathParameters['id']!),
        ),
        ShellRoute(
          builder: (context, state, child) => ClientShell(
            location: currentRoutePath(GoRouter.of(context)),
            child: child,
          ),
          routes: [
            _page('/client-home', (_) => const ClientAccueilScreen()),
            GoRoute(
              path: '/client/chantier/:key',
              // Rouvert sans ses données (app restaurée, lien) : la liste,
              // au lieu d'un plantage (revue du 30 nov.).
              redirect: (context, state) => state.extra is ClientChantier ? null : '/client-home',
              pageBuilder: (context, state) => _fade(
                state,
                ClientChantierDetailScreen(chantier: state.extra as ClientChantier),
              ),
            ),
            // « Messages » du site (app/client/messages/page.jsx) : fils du
            // Radar, des devis et des demandes KojiPage, tous par
            // /api/client/messages. « ?fil=demande:entreprise »,
            // « ?fil=devis:<id> » ou « ?fil=kojipage:<id> » ouvre un fil.
            _page(
              '/client/messages',
              (state) => ClientMessagesInboxScreen(
                fil: state.uri.queryParameters['fil'],
              ),
            ),
            // Ancienne adresse des messages d'un devis : le fil
            // « devis:<id> » de Messages (lecture et envoi par le site, avec
            // la notification de l'entreprise).
            GoRoute(
              path: '/client/messages/:quoteId',
              redirect: (context, state) => '/client/messages?fil='
                  '${Uri.encodeQueryComponent('devis:${state.pathParameters['quoteId']}')}',
            ),
            _page('/client/paiements', (_) => const ClientPaiementsScreen()),
            _page('/client/profil', (_) => const ClientProfilScreen()),
            _page('/client/parametres', (_) => const ClientParametresScreen()),
            _page('/client/aide', (_) => const ClientAideScreen()),
            _page('/client/notifications',
                (_) => const ClientNotificationsScreen()),
            _page(
              '/client/marketplace/:offerId',
              (state) => MarketplaceOfferDetailScreen(
                offerId: state.pathParameters['offerId']!,
              ),
            ),
            // L'ancien circuit /signature/* (écrans Supabase) est retiré : un
            // devis se signe dans /client/devis/:quoteId ou, par lien, dans
            // /client/signature-lien (règles et preuves du site).
          ],
        ),
      ],
    );

/// « Cette page n'existe plus » (maquette PRO-19) : rien n'est perdu, retour
/// à Mes projets.
class ClientPageIntrouvable extends StatelessWidget {
  const ClientPageIntrouvable({super.key});

  @override
  Widget build(BuildContext context) {
    return ClEcran(
      titre: 'Page introuvable',
      onRetour: () => context.go('/client-home'),
      corps: ClCorps(children: [
        Text("Cette page n'existe plus.", style: ClCharte.titre(22)),
        Text(
            'Le lien est peut-être ancien. Vos projets, vos messages et vos '
            'documents sont toujours là.',
            style: ClCharte.texte(14, hauteur: 1.5)),
        ClBouton('Retour à mes projets',
            onPressed: () => context.go('/client-home')),
      ]),
    );
  }
}
