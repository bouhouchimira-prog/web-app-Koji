import 'package:flutter/material.dart';
import 'package:koji/core/message_erreur.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:koji/features/quote/model/library_ouvrage.dart';
import 'package:koji/features/quote/ouvrage_library_form_screen.dart';
import 'package:koji/features/quote/repository/ouvrage_library_repository.dart';
import 'package:koji/apps/entreprise/pro_home/pro_da.dart';
import 'package:koji/apps/entreprise/devis/devis_guide.dart';

class OuvrageLibraryScreen extends ConsumerStatefulWidget {
  /// When true, tapping an ouvrage pops with the selected [LibraryOuvrage] so
  /// the caller can insert it into the current chantier.
  final bool pickMode;

  const OuvrageLibraryScreen({super.key, this.pickMode = false});

  @override
  ConsumerState<OuvrageLibraryScreen> createState() =>
      _OuvrageLibraryScreenState();
}

class _OuvrageLibraryScreenState extends ConsumerState<OuvrageLibraryScreen> {
  final TextEditingController _searchCtrl = TextEditingController();
  String _query = '';
  String? _selectedFamille;

  @override
  void initState() {
    super.initState();
    _searchCtrl.addListener(
        () => setState(() => _query = _searchCtrl.text.trim().toLowerCase()));
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _openForm({
    LibraryOuvrage? existing,
    String? parentId,
    String? parentCode,
  }) async {
    final created = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => OuvrageLibraryFormScreen(
          existing: existing,
          parentId: parentId,
          parentCode: parentCode,
        ),
      ),
    );
    if (created == true) {
      ref.invalidate(ouvrageLibraryProvider);
    }
  }

  Future<void> _confirmDelete(LibraryOuvrage o) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Supprimer cet ouvrage ?'),
        content: Text('${o.code} — ${o.designation}'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Annuler')),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Supprimer',
                style: TextStyle(color: ProC.alerte)),
          ),
        ],
      ),
    );
    if (ok != true) return;

    try {
      await ref.read(ouvrageLibraryRepositoryProvider).delete(o.id);
      ref.invalidate(ouvrageLibraryProvider);
    } catch (err) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(messageErreur(err))),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final asyncList = ref.watch(ouvrageLibraryProvider);

    return Scaffold(
      backgroundColor: ProC.page,
      appBar: ProEnTete(
        titre: widget.pickMode ? 'Choisir un ouvrage' : 'Bibliothèque d\'ouvrages',
        actions: [
          IconButton(
            icon: const Icon(Icons.add_circle, color: ProC.encre),
            onPressed: () => _openForm(),
          ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
            child: TextField(
              controller: _searchCtrl,
              decoration: InputDecoration(
                hintText: 'Rechercher par code, désignation ou famille',
                prefixIcon: const Icon(Icons.search, color: ProC.gris),
                suffixIcon: _query.isNotEmpty
                    ? IconButton(
                        icon: const Icon(Icons.clear,
                            size: 18, color: ProC.gris),
                        onPressed: () => _searchCtrl.clear(),
                      )
                    : null,
                filled: true,
                fillColor: Colors.white,
                contentPadding: const EdgeInsets.all(12),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(2),
                  borderSide: BorderSide.none,
                ),
              ),
            ),
          ),
          asyncList.maybeWhen(
            data: (list) => _familleTabs(list),
            orElse: () => const SizedBox.shrink(),
          ),
          Expanded(
            child: asyncList.when(
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (err, _) => Center(child: Text(messageErreur(err))),
              data: (list) {
                final filtered = list.where((o) {
                  if (_selectedFamille != null &&
                      (o.famille ?? 'Autres') != _selectedFamille) {
                    return false;
                  }
                  if (_query.isEmpty) return true;
                  final q = _query;
                  return o.code.toLowerCase().contains(q) ||
                      o.designation.toLowerCase().contains(q) ||
                      (o.famille ?? '').toLowerCase().contains(q);
                }).toList();

                if (filtered.isEmpty) {
                  return _emptyState(list.isEmpty);
                }

                final byFamille = <String, List<LibraryOuvrage>>{};
                for (final o in filtered) {
                  final key = o.famille ?? 'Autres';
                  byFamille.putIfAbsent(key, () => []).add(o);
                }

                return ListView(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                  children: byFamille.entries
                      .map((e) => _familleSection(e.key, e.value))
                      .toList(),
                );
              },
            ),
          ),
        ],
      ),
      floatingActionButton: widget.pickMode
          ? null
          : FloatingActionButton.extended(
              onPressed: () => _openForm(),
              backgroundColor: ProC.jaune,
              foregroundColor: ProC.encre,
              icon: const Icon(Icons.add, color: Colors.white),
              label: const Text('Nouvel ouvrage',
                  style: TextStyle(color: Colors.white)),
            ),
    );
  }

  Widget _emptyState(bool isReallyEmpty) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.menu_book_outlined,
                size: 56, color: ProC.gris),
            const SizedBox(height: 12),
            Text(
              isReallyEmpty
                  ? 'Aucun ouvrage dans la bibliothèque'
                  : 'Aucun résultat',
              style: const TextStyle(fontSize: 15, color: ProC.gris),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 6),
            if (isReallyEmpty)
              const Text(
                'Créez votre premier ouvrage avec le bouton +',
                style: TextStyle(fontSize: 13, color: ProC.gris),
                textAlign: TextAlign.center,
              ),
          ],
        ),
      ),
    );
  }

  Widget _familleTabs(List<LibraryOuvrage> list) {
    final familles = <String>{};
    for (final o in list) {
      familles.add(o.famille ?? 'Autres');
    }
    if (familles.isEmpty) return const SizedBox.shrink();

    final sorted = familles.toList()..sort();
    final entries = <String?>[null, ...sorted];

    return SizedBox(
      height: 44,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
        itemCount: entries.length,
        separatorBuilder: (_, __) => const SizedBox(width: 8),
        itemBuilder: (_, i) {
          final value = entries[i];
          final label = value ?? 'Toutes';
          final selected = _selectedFamille == value;
          return ChoiceChip(
            label: Text(label),
            selected: selected,
            onSelected: (_) => setState(() => _selectedFamille = value),
            labelStyle: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: selected ? Colors.white : ProC.encre,
            ),
            backgroundColor: Colors.white,
            selectedColor: ProC.encre,
            side: BorderSide(
              color: selected
                  ? ProC.encre
                  : ProC.trait,
            ),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(2),
            ),
            visualDensity: VisualDensity.compact,
            materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
          );
        },
      ),
    );
  }

  Widget _familleSection(String famille, List<LibraryOuvrage> items) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 16, 4, 8),
          child: Text(
            famille.toUpperCase(),
            style: const TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: ProC.gris,
              letterSpacing: 0.5,
            ),
          ),
        ),
        ...items.map((o) => _ouvrageCard(o)),
      ],
    );
  }

  /// A top-level ouvrage with its sous-ouvrages nested underneath, plus the
  /// "Ajouter un sous-ouvrage" action. Available in both browse and pick mode.
  Widget _ouvrageCard(LibraryOuvrage o) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _singleCard(o),
        Padding(
          padding: const EdgeInsets.only(left: 16, bottom: 10),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              ...o.subOuvrages.map((s) => _singleCard(s, isSub: true)),
              GestureDetector(
                onTap: () => _openForm(
                  parentId: o.id,
                  parentCode: o.code,
                ),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                      vertical: 8, horizontal: 12),
                  decoration: BoxDecoration(
                    color: ProC.doux,
                    borderRadius: BorderRadius.circular(2),
                    border: Border.all(color: ProC.trait),
                  ),
                  child: const Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(Icons.add, size: 14, color: ProC.encre),
                      SizedBox(width: 4),
                      Text('Ajouter un sous-ouvrage',
                          style: TextStyle(
                              fontSize: 12,
                              color: ProC.encre,
                              fontWeight: FontWeight.w600)),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _singleCard(LibraryOuvrage o, {bool isSub = false}) {
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(2),
        
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(2),
        onTap: () {
          if (widget.pickMode) {
            context.pop(o);
          } else {
            _openForm(existing: o);
          }
        },
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(
                        horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: ProC.doux,
                      borderRadius: BorderRadius.circular(4),
                    ),
                    child: Text(
                      o.code,
                      style: const TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: ProC.encre,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  if (o.unite != null && o.unite!.isNotEmpty)
                    Text(
                      o.unite!,
                      style: const TextStyle(
                        fontSize: 12,
                        color: ProC.gris,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  const Spacer(),
                  // Edit / delete available in both browse and pick mode.
                  PopupMenuButton<String>(
                    icon: const Icon(Icons.more_vert,
                        size: 18, color: ProC.gris),
                    onSelected: (v) {
                      if (v == 'edit') _openForm(existing: o);
                      if (v == 'delete') _confirmDelete(o);
                    },
                    itemBuilder: (_) => const [
                      PopupMenuItem(
                          value: 'edit', child: Text('Modifier')),
                      PopupMenuItem(
                          value: 'delete',
                          child: Text('Supprimer',
                              style: TextStyle(color: ProC.alerte))),
                    ],
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                o.designation,
                style: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: ProC.encre,
                ),
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 14,
                runSpacing: 6,
                children: [
                  _metric('Temps', '${_fmt(o.tempsHU)} h/${o.unite ?? "u"}'),
                  _metric('Taux', '${_fmt(o.tauxHoraire)} €'),
                  _metric('MO/u',
                      '${montant(o.coutMoU)} €'),
                  if (o.coefficient != 1.0)
                    _metric('Coeff', '×${_fmt(o.coefficient)}'),
                  if (o.reduction != 0)
                    _metric('Réduc', '-${_fmt(o.reduction)}%'),
                ],
              ),
              if (o.coefficient != 1.0 || o.reduction != 0) ...[
                const SizedBox(height: 8),
                Container(
                  padding: const EdgeInsets.symmetric(
                      horizontal: 10, vertical: 6),
                  decoration: BoxDecoration(
                    color: ProC.doux,
                    borderRadius: BorderRadius.circular(2),
                  ),
                  child: Text(
                    'Prix final/u : ${montant(o.finalUnitPrice)} €',
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: ProC.encre,
                    ),
                  ),
                ),
              ],
              if (o.commentaire != null && o.commentaire!.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(
                  o.commentaire!,
                  style: const TextStyle(
                    fontSize: 12,
                    color: ProC.gris,
                    fontStyle: FontStyle.italic,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _metric(String label, String value) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          '$label: ',
          style: const TextStyle(
              fontSize: 12, color: ProC.gris),
        ),
        Text(
          value,
          style: const TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: ProC.encre),
        ),
      ],
    );
  }

  String _fmt(double v) =>
      v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toString();
}
