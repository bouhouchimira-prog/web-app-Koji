import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:koji/app/koji_web_api_config.dart';

// Règles de connexion et d'inscription communes aux deux apps (audit du
// 1er déc. 2026, lot E) : mêmes règles du mot de passe que le site
// (lib/password-rules.js), reconnaissance des erreurs de Supabase, accord
// aux conditions avec l'information RGPD (lib/consentement-inscription.js).

/// Erreur du mot de passe choisi, ou nul : 8 caractères, une lettre et un
/// chiffre, ni l'e-mail ni « koji » (audit n° 14 et 15).
String? regleMotDePasse(String motDePasse, [String email = '']) {
  if (motDePasse.length < 8) {
    return 'Le mot de passe doit contenir au moins 8 caractères.';
  }
  if (!RegExp(r'\p{L}', unicode: true).hasMatch(motDePasse) ||
      !RegExp(r'\d').hasMatch(motDePasse)) {
    return 'Le mot de passe doit contenir au moins une lettre et un chiffre.';
  }
  final bas = motDePasse.toLowerCase();
  final local = email.split('@').first.toLowerCase();
  if (bas.contains('koji') || (local.length >= 3 && bas.contains(local))) {
    return 'Le mot de passe ne doit contenir ni votre e-mail ni « koji ».';
  }
  return null;
}

String _message(Object e) =>
    (e is AuthException ? e.message : e.toString()).toLowerCase();

/// Supabase a refusé l'e-mail ou le mot de passe.
bool identifiantsRefuses(Object e) =>
    _message(e).contains('invalid login credentials') ||
    (e is AuthException && e.code == 'invalid_credentials');

/// Compte de l'app dont l'adresse n'est pas encore confirmée.
bool adresseNonConfirmee(Object e) =>
    _message(e).contains('email not confirmed') ||
    (e is AuthException && e.code == 'email_not_confirmed');

/// Compte suspendu par l'équipe (Supabase : utilisateur banni).
bool compteBanni(Object e) =>
    (e is AuthException && e.code == 'user_banned') ||
    _message(e).contains('user is banned');

const messageSuspenduApp =
    'Ce compte est suspendu. Écrivez à contact@getkoji.io.';

/// Information RGPD courte, sous la case (même texte que le site,
/// INFORMATION_RGPD de lib/consentement-inscription.js).
const informationRgpd =
    'Koji utilise votre nom et votre adresse e-mail pour créer votre espace, '
    'transmettre vos demandes aux entreprises que vous choisissez et suivre '
    'vos projets. Vos données sont gardées tant que votre compte existe et '
    'effacées sous 30 jours après une demande de suppression ; les devis '
    "signés et les factures restent chez l'entreprise pendant la durée "
    'légale. Vous pouvez les consulter, les corriger, les télécharger ou les '
    'supprimer depuis Paramètres › Mes données, ou en écrivant à '
    'contact@getkoji.io.';

/// Première connexion avec Google ou Apple : l'espace Koji se crée seulement
/// avec l'accord aux conditions (case jamais pré-cochée). Vrai si accepté.
Future<bool> demanderConsentement(BuildContext context) async {
  var coche = false;
  Future<void> ouvrir(String chemin) async {
    try {
      await launchUrl(Uri.parse('${KojiWebApiConfig.baseUrl}$chemin'),
          mode: LaunchMode.externalApplication);
    } catch (_) {}
  }

  final r = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setD) => AlertDialog(
        title: const Text('Créer votre espace Koji'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Checkbox(
                    value: coche,
                    onChanged: (v) => setD(() => coche = v ?? false),
                  ),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.only(top: 12),
                      child: Text.rich(TextSpan(children: [
                        const TextSpan(text: "J'accepte les "),
                        TextSpan(
                          text: "conditions d'utilisation",
                          style: const TextStyle(
                              decoration: TextDecoration.underline),
                          recognizer: TapGestureRecognizer()
                            ..onTap = () =>
                                ouvrir('/legal/conditions-particuliers'),
                        ),
                        const TextSpan(text: ' et la '),
                        TextSpan(
                          text: 'politique de confidentialité',
                          style: const TextStyle(
                              decoration: TextDecoration.underline),
                          recognizer: TapGestureRecognizer()
                            ..onTap = () => ouvrir('/legal/confidentialite'),
                        ),
                        const TextSpan(text: ' de Koji.'),
                      ])),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              const Text(informationRgpd, style: TextStyle(fontSize: 12)),
            ],
          ),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Annuler')),
          TextButton(
            onPressed: coche ? () => Navigator.pop(ctx, true) : null,
            child: const Text('Créer mon espace'),
          ),
        ],
      ),
    ),
  );
  return r == true;
}
