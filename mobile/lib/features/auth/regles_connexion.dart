import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/app/koji_web_api_config.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/features/auth/conditions_site.dart';

export 'package:koji/features/auth/conditions_site.dart' show informationRgpd;

// Règles de connexion et d'inscription communes aux deux apps (audit du
// 1er déc. 2026, lot E) : mêmes règles du mot de passe que le site
// (lib/password-rules.js), reconnaissance des erreurs de Supabase, accord
// aux conditions avec l'information RGPD (lib/consentement-inscription.js).

/// Les trois règles affichées sous le champ et cochées en direct, mêmes
/// libellés que le site (REGLES_MOT_DE_PASSE de lib/password-rules.js).
const reglesMotDePasse = <(String, String)>[
  ('longueur', '8 caractères au moins'),
  ('lettreChiffre', 'Une lettre et un chiffre'),
  ('pasEmail', 'Pas votre e-mail ni « koji »'),
];

/// Chaque règle respectée ou non (verifierMotDePasse du site).
Map<String, bool> verifierMotDePasse(String motDePasse, [String email = '']) {
  final bas = motDePasse.toLowerCase();
  final local = email.trim().split('@').first.toLowerCase();
  return {
    'longueur': motDePasse.length >= 8,
    'lettreChiffre': RegExp(r'\p{L}', unicode: true).hasMatch(motDePasse) &&
        RegExp(r'\d').hasMatch(motDePasse),
    'pasEmail': motDePasse.isNotEmpty &&
        !bas.contains('koji') &&
        !(local.length >= 3 && bas.contains(local)),
  };
}

/// Erreur du mot de passe choisi, ou nul : 8 caractères, une lettre et un
/// chiffre, ni l'e-mail ni « koji » (audit n° 14 et 15).
String? regleMotDePasse(String motDePasse, [String email = '']) {
  final r = verifierMotDePasse(motDePasse, email);
  if (r['longueur'] != true) {
    return 'Le mot de passe doit contenir au moins 8 caractères.';
  }
  if (r['lettreChiffre'] != true) {
    return 'Le mot de passe doit contenir au moins une lettre et un chiffre.';
  }
  if (r['pasEmail'] != true) {
    return 'Le mot de passe ne doit contenir ni votre e-mail ni « koji ».';
  }
  return null;
}

/// Les trois règles du mot de passe, cochées au fur et à mesure de la
/// saisie, dans la charte Client (comme `.kc-auth-regles` du site, audit
/// n° 15) : carré vide, puis carré marine quand la règle est respectée.
class ClReglesMotDePasse extends StatelessWidget {
  const ClReglesMotDePasse({super.key, required this.motDePasse, this.email = ''});

  final String motDePasse;
  final String email;

  @override
  Widget build(BuildContext context) {
    final r = verifierMotDePasse(motDePasse, email);
    return Semantics(
      label: 'Règles du mot de passe',
      container: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final (id, libelle) in reglesMotDePasse)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(
                children: [
                  Container(
                    key: ValueKey('regle-$id-${r[id] == true ? 'ok' : 'non'}'),
                    width: 14,
                    height: 14,
                    padding: const EdgeInsets.all(3),
                    decoration: BoxDecoration(
                      color: ClCharte.blanc,
                      border: Border.all(
                          color: r[id] == true
                              ? ClCharte.marine
                              : const Color(0xFFB9BBC6)),
                    ),
                    child: r[id] == true
                        ? const ColoredBox(color: ClCharte.marine)
                        : null,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(libelle,
                        style: ClCharte.texte(13,
                            couleur: r[id] == true
                                ? ClCharte.marine
                                : ClCharte.gris)),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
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

/// Première connexion avec Google ou Apple : l'espace Koji se crée seulement
/// avec l'accord aux conditions (case jamais pré-cochée). Vrai si accepté.
/// Les liens et l'information sont ceux du site (conditions_site.dart).
/// [titre] et [bouton] : autres mots quand l'espace existe déjà
/// ([exigerAccord]).
Future<bool> demanderConsentement(
  BuildContext context, {
  String titre = 'Créer votre espace Koji',
  String bouton = 'Créer mon espace',
  String annuler = 'Annuler',
}) async {
  var coche = false;
  final conditions = ConditionsSite.courantes;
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
        title: Text(titre),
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
                            ..onTap =
                                () => ouvrir(conditions.lienConditions),
                        ),
                        const TextSpan(text: ' et la '),
                        TextSpan(
                          text: 'politique de confidentialité',
                          style: const TextStyle(
                              decoration: TextDecoration.underline),
                          recognizer: TapGestureRecognizer()
                            ..onTap =
                                () => ouvrir(conditions.lienConfidentialite),
                        ),
                        const TextSpan(text: ' de Koji.'),
                      ])),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(conditions.information,
                  style: const TextStyle(fontSize: 12)),
            ],
          ),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(annuler)),
          TextButton(
            onPressed: coche ? () => Navigator.pop(ctx, true) : null,
            child: Text(bouton),
          ),
        ],
      ),
    ),
  );
  return r == true;
}

/// Espace déjà ouvert, mais compte sans accord enregistré (compte d'avant le
/// 2 déc. 2026, espace créé par une app qui ne transmettait pas l'accord) :
/// l'app le demande avec les conditions du site et l'enregistre (décision du
/// 5 déc. 2026). Vrai si l'on peut continuer : rien à demander, accord
/// donné, ou site injoignable (la demande reviendra). Faux si la personne
/// refuse : l'appelant ferme alors la session.
Future<bool> exigerAccord(BuildContext context, KojiWebApiClient web) async {
  if (!await accordRequis(web)) return true;
  if (!context.mounted) return true;
  final accepte = await demanderConsentement(
    context,
    titre: 'Conditions de Koji',
    bouton: 'Accepter et continuer',
    annuler: 'Me déconnecter',
  );
  if (!accepte) return false;
  try {
    await enregistrerAccord(web);
  } catch (e) {
    // Non enregistré (réseau) : redemandé à la prochaine ouverture.
    debugPrint('Accord non enregistré : $e');
  }
  return true;
}
