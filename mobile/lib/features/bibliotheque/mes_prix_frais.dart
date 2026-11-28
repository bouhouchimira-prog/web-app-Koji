import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:koji/design/koji_tokens.dart';
import 'package:koji/design/koji_widgets.dart';
import 'package:koji/features/bibliotheque/bibliotheque_repository.dart';
import 'package:koji/features/factures/factures_widgets.dart' show errorText, showFacturesMessage;
import 'package:koji/features/quote/model/frais_calcul.dart';

// « Mes prix » › Frais ajoutés aux devis (décision D-7 du 28 nov. 2026) :
// chaque entreprise règle ses frais et leur pourcentage, comme sur le site
// (app/bibliotheque-ouvrages/mes-prix). Aucun n'est coché par défaut. Les
// devis neufs du site et de l'app les reprennent.
class MesPrixFrais extends ConsumerStatefulWidget {
  const MesPrixFrais({super.key});

  @override
  ConsumerState<MesPrixFrais> createState() => _MesPrixFraisState();
}

class _MesPrixFraisState extends ConsumerState<MesPrixFrais> {
  Map<String, ReglageMajoration>? _reglages;
  bool _afficher = true;
  List<Majoration> _autres = const [];
  bool _busy = false;

  void _lire(List<dynamic>? compte) {
    final l = lireMesPrix(compte);
    _reglages = Map.of(l.reglages);
    _afficher = l.afficher;
    _autres = l.autres;
  }

  void _changer(String id, {bool? coche, double? valeur, bool? cumul}) {
    final r = _reglages![id]!;
    setState(() => _reglages![id] = (
          coche: coche ?? r.coche,
          valeur: valeur ?? r.valeur,
          cumul: cumul ?? r.cumul,
          label: r.label,
        ));
  }

  Future<void> _enregistrer() async {
    setState(() => _busy = true);
    try {
      final liste = ecrireMesPrix(_reglages!, afficher: _afficher, autres: _autres);
      await ref.read(bibliothequeRepositoryProvider).enregistrerMajorations([for (final m in liste) m.enJson()]);
      ref.invalidate(majorationsCompteProvider);
      if (mounted) showFacturesMessage(context, 'Frais enregistrés. Ils s\'appliquent aux prochains devis, ici et sur le site.');
    } catch (e) {
      if (mounted) showFacturesMessage(context, errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.koji;
    final compte = ref.watch(majorationsCompteProvider);
    if (_reglages == null) {
      if (!compte.hasValue) {
        return KojiCard(
          child: Text(compte.hasError ? 'Frais du devis : chargement impossible.' : 'Chargement des frais…', style: TextStyle(fontSize: 12.5, color: p.muted)),
        );
      }
      _lire(compte.value);
    }
    final r = _reglages!;
    return KojiCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('Frais ajoutés aux devis', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: p.heading)),
        Text('Cochez ceux que Koji ajoute à vos devis neufs, avec votre pourcentage. Rien n\'est ajouté sans votre accord.',
            style: TextStyle(fontSize: 12.5, color: p.muted)),
        for (final m in majorationsMesPrix) _ligne(context, m, r[m.id]!),
        for (final a in _autres)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text('${libelleMajoration(a)}${a.surLeCumul ? ' sur le cumul' : ''} · ${a.comptee ? 'compté' : 'non compté'}',
                style: TextStyle(fontSize: 12.5, color: p.muted)),
          ),
        const SizedBox(height: 4),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: _afficher,
          onChanged: (v) => setState(() => _afficher = v),
          title: Text('Afficher les frais sur le devis', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: p.heading)),
          subtitle: Text('Sinon ils sont comptés dans le total sans être détaillés au client.', style: TextStyle(fontSize: 12, color: p.muted)),
        ),
        const SizedBox(height: 6),
        KojiButton(label: _busy ? 'Enregistrement…' : 'Enregistrer mes frais', onPressed: _busy ? null : _enregistrer),
      ]),
    );
  }

  Widget _ligne(BuildContext context, Majoration m, ReglageMajoration r) {
    final p = context.koji;
    final sousTitre = switch (m.kind) {
      'fixe' => 'forfait par chantier, € HT',
      'minimum' => 'le devis est complété jusqu\'à ce montant, € HT',
      _ => r.cumul ? '% du total, frais précédents compris' : '% du total des lignes HT',
    };
    return Container(
      key: ValueKey('frais-${m.id}'),
      padding: const EdgeInsets.symmetric(vertical: 8),
      decoration: BoxDecoration(border: Border(top: BorderSide(color: p.lineSoft))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Checkbox(value: r.coche, onChanged: (v) => _changer(m.id, coche: v ?? false)),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(r.label, style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: p.heading)),
              Text(sousTitre, style: TextStyle(fontSize: 12, color: p.muted)),
            ]),
          ),
          SizedBox(
            width: 72,
            child: TextFormField(
              initialValue: _nombre(r.valeur),
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              textAlign: TextAlign.right,
              decoration: InputDecoration(isDense: true, suffixText: m.auMontant ? '€' : '%'),
              onChanged: (v) => _changer(m.id, valeur: double.tryParse(v.replaceAll(',', '.')) ?? 0),
            ),
          ),
        ]),
        if (!m.auMontant && m.id == 'sc-assur')
          Padding(
            padding: const EdgeInsets.only(left: 48),
            child: Row(children: [
              Expanded(child: Text('Sur le cumul (lignes et frais précédents)', style: TextStyle(fontSize: 12.5, color: p.muted))),
              Switch(value: r.cumul, onChanged: (v) => _changer(m.id, cumul: v)),
            ]),
          ),
      ]),
    );
  }

  static String _nombre(double v) => v == v.roundToDouble() ? v.toInt().toString() : v.toString().replaceAll('.', ',');
}
