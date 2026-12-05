import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/features/auth/regles_connexion.dart' show exigerAccord;
import 'package:koji/design/koji_page.dart';
import 'package:koji/design/koji_widgets.dart';

/// Separate login for the Marketplace module specifically: it talks to
/// koji-web's own particulier accounts (identifiant/mot de passe), a
/// different identity system from this app's own Supabase-Auth session or
/// its per-chantier access-code login — a particulier already signed into
/// Koji is not automatically signed into the Marketplace. See
/// lib/app/koji_web_api_client.dart for why.
///
/// « Mot de passe oublié ? » reprend la page /forgot-password?type=particulier
/// du site : même appel, même message neutre (jamais « ce compte n'existe
/// pas »). Le lien reçu par e-mail ouvre /set-password sur le site ; on
/// revient ensuite ici se connecter avec le nouveau mot de passe.
class MarketplaceLoginScreen extends ConsumerStatefulWidget {
  const MarketplaceLoginScreen({super.key});

  @override
  ConsumerState<MarketplaceLoginScreen> createState() =>
      _MarketplaceLoginScreenState();
}

final _emailRe = RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$');

class _MarketplaceLoginScreenState
    extends ConsumerState<MarketplaceLoginScreen> {
  final _identifier = TextEditingController();
  final _password = TextEditingController();
  final _emailOubli = TextEditingController();
  bool _loading = false;
  String? _error;

  // « Mot de passe oublié » : formulaire affiché, message du site.
  bool _oubli = false;
  bool _envoiOubli = false;
  String _messageOubli = '';

  @override
  void dispose() {
    _identifier.dispose();
    _password.dispose();
    _emailOubli.dispose();
    super.dispose();
  }

  bool get _formValid =>
      _identifier.text.trim().isNotEmpty && _password.text.isNotEmpty;

  Future<void> _submit() async {
    if (!_formValid || _loading) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      await ref
          .read(kojiWebApiClientProvider)
          .login(identifier: _identifier.text.trim(), password: _password.text);
      if (!mounted) return;
      // Compte sans accord enregistré : demandé avant d'ouvrir l'espace.
      final web = ref.read(kojiWebApiClientProvider);
      if (!await exigerAccord(context, web)) {
        await web.logout();
        return;
      }
      if (!mounted) return;
      context.go('/client-home');
    } on KojiWebApiException catch (e) {
      setState(() => _error = e.message);
    } catch (_) {
      setState(() => _error = 'Connexion impossible, réessayez.');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _ouvrirOubli() {
    // L'e-mail déjà tapé sert de point de départ (pas un identifiant).
    final saisi = _identifier.text.trim();
    if (_emailOubli.text.isEmpty && _emailRe.hasMatch(saisi)) {
      _emailOubli.text = saisi;
    }
    setState(() {
      _oubli = true;
      _messageOubli = '';
    });
  }

  Future<void> _envoyerOubli() async {
    final email = _emailOubli.text.trim();
    if (email.isEmpty || _envoiOubli) return;
    setState(() {
      _envoiOubli = true;
      _messageOubli = '';
    });
    try {
      final message = await ref
          .read(kojiWebApiClientProvider)
          .demanderReinitialisationParticulier(email);
      if (mounted) setState(() => _messageOubli = message);
    } catch (_) {
      if (mounted) {
        setState(() => _messageOubli = 'Une erreur est survenue. Réessayez.');
      }
    } finally {
      if (mounted) setState(() => _envoiOubli = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(_oubli ? 'Mot de passe oublié' : 'Se connecter')),
      body: _oubli ? _pageOubli(context) : _pageConnexion(context),
    );
  }

  Widget _pageConnexion(BuildContext context) {
    return KojiPage(
      title: 'Publiez votre chantier',
      subtitle:
          'Connectez-vous avec votre compte Koji (particulier) pour accéder'
          ' au Radar des Chantiers.',
      main: [
        KojiCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              KojiField(
                label: 'E-mail',
                controller: _identifier,
                keyboardType: TextInputType.emailAddress,
                textInputAction: TextInputAction.next,
              ),
              const SizedBox(height: 14),
              KojiField(
                label: 'Mot de passe',
                controller: _password,
                obscure: true,
                textInputAction: TextInputAction.done,
                onSubmitted: (_) => _submit(),
              ),
              Align(
                alignment: Alignment.centerRight,
                child: TextButton(
                  onPressed: _ouvrirOubli,
                  child: const Text('Mot de passe oublié ?'),
                ),
              ),
              if (_error != null) ...[
                const SizedBox(height: 4),
                Text(_error!, style: const TextStyle(color: Colors.red)),
              ],
              const SizedBox(height: 12),
              KojiButton(
                label: 'Se connecter',
                expand: true,
                loading: _loading,
                onPressed: _formValid ? _submit : null,
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _pageOubli(BuildContext context) {
    return KojiPage(
      title: 'Mot de passe oublié',
      subtitle: 'Entrez votre email pour recevoir un lien de réinitialisation.',
      main: [
        KojiCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              KojiField(
                label: 'E-mail',
                controller: _emailOubli,
                keyboardType: TextInputType.emailAddress,
                textInputAction: TextInputAction.send,
                onSubmitted: (_) => _envoyerOubli(),
              ),
              if (_messageOubli.isNotEmpty) ...[
                const SizedBox(height: 12),
                Semantics(liveRegion: true, child: Text(_messageOubli)),
                const SizedBox(height: 6),
                const Text(
                  "Ouvrez le lien de l'e-mail : vous choisissez votre nouveau "
                  'mot de passe sur le site Koji, puis revenez ici vous '
                  'connecter.',
                ),
              ],
              const SizedBox(height: 20),
              ListenableBuilder(
                listenable: _emailOubli,
                builder: (context, _) => KojiButton(
                  label: _envoiOubli ? 'Envoi...' : 'Envoyer le lien',
                  expand: true,
                  loading: _envoiOubli,
                  onPressed:
                      _emailOubli.text.trim().isEmpty ? null : _envoyerOubli,
                ),
              ),
              const SizedBox(height: 8),
              KojiButton(
                label: 'Retour à la connexion',
                variant: KojiButtonVariant.secondary,
                expand: true,
                onPressed: () => setState(() => _oubli = false),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
