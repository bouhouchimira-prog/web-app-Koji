import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:go_router/go_router.dart';
import 'package:sign_in_with_apple/sign_in_with_apple.dart';
import 'package:http/http.dart' as http;
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:koji/app/koji_app_config.dart';
import 'package:koji/app/koji_web_api_config.dart';
import 'package:koji/apps/client/signature_lien/client_signature_lien_screen.dart';
import 'package:koji/design/koji_brand_marks.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_icons.dart';
import 'package:koji/design/koji_tokens.dart';
import 'package:koji/features/auth/provider/auth_provider.dart';
import 'package:koji/features/auth/repository/auth_repository.dart';
import 'package:koji/features/auth/repository/user_repository.dart';
import 'package:koji/features/auth/pro_auth_widgets.dart';
import 'package:koji/features/auth/pro_forgot_password_screen.dart';
import 'package:koji/features/demarrage/demarrage_logic.dart';
import 'package:koji/features/worker/worker_shell.dart';
import 'package:koji/features/equipe/compagnon_app.dart';
import 'package:koji/apps/client/lien_compte_site.dart';
import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/features/auth/regles_connexion.dart';
import 'package:koji/features/auth/conditions_site.dart';
import 'package:flutter/gestures.dart';

enum KojiAuthTab { login, signup }

/// True when the previous auth state was « signed out » (data null): a
/// session now arriving is a real sign-in, not a restore at startup (that one
/// goes loading → user). Case seen with Google in the browser (14 nov): if
/// Android closed the app meanwhile, it restarts on this screen, the session
/// arrives through the return link and nothing was opened, because the
/// sign-in had not been started from this instance of the screen.
bool sessionVientDArriver(AsyncValue<User?>? previous) =>
    previous is AsyncData<User?> && previous.value == null;

enum _LoginMode { email, code }

/// Connexion / création de compte, from the "Connexion — particulier" and
/// "Connexion — entreprise (koji Pro)" pages of the design. The same screen
/// serves both apps; [KojiAppConfig] decides the copy, the colours and the
/// second login mode:
///   • client app      → none. L'ancien « Identifiant chantier » (signature
///     sans information de rétractation, RPC login_with_access_code) est
///     retiré le 1er déc. 2026 (lot B) : un devis reçu se signe par
///     « J'ai reçu un lien de signature » (maquette CLI-07).
///   • entreprise app  → "Ouvrier" (worker code created by the entreprise)
class KojiAuthScreen extends ConsumerStatefulWidget {
  const KojiAuthScreen({
    super.key,
    this.initialTab = KojiAuthTab.login,
    this.ensuite,
  });

  final KojiAuthTab initialTab;

  /// Koji : page de l'app à ouvrir après la connexion (lien reçu,
  /// notification touchée, « Décrire un projet »), sinon l'accueil (lot E).
  final String? ensuite;

  @override
  ConsumerState<KojiAuthScreen> createState() => _KojiAuthScreenState();
}

