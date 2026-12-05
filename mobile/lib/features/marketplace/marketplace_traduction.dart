import 'package:flutter/material.dart';

import 'package:koji/design/koji_client_charte.dart';

// Message traduit par l'entreprise avant l'envoi (maquette CLI-03) : le site
// joint `traduction` { langue, original, sens } (lib/traduction-messages.js).
// Sous la bulle : « traduit du portugais · voir l'original » ; un appui
// montre l'original. Même mention dans Messages et sur la fiche d'une demande.

/// `traduction` d'un message quand il porte un original, sinon null.
Map<dynamic, dynamic>? traductionDuMessage(Map<dynamic, dynamic> message) {
  final t = message['traduction'];
  if (t is! Map) return null;
  final original = t['original'];
  return original is String && original.trim().isNotEmpty ? t : null;
}

class MentionTraduction extends StatefulWidget {
  const MentionTraduction({
    super.key,
    required this.traduction,
    this.envoyee = false,
  });

  /// `{ langue, original, sens }` du site.
  final Map<dynamic, dynamic> traduction;

  /// Bulle marine (message du particulier) : texte clair.
  final bool envoyee;

  @override
  State<MentionTraduction> createState() => _MentionTraductionState();
}

class _MentionTraductionState extends State<MentionTraduction> {
  bool _voir = false;

  String _s(dynamic v) => v is String ? v.trim() : '';

  @override
  Widget build(BuildContext context) {
    final t = widget.traduction;
    final couleur = widget.envoyee ? ClCharte.clair : ClCharte.gris;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        if (_voir)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Text('Original : ${_s(t['original'])}',
                textDirection: t['sens'] == 'rtl' ? TextDirection.rtl : null,
                style: ClCharte.texte(13, couleur: couleur, hauteur: 1.45)),
          ),
        Semantics(
          button: true,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => setState(() => _voir = !_voir),
            child: Text.rich(
              TextSpan(children: [
                TextSpan(text: 'traduit du ${_s(t['langue'])} · '),
                TextSpan(
                  text: _voir ? "masquer l'original" : "voir l'original",
                  style: const TextStyle(decoration: TextDecoration.underline),
                ),
              ]),
              style: ClCharte.texte(11, couleur: couleur),
            ),
          ),
        ),
      ],
    );
  }
}
