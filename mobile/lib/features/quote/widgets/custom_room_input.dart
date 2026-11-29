import 'package:flutter/material.dart';
import 'package:koji/apps/entreprise/pro_home/pro_da.dart';

class CustomRoomInput extends StatefulWidget {
  final TextEditingController controller;
  final VoidCallback onAdd;

  const CustomRoomInput({
    super.key,
    required this.controller,
    required this.onAdd,
  });

  @override
  State<CustomRoomInput> createState() => _CustomRoomInputState();
}

class _CustomRoomInputState extends State<CustomRoomInput> {
  bool _hasText = false;

  @override
  void initState() {
    super.initState();
    _hasText = widget.controller.text.trim().isNotEmpty;
    widget.controller.addListener(_handleChange);
  }

  @override
  void dispose() {
    widget.controller.removeListener(_handleChange);
    super.dispose();
  }

  void _handleChange() {
    final hasText = widget.controller.text.trim().isNotEmpty;
    if (hasText != _hasText) {
      setState(() => _hasText = hasText);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        borderRadius: BorderRadius.circular(2),
        
      ),
      child: Column(
        children: [
          const Row(
            children: [
              Icon(Icons.input, size: 20, color: ProC.encre),
              SizedBox(width: 12),
              Text(
                "Ajouter une pièce",
                style: TextStyle(
                  fontWeight: FontWeight.w600,
                  fontSize: 16,
                  color: ProC.encre,
                ),
              )
            ],
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: widget.controller,
                  decoration: InputDecoration(
                    hintText: 'Ex: Buanderie, Garage...',
                    hintStyle: const TextStyle(
                      color: ProC.gris,
                      fontSize: 14,
                    ),
                    contentPadding: const EdgeInsets.symmetric(
                        horizontal: 16, vertical: 12),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(2),
                      borderSide: const BorderSide(color: ProC.trait),
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(2),
                      borderSide: const BorderSide(color: ProC.trait),
                    ),
                    focusedBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(2),
                      borderSide: const BorderSide(color: ProC.encre),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 12),
              AnimatedContainer(
                duration: const Duration(milliseconds: 200),
                decoration: BoxDecoration(
                  color: _hasText
                      ? ProC.encre
                      : ProC.trait,
                  borderRadius: BorderRadius.circular(2),
                ),
                child: IconButton(
                  icon: Icon(
                    Icons.add,
                    color: _hasText
                        ? Theme.of(context).colorScheme.surface
                        : ProC.gris,
                  ),
                  onPressed: _hasText ? widget.onAdd : null,
                ),
              ),
            ],
          )
        ],
      ),
    );
  }
}