class _KojiAuthScreenState extends ConsumerState<KojiAuthScreen> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _code = TextEditingController();
  final _codePassword = TextEditingController();
  // Koji Pro (maquette PRO-00) : SIREN facultatif et case des conditions.
  final _siren = TextEditingController();
  bool _acceptedTerms = false;

  late KojiAuthTab _tab = widget.initialTab;
  _LoginMode _mode = _LoginMode.email;
  bool _obscure = true;
  bool _codeLoading = false;

  /// True once the user submitted from this screen; auth events that happen
  /// before (e.g. session restore) must not trigger navigation.
  bool _authAttempted = false;
  bool _navigating = false;
  bool _awaitingEmailConfirmation = false;

  bool get _isClient => KojiAppConfig.isClient;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    _code.dispose();
    _codePassword.dispose();
    _siren.dispose();
    super.dispose();
  }

  bool get _emailFormValid =>
      _email.text.trim().isNotEmpty && _password.text.isNotEmpty;

  // Koji Pro : le code d'invitation reçu par SMS (PRO-16.3) suffit, sans
  // mot de passe ; l'ancien identifiant OUV- en demande toujours un.
  bool get _codeInvitation => !_isClient && estCodeInvitation(_code.text);
  bool get _codeFormValid =>
      _code.text.trim().isNotEmpty && (_codePassword.text.isNotEmpty || _codeInvitation);

  // ── Actions ────────────────────────────────────────────────────────────

  /// Koji : la connexion par mot de passe essaie le site quand le compte de
  /// l'app la refuse (lot E, audit n° 23). Pendant cet essai, l'erreur du
  /// compte de l'app n'est pas affichée.
  bool _essaiSite = false;

  String get _accueilClient => widget.ensuite ?? '/client-home';

  Future<void> _login() async {
    if (!_emailFormValid) return;
    setState(() {
      _authAttempted = true;
      _essaiSite = _isClient;
    });
    await ref
        .read(authProvider.notifier)
        .signInWithEmailAndPassword(_email.text.trim(), _password.text);
    if (!_isClient) return;
    final etat = ref.read(authProvider);
    final erreur = etat.hasError ? etat.error : null;
    if (erreur == null || !identifiantsRefuses(erreur)) {
      _essaiSite = false;
      if (erreur != null) _erreurConnexion(erreur);
      return;
    }
    // Un seul compte : un espace créé sur le site (ou à la signature d'un
    // devis) garde son mot de passe ; l'app l'accepte aussi.
    try {
      await ref
          .read(kojiWebApiClientProvider)
          .login(identifier: _email.text.trim(), password: _password.text);
      if (!mounted) return;
      _essaiSite = false;
      context.go(_accueilClient);
    } catch (e) {
      _essaiSite = false;
      if (!mounted) return;
      final suspension = messageSuspension(e);
      _snack(suspension ??
          (e is KojiWebApiException && e.statusCode == 403 ? e.message : authErrorMessage(erreur)));
    }
  }

  /// Erreur de connexion ; adresse jamais confirmée : « Renvoyer l'e-mail »
  /// (audit n° 16, côté app).
  void _erreurConnexion(Object erreur) {
    if (!adresseNonConfirmee(erreur)) {
      _snack(authErrorMessage(erreur));
      return;
    }
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(
        content: Text(authErrorMessage(erreur)),
        duration: const Duration(seconds: 8),
        action: SnackBarAction(label: "Renvoyer l'e-mail", onPressed: _renvoyerConfirmation),
      ));
  }

  Future<void> _renvoyerConfirmation() async {
    final email = _email.text.trim();
    if (email.isEmpty) return;
    try {
      await ref.read(authRepositoryProvider).renvoyerConfirmation(email, isPro: KojiAppConfig.isPro);
      _snack('E-mail de confirmation renvoyé à $email. Pensez aux indésirables.');
    } catch (e) {
      _snack(authErrorMessage(e));
    }
  }

  Future<void> _apple() async {
    setState(() => _authAttempted = true);
    await ref
        .read(authProvider.notifier)
        .signInWithApple(isPro: KojiAppConfig.isPro);
  }

  Future<void> _google() async {
    setState(() => _authAttempted = true);
    await ref
        .read(authProvider.notifier)
        .signInWithGoogle(isPro: KojiAppConfig.isPro);
  }

  Future<void> _signup() async {
    if (!_emailFormValid) return;
    // Mêmes règles que le site (8 caractères ; Koji Pro : SIREN de 9
    // chiffres s'il est donné, conditions acceptées). Koji acceptait 6
    // caractères alors que la réinitialisation en exige 8 (revue du 30 nov.).
    final regle = regleMotDePasse(_password.text, _email.text.trim());
    if (regle != null) {
      _snack(regle);
      return;
    }
    final siren = _siren.text.replaceAll(RegExp(r'[\s.]'), '');
    if (!_isClient && siren.isNotEmpty && !RegExp(r'^\d{9}$').hasMatch(siren)) {
      _snack('Le SIREN fait 9 chiffres. Vous pouvez aussi le laisser vide.');
      return;
    }
    if (!_acceptedTerms) {
      _snack("Cochez la case pour accepter les conditions d'utilisation.");
      return;
    }
    // Block the auth listener while the sign-up resolves: with e-mail
    // confirmation there is no session yet, and we show a dialog instead.
    setState(() {
      _awaitingEmailConfirmation = true;
      _authAttempted = true;
    });
    final needsConfirmation = await ref
        .read(authProvider.notifier)
        .signUpWithEmailAndPassword(_email.text.trim(), _password.text,
            isPro: KojiAppConfig.isPro);
    if (!mounted) return;

    if (needsConfirmation) {
      await showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (ctx) => AlertDialog(
          title: const Text('Vérifiez votre e-mail'),
          content: Text(
            'Un e-mail de confirmation a été envoyé à ${_email.text.trim()}. '
            'Cliquez sur le lien pour activer votre compte, puis connectez-vous.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text("J'ai compris"),
            ),
          ],
        ),
      );
      if (!mounted) return;
      setState(() {
        _awaitingEmailConfirmation = false;
        _authAttempted = false;
        _tab = KojiAuthTab.login;
      });
      return;
    }

    setState(() => _awaitingEmailConfirmation = false);
    final user = ref.read(authProvider).valueOrNull;
    if (!_isClient && user != null) await _enregistrerFicheEntreprise(siren);
    if (!mounted) return;
    if (user != null) {
      // Un seul compte (T-55) : l'espace Koji du site s'ouvre avant l'accueil.
      if (_isClient && await _refuseSiSuspendu(consentement: _acceptedTerms)) return;
      if (!mounted) return;
      context.go(_isClient ? _accueilClient : '/demarrage');
    }
  }

  /// Koji Pro : enregistre l'acceptation des conditions et, si un SIREN est
  /// donné, la fiche entreprise remplie depuis l'annuaire (même règle que
  /// l'inscription web, app/api/entreprise/fiche-siren). Ne bloque jamais
  /// l'inscription : en cas d'échec, la fiche se complète ensuite.
  Future<void> _enregistrerFicheEntreprise(String siren) async {
    final token = Supabase.instance.client.auth.currentSession?.accessToken;
    if (token == null) return;
    try {
      await http
          .post(
            Uri.parse('${KojiWebApiConfig.baseUrl}/api/entreprise/fiche-siren'),
            headers: {
              'Authorization': 'Bearer $token',
              'Content-Type': 'application/json',
            },
            body: jsonEncode({'siren': siren, 'acceptedTerms': true}),
          )
          .timeout(const Duration(seconds: 8));
    } catch (_) {
      // Réseau indisponible : la fiche se remplit au démarrage guidé.
    }
  }

  /// Sessionless login of a worker (Koji Pro) with the code or the
  /// Identifiant + Mot de passe handed out by the entreprise.
  Future<void> _codeLogin() async {
    if (!_codeFormValid || _codeLoading || _isClient) return;
    setState(() => _codeLoading = true);
    final repo = ref.read(authRepositoryProvider);
    try {
      if (_codeInvitation && _codePassword.text.isEmpty) {
        await Navigator.of(context).push(MaterialPageRoute(
          builder: (_) => CompagnonApp(code: _code.text.trim().toUpperCase()),
        ));
        return;
      } else {
        final workerId = await repo.loginWorkerWithCode(
            code: _code.text, password: _codePassword.text);
        if (!mounted) return;
        if (workerId != null) {
          Navigator.of(context).push(MaterialPageRoute(
            builder: (_) => WorkerShell(workerId: workerId),
          ));
          return;
        }
      }
      _snack('Identifiant ou mot de passe incorrect.');
    } catch (e) {
      if (mounted) _snack(authErrorMessage(e));
    } finally {
      if (mounted) setState(() => _codeLoading = false);
    }
  }

  Future<void> _routeAfterAuth(User user) async {
    if (_navigating || !mounted) return;
    _navigating = true;
    try {
      if (_isClient) {
        // Un seul compte (T-55) : l'espace Koji du site s'ouvre avant l'accueil.
        if (await _refuseSiSuspendu()) return;
        if (mounted) context.go(_accueilClient);
        return;
      }
      final data = await ref.read(userRepositoryProvider).getUser(user.id);
      final passe = await demarragePasse();
      if (!mounted) return;
      // Démarrage guidé (PRO-01.1) tant que les étapes 1 à 3 manquent.
      context.go(
          essentielsFaitsDepuisLigne(data) || passe ? '/home' : '/demarrage');
    } catch (_) {
      if (mounted) context.go('/demarrage');
    } finally {
      _navigating = false;
    }
  }

  /// Ouvre l'espace du site. Compte suspendu par l'équipe (audit n° 34) :
  /// le dit et ferme la session de l'app. Espace à créer après Google ou
  /// Apple : la case des conditions d'abord (audit n° 13) ; refusée, la
  /// session de l'app se ferme. Vrai si l'accueil ne doit pas s'ouvrir.
  Future<bool> _refuseSiSuspendu({bool consentement = false}) async {
    final web = ref.read(kojiWebApiClientProvider);
    var r = await relierCompteSite(web, apresConnexion: true, consentement: consentement);
    if (r == lienConsentementRequis) {
      if (!mounted) return true;
      final accepte = await demanderConsentement(context);
      if (!accepte) {
        await ref.read(authProvider.notifier).signOut();
        return true;
      }
      r = await relierCompteSite(web, apresConnexion: true, consentement: true);
    }
    if (r == lienConsentementRequis) return false;
    if (r == null) {
      // Espace déjà là, mais sans accord enregistré : demandé maintenant.
      if (!mounted) return true;
      if (await exigerAccord(context, web)) return false;
      await ref.read(authProvider.notifier).signOut();
      return true;
    }
    await ref.read(authProvider.notifier).signOut();
    _snack(r);
    return true;
  }

  void _forgotPassword() {
    // Les deux apps passent par getkoji.io (lien qui ouvre /set-password,
    // valable 30 minutes). L'ancien lien Supabase visait
    // koji://reset-password, adresse que l'app ne sait pas ouvrir : le lien
    // reçu ne menait nulle part. Koji Pro a l'écran de la maquette ; Koji
    // une fenêtre dans la charte Client.
    if (!_isClient) {
      Navigator.of(context).push(MaterialPageRoute(
        builder: (_) =>
            ProForgotPasswordScreen(initialEmail: _email.text.trim()),
      ));
      return;
    }
    // Koji : même envoi, dans la charte Client (audit authentification
    // n° 26 et 35) : fenêtre carrée, riz et marine, sans jaune.
    final emailCtrl = TextEditingController(text: _email.text.trim());
    var sending = false;
    showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDs) => Dialog(
          backgroundColor: ClCharte.riz,
          surfaceTintColor: Colors.transparent,
          shape: const RoundedRectangleBorder(),
          insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 24),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 18, 16, 16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Mot de passe oublié', style: ClCharte.titre(20)),
                const SizedBox(height: 8),
                Text(
                  'Saisissez votre adresse e-mail. Vous recevrez un lien pour '
                  'réinitialiser votre mot de passe, valable 30 minutes.',
                  style: ClCharte.texte(14, hauteur: 1.5),
                ),
                const SizedBox(height: ClCharte.ecart),
                ClChamp(
                  label: 'Adresse e-mail',
                  controller: emailCtrl,
                  hint: 'vous@exemple.fr',
                  keyboardType: TextInputType.emailAddress,
                  autofillHints: const [AutofillHints.email],
                ),
                const SizedBox(height: 14),
                ClBouton(
                  'Recevoir le lien',
                  charge: sending,
                  onPressed: () async {
                    final email = emailCtrl.text.trim().toLowerCase();
                    if (email.isEmpty) return;
                    setDs(() => sending = true);
                    try {
                      await envoyerLienKojiPro(email);
                      if (ctx.mounted) Navigator.pop(ctx);
                      _snack('Si un compte existe pour cette adresse, un lien '
                          'valable 30 minutes vient de vous être envoyé.');
                    } catch (_) {
                      setDs(() => sending = false);
                      _snack('Envoi impossible pour le moment. Vérifiez la '
                          'connexion puis réessayez.');
                    }
                  },
                ),
                const SizedBox(height: 6),
                ClBouton('Annuler', secondaire: true, onPressed: () => Navigator.pop(ctx)),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _openUrl(String url) async {
    final uri = Uri.tryParse(url);
    if (uri != null) await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  void _snack(String message) {
    if (!mounted) return;
    // Le nouveau message remplace le précédent au lieu d'attendre derrière.
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message)));
  }

  // ── Build ──────────────────────────────────────────────────────────────

  @override
  Widget build(BuildContext context) {
    ref.listen(authProvider, (previous, next) {
      next.whenOrNull(
        data: (user) {
          if (user != null &&
              !_awaitingEmailConfirmation &&
              (_authAttempted || sessionVientDArriver(previous))) {
            _routeAfterAuth(user);
          }
        },
        error: (error, _) {
          // Koji, mot de passe : _login décide après l'essai sur le site.
          if (_authAttempted && !_essaiSite) _erreurConnexion(error);
        },
      );
    });

    return LayoutBuilder(builder: (context, c) {
      final wide = c.maxWidth >= KojiBreakpoints.wide && c.maxHeight >= 640;
      if (!_isClient) return _proLayout(context, wide);
      return _clientLayout(context);
    });
  }

  // ── Koji Pro : maquette PRO-00 ───────────────────────────────────────────
  // Téléphone : bandeau graphite puis formulaire sur fond blanc. Tablette :
  // panneau graphite à gauche, formulaire à droite. Connexion par e-mail et
  // mot de passe, Google (Android), accès ouvrier par identifiant. Pas encore
  // dans l'app : code par SMS, Apple, Microsoft.

  Widget _proLayout(BuildContext context, bool wide) {
    final form = SingleChildScrollView(
      padding: wide
          ? const EdgeInsets.fromLTRB(64, 72, 64, 40)
          : const EdgeInsets.fromLTRB(20, 24, 20, 40),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 440),
          child: _proForm(context),
        ),
      ),
    );
    if (wide) {
      return Scaffold(
        backgroundColor: Colors.white,
        body: Row(
          children: [
            const Expanded(child: ProAuthPanel()),
            Expanded(child: SafeArea(child: form)),
          ],
        ),
      );
    }
    return Scaffold(
      backgroundColor: Colors.white,
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [const ProAuthBand(), Expanded(child: form)],
      ),
    );
  }

  Widget _proForm(BuildContext context) {
    final loading = ref.watch(authProvider).isLoading && _authAttempted;
    final isLogin = _tab == KojiAuthTab.login;
    final isCode = isLogin && _mode == _LoginMode.code;
    const gap = SizedBox(height: 14);

    Widget eye() => IconButton(
          tooltip: _obscure ? 'Afficher' : 'Masquer',
          onPressed: () => setState(() => _obscure = !_obscure),
          icon: KojiIcon(_obscure ? KojiIcons.eye : KojiIcons.eyeOff,
              size: 19, color: ProAuth.grey),
        );

    final fournisseurs =
        fournisseursConnexion(web: kIsWeb, platform: defaultTargetPlatform);
    final providers = <Widget>[
      if (fournisseurs.isNotEmpty) ...[
        const ProAuthOr(),
        gap,
        for (final fournisseur in fournisseurs) ...[
          if (fournisseur == 'apple')
            _AppleButton(
              onTap: loading ? null : _apple,
              height: 48,
              radius: ProAuth.radius,
            )
          else
            ProAuthProviderButton(
              logo: SvgPicture.string(_GoogleButton._logo,
                  width: 18, height: 18),
              label: 'Continuer avec Google',
              onTap: loading ? null : _google,
            ),
          gap,
        ],
      ],
    ];

    final children = <Widget>[
      ProAuthTabs(
        login: isLogin,
        onChanged: (login) => setState(() {
          _tab = login ? KojiAuthTab.login : KojiAuthTab.signup;
          _mode = _LoginMode.email;
        }),
      ),
      const SizedBox(height: 20),
    ];

    if (isCode) {
      children.addAll([
        Text('Espace ouvrier',
            style: ProAuth.text(20, weight: FontWeight.w700)),
        const SizedBox(height: 6),
        Text("Le code reçu par SMS (sans mot de passe), ou l'identifiant et le mot de passe fournis par votre entreprise.",
            style: ProAuth.text(14, color: ProAuth.grey, height: 1.45)),
        gap,
        ProAuthField(
          label: 'Identifiant',
          controller: _code,
          hint: 'Code reçu par SMS, ou OUV-123456',
          textInputAction: TextInputAction.next,
          onChanged: (_) => setState(() {}),
        ),
        gap,
        ProAuthField(
          label: 'Mot de passe',
          controller: _codePassword,
          obscure: _obscure,
          suffix: eye(),
          onChanged: (_) => setState(() {}),
          onSubmitted: (_) => _codeLogin(),
        ),
        const SizedBox(height: 18),
        ProAuthPrimaryButton(
          label: 'Accéder à mon espace ouvrier',
          loading: _codeLoading,
          onPressed: _codeFormValid ? _codeLogin : null,
        ),
        gap,
        ProAuthPill(
          label: 'Retour à la connexion entreprise',
          onTap: () => setState(() => _mode = _LoginMode.email),
        ),
      ]);
    } else if (isLogin) {
      children.addAll([
        ProAuthField(
          label: 'E-mail',
          controller: _email,
          hint: 'vous@exemple.fr',
          keyboardType: TextInputType.emailAddress,
          textInputAction: TextInputAction.next,
          autofillHints: const [AutofillHints.email],
          onChanged: (_) => setState(() {}),
        ),
        gap,
        ProAuthField(
          label: 'Mot de passe',
          controller: _password,
          obscure: _obscure,
          suffix: eye(),
          autofillHints: const [AutofillHints.password],
          onChanged: (_) => setState(() {}),
          onSubmitted: (_) => _login(),
        ),
        gap,
        ProAuthPill(label: 'Mot de passe oublié ?', onTap: _forgotPassword),
        const SizedBox(height: 18),
        ProAuthPrimaryButton(
          label: 'Se connecter',
          loading: loading,
          onPressed: _emailFormValid ? _login : null,
        ),
        gap,
        ...providers,
        GestureDetector(
          onTap: () => setState(() => _mode = _LoginMode.code),
          child: Text.rich(
            TextSpan(children: [
              const TextSpan(text: 'Compagnon ou ouvrier ? '),
              TextSpan(
                text: 'Entrer avec mon identifiant',
                style: ProAuth.text(13,
                    weight: FontWeight.w600, color: ProAuth.graphite),
              ),
            ]),
            style: ProAuth.text(13, color: ProAuth.grey, height: 1.45),
          ),
        ),
      ]);
    } else {
      children.addAll([
        Text('Compte entreprise, gratuit',
            style: ProAuth.text(20, weight: FontWeight.w700)),
        gap,
        ProAuthField(
          label: 'E-mail',
          controller: _email,
          hint: 'vous@exemple.fr',
          keyboardType: TextInputType.emailAddress,
          textInputAction: TextInputAction.next,
          autofillHints: const [AutofillHints.email],
          onChanged: (_) => setState(() {}),
        ),
        gap,
        ProAuthField(
          label: 'Mot de passe',
          controller: _password,
          hint: '8 caractères minimum',
          obscure: _obscure,
          suffix: eye(),
          autofillHints: const [AutofillHints.newPassword],
          textInputAction: TextInputAction.next,
          onChanged: (_) => setState(() {}),
        ),
        gap,
        ProAuthField(
          label: 'SIREN · facultatif maintenant',
          controller: _siren,
          hint: 'Koji remplit votre fiche entreprise',
          keyboardType: TextInputType.number,
          maxLength: 14,
        ),
        gap,
        ProAuthCheck(
          value: _acceptedTerms,
          onChanged: (v) => setState(() => _acceptedTerms = v),
          title: GestureDetector(
            onTap: () => _openUrl('${KojiWebApiConfig.baseUrl}/legal/conditions-professionnels'),
            child: Text.rich(
                TextSpan(children: [
                  const TextSpan(text: "J'accepte les "),
                  TextSpan(
                    text: "conditions d'utilisation",
                    style: ProAuth.text(14, weight: FontWeight.w700)
                        .copyWith(decoration: TextDecoration.underline),
                  ),
                ]),
                style: ProAuth.text(14, weight: FontWeight.w700)),
          ),
          detail: Text(
            "et j'ai lu la politique de confidentialité. Vos données servent "
            'à votre compte Koji ; ABL Expert Renov, éditeur de Koji, en est '
            'responsable.',
            style: ProAuth.text(12, color: ProAuth.grey, height: 1.4),
          ),
        ),
        const SizedBox(height: 18),
        ProAuthPrimaryButton(
          label: 'Créer mon compte',
          loading: loading,
          onPressed: _emailFormValid ? _signup : null,
        ),
        gap,
        ...providers,
        Text('Ensuite : démarrage guidé, 10 minutes.',
            style: ProAuth.text(13, color: ProAuth.grey)),
      ]);
    }

    return AutofillGroup(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: children,
      ),
    );
  }

  // ── Koji (app client) : charte Client (audit authentification n° 26) ─────
  // Riz, marine, sable, coins carrés, ni dégradé, ni ombre, ni jaune, comme
  // « Retrouver mon projet » (client_retrouver_screen.dart). Même
  // comportement qu'avant : e-mail et mot de passe, Google et Apple,
  // création de compte avec la case des conditions, lien de signature.

  Widget _clientLayout(BuildContext context) {
    return Scaffold(
      backgroundColor: ClCharte.riz,
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const _BandeauClient(),
          Expanded(
            child: MediaQuery.removePadding(
              context: context,
              removeTop: true,
              child: ClLargeur(
                child: AutofillGroup(child: ClCorps(children: _clientForm(context))),
              ),
            ),
          ),
        ],
      ),
    );
  }

  List<Widget> _clientForm(BuildContext context) {
    final loading = ref.watch(authProvider).isLoading && _authAttempted;
    final isLogin = _tab == KojiAuthTab.login;
    final fournisseurs = fournisseursConnexion(web: kIsWeb, platform: defaultTargetPlatform);
    final gris = ClCharte.texte(12, couleur: ClCharte.gris, hauteur: 1.45);
    return [
      Row(
        children: [
          for (final (onglet, libelle) in const [
            (KojiAuthTab.login, 'Connexion'),
            (KojiAuthTab.signup, 'Créer un compte'),
          ])
            Expanded(
              child: _OngletClient(
                libelle: libelle,
                choisi: _tab == onglet,
                onTap: () => setState(() => _tab = onglet),
              ),
            ),
        ],
      ),
      Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Text(isLogin ? 'Connexion' : 'Créer un compte', style: ClCharte.titre(22)),
      ),
      Text(
        isLogin
            ? 'Retrouvez vos devis, le suivi de vos travaux et vos messages.'
            : 'Créez votre espace pour suivre vos devis et vos travaux.',
        style: ClCharte.texte(14, hauteur: 1.5),
      ),
      // Google dans le navigateur (Android et iPhone) ; sur iPhone, Apple
      // d'abord (règle 4.8 de l'App Store).
      for (final fournisseur in fournisseurs)
        if (fournisseur == 'apple')
          _AppleButton(onTap: loading ? null : _apple, height: 48, radius: BorderRadius.zero)
        else
          _GoogleClientButton(
            label: isLogin ? 'Continuer avec Google' : "S'inscrire avec Google",
            onTap: loading ? null : _google,
          ),
      if (fournisseurs.isNotEmpty)
        Row(
          children: [
            const Expanded(child: Divider(color: ClCharte.ligne)),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Text('ou avec votre e-mail', style: gris),
            ),
            const Expanded(child: Divider(color: ClCharte.ligne)),
          ],
        ),
      ClChamp(
        label: 'Adresse e-mail',
        controller: _email,
        hint: 'vous@exemple.fr',
        keyboardType: TextInputType.emailAddress,
        textInputAction: TextInputAction.next,
        autofillHints: const [AutofillHints.email],
        onChanged: (_) => setState(() {}),
      ),
      ClChamp(
        label: 'Mot de passe',
        controller: _password,
        masque: _obscure,
        autofillHints: [isLogin ? AutofillHints.password : AutofillHints.newPassword],
        onChanged: (_) => setState(() {}),
        onSubmitted: (_) => isLogin ? _login() : _signup(),
        suffixe: IconButton(
          tooltip: _obscure ? 'Afficher' : 'Masquer',
          padding: EdgeInsets.zero,
          constraints: const BoxConstraints(minWidth: 40, minHeight: 24),
          style: IconButton.styleFrom(tapTargetSize: MaterialTapTargetSize.shrinkWrap),
          visualDensity: VisualDensity.compact,
          onPressed: () => setState(() => _obscure = !_obscure),
          icon: KojiIcon(_obscure ? KojiIcons.eye : KojiIcons.eyeOff, size: 19, color: ClCharte.gris),
        ),
      ),
      // Mêmes trois règles que le site, cochées en direct (audit n° 14 et 15).
      if (!isLogin)
        ClReglesMotDePasse(motDePasse: _password.text, email: _email.text),
      if (isLogin)
        Align(
          alignment: Alignment.centerRight,
          child: ClLien('Mot de passe oublié ?', onTap: _forgotPassword),
        )
      else
        _CaseConditions(
          cochee: _acceptedTerms,
          onChanged: (v) => setState(() => _acceptedTerms = v),
          ouvrir: _openUrl,
        ),
      ClBouton(
        isLogin ? 'Se connecter' : 'Créer mon compte',
        charge: loading,
        onPressed: _emailFormValid ? (isLogin ? _login : _signup) : null,
      ),
      // Koji (CLI-07) : un devis reçu par e-mail se signe dans l'app, sans
      // compte, avec le lien, l'identifiant et le mot de passe reçus.
      if (isLogin)
        Text.rich(
          TextSpan(children: [
            const TextSpan(text: 'Un devis à signer reçu par e-mail ou par SMS ? '),
            WidgetSpan(
              alignment: PlaceholderAlignment.baseline,
              baseline: TextBaseline.alphabetic,
              child: ClLien(
                "J'ai reçu un lien de signature",
                taille: 12,
                onTap: () => Navigator.of(context)
                    .push(MaterialPageRoute(builder: (_) => const ClientSignatureLienScreen())),
              ),
            ),
          ]),
          style: gris,
        ),
      _AutreAppClient(onTap: KojiAppConfig.otherAppUrl.isEmpty ? null : () => _openUrl(KojiAppConfig.otherAppUrl)),
      Text.rich(
        TextSpan(children: [
          const TextSpan(text: "Besoin d'aide ? "),
          WidgetSpan(
            alignment: PlaceholderAlignment.baseline,
            baseline: TextBaseline.alphabetic,
            child: ClLien(KojiAppConfig.supportEmail,
                taille: 12, onTap: () => _openUrl('mailto:${KojiAppConfig.supportEmail}')),
          ),
        ]),
        style: gris,
      ),
    ];
  }
}

