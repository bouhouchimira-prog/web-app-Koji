import 'package:flutter/material.dart';

import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_icons.dart';

const _unknownOption = 'Je ne sais pas';
const _otherOption = 'Autre, précisez';

/// Port of components/ChoiceList.jsx — the assistant's "proposer_choix"
/// tool renders as this, never big side-by-side cards. `onSubmit` receives
/// the exact text to send back into the chat, same as if the particulier had
/// typed it (selected labels joined with ", ", koji-web's own separator for
/// this chat engine — see ChoiceList.jsx's `separator` default).
///
/// Charte Koji Client (audit F5, 5 déc.) : riz, marine, blanc, coins carrés,
/// ni ombre ni dégradé, comme `.choice-list` du site (radar-client.css).
/// Seule l'app Koji (assistant du particulier) l'utilise.
class MarketplaceChoiceList extends StatefulWidget {
  const MarketplaceChoiceList({
    super.key,
    required this.question,
    required this.options,
    required this.multiple,
    this.allowUnknown = true,
    this.allowOther = true,
    required this.onSubmit,
    this.disabled = false,
  });

  final String question;
  final List<String> options;
  final bool multiple;
  final bool allowUnknown;
  final bool allowOther;
  final bool disabled;
  final ValueChanged<String> onSubmit;

  @override
  State<MarketplaceChoiceList> createState() => _MarketplaceChoiceListState();
}

class _MarketplaceChoiceListState extends State<MarketplaceChoiceList> {
  final Set<String> _selected = {};
  bool _otherOpen = false;
  final _otherController = TextEditingController();

  @override
  void dispose() {
    _otherController.dispose();
    super.dispose();
  }

  List<String> get _allOptions => [
        ...widget.options,
        if (widget.allowUnknown) _unknownOption,
        if (widget.allowOther) _otherOption,
      ];

  void _submitWith(List<String> labels) {
    final text = labels.join(', ');
    if (text.trim().isEmpty) return;
    widget.onSubmit(text);
  }

  void _toggle(String option) {
    if (widget.disabled) return;
    if (option == _otherOption) {
      setState(() {
        if (_otherOpen) {
          _otherOpen = false;
          _otherController.clear();
        } else {
          _otherOpen = true;
          _selected.clear();
        }
      });
      return;
    }
    if (!widget.multiple) {
      _submitWith([option]);
      return;
    }
    setState(() {
      if (option == _unknownOption) {
        if (_selected.contains(_unknownOption)) {
          _selected.clear();
        } else {
          _selected
            ..clear()
            ..add(_unknownOption);
        }
        _otherOpen = false;
        return;
      }
      _selected.remove(_unknownOption);
      if (_selected.contains(option)) {
        _selected.remove(option);
      } else {
        _selected.add(option);
      }
    });
  }

  void _validate() {
    final otherText = _otherController.text.trim();
    if (_otherOpen && otherText.isNotEmpty) {
      _submitWith([otherText]);
      return;
    }
    if (_selected.isNotEmpty) _submitWith(_selected.toList());
  }

  @override
  Widget build(BuildContext context) {
    final otherText = _otherController.text.trim();
    final count = _selected.length + (_otherOpen && otherText.isNotEmpty ? 1 : 0);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (widget.question.isNotEmpty) ...[
          Text(widget.question,
              style: ClCharte.texte(14, graisse: FontWeight.w700)),
          const SizedBox(height: 8),
        ],
        // Comme le site (audit C1).
        if (widget.multiple) ...[
          Text('Plusieurs choix possibles.',
              style: ClCharte.texte(13, couleur: ClCharte.gris)),
          const SizedBox(height: 8),
        ],
        for (final option in _allOptions) ...[
          _ChoiceRow(
            label: option,
            selected: option == _otherOption
                ? _otherOpen
                : _selected.contains(option),
            // Choix unique : annoncé comme un groupe exclusif (audit F8).
            exclusif: !widget.multiple && option != _otherOption,
            onTap: () => _toggle(option),
          ),
          const SizedBox(height: 6),
        ],
        if (_otherOpen) ...[
          const SizedBox(height: 2),
          Container(
            decoration: BoxDecoration(
              color: ClCharte.blanc,
              border: Border.all(color: ClCharte.marine),
            ),
            child: TextField(
              controller: _otherController,
              enabled: !widget.disabled,
              autofocus: true,
              onChanged: (_) => setState(() {}),
              onSubmitted: (_) => _validate(),
              cursorColor: ClCharte.marine,
              style: ClCharte.texte(14),
              decoration: InputDecoration(
                isDense: true,
                filled: false,
                hintText: 'Précisez…',
                hintStyle: ClCharte.texte(14, couleur: ClCharte.gris),
                contentPadding: const EdgeInsets.fromLTRB(12, 12, 12, 12),
                border: InputBorder.none,
                enabledBorder: InputBorder.none,
                focusedBorder: InputBorder.none,
                disabledBorder: InputBorder.none,
              ),
            ),
          ),
        ],
        if (widget.multiple || _otherOpen) ...[
          const SizedBox(height: 10),
          ClBouton(
            'Valider ma sélection'
            '${widget.multiple && count > 0 ? ' ($count)' : ''} →',
            onPressed: widget.disabled || count == 0 ? null : _validate,
          ),
        ],
      ],
    );
  }
}

class _ChoiceRow extends StatelessWidget {
  const _ChoiceRow({
    required this.label,
    required this.selected,
    required this.onTap,
    this.exclusif = false,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final bool exclusif;

  @override
  Widget build(BuildContext context) {
    // Accessibilité (lot D, audit F8) : l'état coché est annoncé.
    // Ligne `.choice-list-row` du site : blanc, filet clair, marine (2 px)
    // une fois choisie ; case carrée marine.
    return Semantics(
      checked: selected,
      inMutuallyExclusiveGroup: exclusif,
      button: true,
      label: label,
      excludeSemantics: true,
      child: Material(
        color: ClCharte.blanc,
        child: InkWell(
          onTap: onTap,
          child: Container(
            constraints: const BoxConstraints(minHeight: 44),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              border: Border.all(
                color: selected ? ClCharte.marine : ClCharte.ligne,
                width: selected ? 2 : 1,
              ),
            ),
            child: Row(
              children: [
                Container(
                  width: 20,
                  height: 20,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: selected ? ClCharte.marine : ClCharte.blanc,
                    border: Border.all(color: ClCharte.marine, width: 1.5),
                  ),
                  child: selected
                      ? const KojiIcon(KojiIcons.check,
                          size: 13, color: ClCharte.blanc, strokeWidth: 3)
                      : null,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(label,
                      style: ClCharte.texte(14, graisse: FontWeight.w600)),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
