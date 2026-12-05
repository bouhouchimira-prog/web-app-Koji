import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/app/koji_web_api_config.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/features/auth/conditions_site.dart';

// « Recevoir les propositions » (maquette CLI-01, audit messagerie n° 3,
// auth n° 12), dans l'app Koji : un visiteur sans compte qui lance l'analyse
// ou publie son projet crée ici son espace Koji, sans quitter l'assistant ni
// perdre ce qu'il lui a dit. Prénom, e-mail, accord jamais pré-coché, puis
// un code reçu par e-mail : pas de mot de passe. Même parcours et mêmes
// textes que le site (components/InscriptionPublication.jsx,
// lib/consentement-inscription.js) : /api/auth/particulier-inscription,
// /api/auth/particulier-code, puis /verifier, qui ouvre la session.

final _emailValide = RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$');

/// Ouvre l'étape ; vrai quand la session du site est ouverte (l'action
/// interrompue peut reprendre), faux si la personne ferme.
Future<bool> demanderInscriptionPublication(BuildContext context,
    {String action = 'recevoir les propositions'}) async {
  final ok = await Navigator.of(context).push<bool>(MaterialPageRoute(
    fullscreenDialog: true,
    builder: (_) => InscriptionPublicationScreen(action: action),
  ));
  return ok == true;
}

class InscriptionPublicationScreen extends ConsumerStatefulWidget {
  const InscriptionPublicationScreen(
      {super.key, this.action = 'recevoir les propositions'});

  /// Ce que la personne voulait faire (« lancer l'analyse de votre projet »).
  final String action;

  @override
  ConsumerState<InscriptionPublicationScreen> createState() =>
      _InscriptionPublicationScreenState();
}