/// Bandeau marine de la charte Client, mot-symbole sable, retour s'il y a
/// un écran derrière (comme « Retrouver mon projet »).
class _BandeauClient extends StatelessWidget {
  const _BandeauClient();

  @override
  Widget build(BuildContext context) {
    final retour = Navigator.of(context).canPop();
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Container(
        color: ClCharte.marine,
        padding: EdgeInsets.fromLTRB(16, MediaQuery.paddingOf(context).top + 18, 16, 18),
        alignment: Alignment.centerLeft,
        child: Row(children: [
          if (retour) ...[
            IconButton(
              tooltip: 'Retour',
              padding: EdgeInsets.zero,
              constraints: const BoxConstraints(minWidth: 40, minHeight: 32),
              icon: const Icon(Icons.chevron_left, color: ClCharte.sable, size: 28),
              onPressed: () => Navigator.of(context).maybePop(),
            ),
            const SizedBox(width: 4),
          ],
          const KojiWordmark(height: 13, color: ClCharte.sable),
        ]),
      ),
    );
  }
}

/// Onglet « Connexion » / « Créer un compte » : souligné marine quand choisi.
class _OngletClient extends StatelessWidget {
  const _OngletClient({required this.libelle, required this.choisi, required this.onTap});

  final String libelle;
  final bool choisi;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      selected: choisi,
      button: true,
      child: InkWell(
        onTap: onTap,
        child: Container(
          height: 42,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            border: Border(
              bottom: BorderSide(color: choisi ? ClCharte.marine : ClCharte.ligne, width: choisi ? 2 : 1),
            ),
          ),
          child: Text(libelle,
              style: ClCharte.texte(14,
                  graisse: choisi ? FontWeight.w600 : FontWeight.w400,
                  couleur: choisi ? ClCharte.marine : ClCharte.gris)),
        ),
      ),
    );
  }
}