class _InscriptionPublicationScreenState
    extends ConsumerState<InscriptionPublicationScreen> {
  final _prenom = TextEditingController();
  final _email = TextEditingController();
  final _code = TextEditingController();
  bool _accord = false;
  bool _etapeCode = false;
  bool _envoi = false;
  String _erreur = '';

  @override
  void dispose() {
    _prenom.dispose();
    _email.dispose();
    _code.dispose();
    super.dispose();
  }

  KojiWebApiClient get _api => ref.read(kojiWebApiClientProvider);

  String _message(Object e, String defaut) =>
      e is KojiWebApiException && e.message.trim().isNotEmpty ? e.message : defaut;

  Future<void> _demanderCode() async {
    final email = _email.text.trim();
    if (_prenom.text.trim().isEmpty) {
      setState(() => _erreur = 'Indiquez votre prénom.');
      return;
    }
    if (!_emailValide.hasMatch(email)) {
      setState(() => _erreur = 'Saisissez une adresse e-mail valide.');
      return;
    }
    if (!_accord) {
      setState(() => _erreur = "Cochez la case d'accord pour continuer.");
      return;
    }
    setState(() {
      _envoi = true;
      _erreur = '';
    });
    try {
      await _api.inscriptionParticulier(
          email: email,
          prenom: _prenom.text.trim(),
          // Version des conditions que l'app a montrées.
          versionConditions: ConditionsSite.courantes.version);
      await _api.demanderCodeParticulier(email);
      if (!mounted) return;
      setState(() {
        _code.clear();
        _etapeCode = true;
      });
    } catch (e) {
      if (mounted) {
        setState(() =>
            _erreur = _message(e, "L'envoi n'a pas abouti. Réessayez."));
      }
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  Future<void> _verifier() async {
    if (_code.text.length != 6 || _envoi) return;
    setState(() {
      _envoi = true;
      _erreur = '';
    });
    try {
      await _api.connexionParCode(email: _email.text.trim(), code: _code.text);
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _erreur = _message(e, 'Code incorrect ou expiré.');
        _code.clear();
        _envoi = false;
      });
    }
  }

  Future<void> _ouvrir(String chemin) async {
    try {
      await launchUrl(Uri.parse('${KojiWebApiConfig.baseUrl}$chemin'),
          mode: LaunchMode.externalApplication);
    } catch (_) {/* le lien reste lisible */}
  }

  @override
  Widget build(BuildContext context) {
    final erreur = _erreur.isEmpty
        ? null
        : Semantics(
            liveRegion: true,
            child: Text(_erreur,
                style: ClCharte.texte(13, graisse: FontWeight.w600)),
          );
    if (_etapeCode) {
      return ClEcran(
        titre: 'Code reçu par e-mail',
        onRetour: _envoi ? null : () => Navigator.of(context).pop(false),
        corps: ClCorps(children: [
          Text(
              "Un code à 6 chiffres vient d'être envoyé à ${_email.text.trim()}. "
              'Il est valable 10 minutes.',
              style: ClCharte.texte(14, hauteur: 1.5)),
          ClChamp(
            label: 'Code',
            controller: _code,
            keyboardType: TextInputType.number,
            textInputAction: TextInputAction.done,
            onChanged: (v) {
              final chiffres = v.replaceAll(RegExp(r'\D'), '');
              final propre =
                  chiffres.length > 6 ? chiffres.substring(0, 6) : chiffres;
              if (propre != v) _code.text = propre;
              setState(() => _erreur = '');
            },
            onSubmitted: (_) => _verifier(),
          ),
          if (erreur != null) erreur,
          ClBouton('Continuer',
              charge: _envoi,
              onPressed: _code.text.length == 6 ? _verifier : null),
          Wrap(spacing: 16, children: [
            ClLien('Renvoyer un code',
                taille: 12, onTap: () => _envoi ? null : _demanderCode()),
            ClLien("Changer d'adresse",
                taille: 12,
                onTap: () => setState(() {
                      _etapeCode = false;
                      _erreur = '';
                    })),
          ]),
          Text('Rien reçu ? Regardez dans les indésirables.',
              style: ClCharte.texte(12, couleur: ClCharte.gris)),
        ]),
      );
    }
    return ClEcran(
      titre: 'Recevoir les propositions',
      onRetour: _envoi ? null : () => Navigator.of(context).pop(false),
      corps: ClCorps(children: [
        Text(
            'Pour ${widget.action}, créez votre espace Koji : les entreprises '
            'vous répondent là, et vous retrouvez votre projet. Pas de mot de '
            'passe, un code arrive par e-mail. Votre projet est gardé.',
            style: ClCharte.texte(14, hauteur: 1.5)),
        ClChamp(
          label: 'Prénom',
          controller: _prenom,
          autofillHints: const [AutofillHints.givenName],
          textInputAction: TextInputAction.next,
          onChanged: (_) => setState(() => _erreur = ''),
        ),
        ClChamp(
          label: 'Adresse e-mail',
          controller: _email,
          hint: 'vous@exemple.fr',
          keyboardType: TextInputType.emailAddress,
          autofillHints: const [AutofillHints.email],
          textInputAction: TextInputAction.done,
          onChanged: (_) => setState(() => _erreur = ''),
        ),
        // Accord jamais pré-coché (lib/consentement-inscription.js).
        ClCase(
          cochee: _accord,
          onChanged: _envoi
              ? null
              : (v) => setState(() {
                    _accord = v;
                    _erreur = '';
                  }),
          label: "J'accepte les conditions et j'ai lu la politique de "
              "confidentialité. Mon adresse n'est jamais montrée aux "
              'entreprises avant une visite confirmée.',
        ),
        Padding(
          padding: const EdgeInsets.only(left: 30),
          child: Wrap(spacing: 14, children: [
            ClLien('Lire les conditions',
                taille: 12,
                onTap: () => _ouvrir(ConditionsSite.courantes.lienConditions)),
            ClLien('Lire la politique de confidentialité',
                taille: 12,
                onTap: () =>
                    _ouvrir(ConditionsSite.courantes.lienConfidentialite)),
          ]),
        ),
        Text(ConditionsSite.courantes.information,
            style: ClCharte.texte(12, couleur: ClCharte.gris, hauteur: 1.5)),
        if (erreur != null) erreur,
        ClBouton('Recevoir mon code',
            charge: _envoi, onPressed: _accord ? _demanderCode : null),
        Text('Déjà un compte ? Le code vous connecte aussi.',
            style: ClCharte.texte(12, couleur: ClCharte.gris)),
      ]),
    );
  }
}