/// « Continuer avec Google » dans la charte Client : cadre marine, carré.
class _GoogleClientButton extends StatelessWidget {
  const _GoogleClientButton({required this.label, required this.onTap});

  final String label;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      enabled: onTap != null,
      child: Material(
        color: ClCharte.blanc,
        shape: Border.all(color: ClCharte.marine),
        child: InkWell(
          onTap: onTap,
          child: SizedBox(
            height: 48,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                SvgPicture.string(_GoogleButton._logo, width: 20, height: 20),
                const SizedBox(width: 10),
                Text(label, style: ClCharte.texte(15, graisse: FontWeight.w600)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Case des conditions (jamais pré-cochée), liens et information RGPD.
class _CaseConditions extends StatelessWidget {
  const _CaseConditions({required this.cochee, required this.onChanged, required this.ouvrir});

  final bool cochee;
  final ValueChanged<bool> onChanged;
  final Future<void> Function(String url) ouvrir;

  @override
  Widget build(BuildContext context) {
    final lien = ClCharte.texte(13, graisse: FontWeight.w600)
        .copyWith(decoration: TextDecoration.underline, decorationColor: ClCharte.marine);
    return Semantics(
      checked: cochee,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          InkWell(
            onTap: () => onChanged(!cochee),
            child: Container(
              width: 20,
              height: 20,
              margin: const EdgeInsets.only(top: 2),
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: cochee ? ClCharte.marine : ClCharte.blanc,
                border: Border.all(color: ClCharte.marine, width: 1.5),
              ),
              child: cochee ? const KojiIcon(KojiIcons.check, size: 13, color: ClCharte.blanc, strokeWidth: 3) : null,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text.rich(
              TextSpan(children: [
                const TextSpan(text: "J'accepte les "),
                TextSpan(
                  text: "conditions d'utilisation",
                  style: lien,
                  recognizer: TapGestureRecognizer()
                    ..onTap = () => ouvrir('${KojiWebApiConfig.baseUrl}${ConditionsSite.courantes.lienConditions}'),
                ),
                const TextSpan(text: " et j'ai lu la "),
                TextSpan(
                  text: 'politique de confidentialité',
                  style: lien,
                  recognizer: TapGestureRecognizer()
                    ..onTap = () => ouvrir('${KojiWebApiConfig.baseUrl}${ConditionsSite.courantes.lienConfidentialite}'),
                ),
                const TextSpan(
                    text: '. Les contenus abusifs ou illicites sont interdits : '
                        'chacun peut les signaler, et leur auteur peut être suspendu.'),
                // Information RGPD (audit n° 13) : finalité, durée, droits.
                // Texte du site (conditions_site.dart).
                TextSpan(text: '\n\n${ConditionsSite.courantes.information}'),
              ]),
              style: ClCharte.texte(13, hauteur: 1.4),
            ),
          ),
        ],
      ),
    );
  }
}

/// « Vous êtes une entreprise ? Utilisez Koji Pro » : cadre fin, carré.
class _AutreAppClient extends StatelessWidget {
  const _AutreAppClient({required this.onTap});

  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: ClCharte.blanc,
      shape: Border.all(color: ClCharte.ligne),
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
          child: Row(
            children: [
              Expanded(child: Text('Vous êtes une entreprise ?', style: ClCharte.texte(14))),
              Text('Utilisez Koji Pro', style: ClCharte.texte(14, graisse: FontWeight.w600)),
              if (onTap != null) ...[
                const SizedBox(width: 6),
                const KojiIcon(KojiIcons.arrowRight, size: 16, color: ClCharte.marine, strokeWidth: 2.2),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// « Continuer avec Apple », the official button of sign_in_with_apple
/// (Apple logo and look as Apple requires), sized like the other buttons.
class _AppleButton extends StatelessWidget {
  const _AppleButton(
      {required this.onTap, required this.height, required this.radius});

  final VoidCallback? onTap;
  final double height;
  final BorderRadius radius;

  @override
  Widget build(BuildContext context) {
    return SignInWithAppleButton(
      text: 'Continuer avec Apple',
      height: height,
      borderRadius: radius,
      style: SignInWithAppleButtonStyle.black,
      onPressed: onTap,
    );
  }
}

class _GoogleButton extends StatelessWidget {
  const _GoogleButton({required this.label, required this.onTap});

  final String label;
  final VoidCallback? onTap;

  static const _logo =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">'
      '<path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/>'
      '<path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>'
      '<path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/>'
      '<path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/>'
      '</svg>';

  @override
  Widget build(BuildContext context) {
    final p = context.koji;
    return Material(
      color: p.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(13),
        side: BorderSide(
            color: p.isDark ? p.lineStrong : const Color(0xFFDAD5CC)),
      ),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(13),
        child: SizedBox(
          height: 54,
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              SvgPicture.string(_logo, width: 20, height: 20),
              const SizedBox(width: 11),
              Text(
                label,
                style: TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w700,
                  color: p.heading,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
