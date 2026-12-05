import 'package:flutter/material.dart';

import 'package:koji/apps/entreprise/devis/devis_guide.dart' show euros;
import 'package:koji/apps/entreprise/devis/devis_versions.dart';
import 'package:koji/apps/entreprise/pro_home/pro_da.dart';

/// Versions du devis (maquette PRO-03.6, audit signature n° 28), comme le
/// site (components/DevisVersions.jsx) : les versions envoyées et celle en
/// préparation, ce qui change de l'une à l'autre (lignes concernées
/// seulement, totaux avant / après), ce qui se met à jour seul, le message
/// proposé au client, la demande du client et l'historique. Une seule
/// version signable à la fois ; la précédente reste consultable.
class ProVersionsDevisScreen extends StatefulWidget {
  const ProVersionsDevisScreen({
    super.key,
    required this.numeroDevis,
    required this.devis,
    this.brouillon,
    this.client = '',
    this.tauxTva = 0,
    this.acompteTtc = 0,
    this.finValidite = '',
    this.signe = false,
    this.chargerMessages,
    this.onModifier,
    this.onEnvoyer,
  });

  final String numeroDevis;

  /// Le devis au format du site (versions, sentAt, viewedAt, relances, signedAt…).
  final Map<String, dynamic> devis;

  /// Version en préparation : {number, totalHt, totalTtc, lines}, ou null.
  final Map<String, dynamic>? brouillon;
  final String client;
  final num tauxTva;
  final num acompteTtc;
  final String finValidite;
  final bool signe;

  /// Messages du devis ({texte, auteur, le, entreprise}), pour la demande du
  /// client et l'historique.
  final Future<List<Map<String, dynamic>>> Function()? chargerMessages;

  /// « Modifier dans l'éditeur ».
  final VoidCallback? onModifier;

  /// « Envoyer la version N », avec le message (proposé ou retouché).
  final void Function(String message)? onEnvoyer;

  @override
  State<ProVersionsDevisScreen> createState() => _ProVersionsDevisScreenState();
}

class _ProVersionsDevisScreenState extends State<ProVersionsDevisScreen> {
  late final List<Map> _envoyees = ((widget.devis['versions'] as List?) ?? const []).whereType<Map>().toList();
  late final List<Map> _toutes = [..._envoyees, if (widget.brouillon != null) widget.brouillon!];
  late int _choisie = _toutes.isEmpty ? 0 : _toutes.length - 1;
  List<Map<String, dynamic>> _messages = const [];
  TextEditingController? _message;

  @override
  void initState() {
    super.initState();
    final charger = widget.chargerMessages;
    if (charger != null) {
      charger().then((m) {
        if (mounted) setState(() => _messages = m);
      }).catchError((_) {});
    }
    final b = widget.brouillon;
    if (b != null && _envoyees.isNotEmpty) {
      _message = TextEditingController(
        text: messageVersion(
          client: widget.client,
          numero: numeroVersion(b),
          ecarts: ecartsVersions(_envoyees.last, b, tauxTva: widget.tauxTva),
          totalTtc: (b['totalTtc'] as num?) ?? 0,
        ),
      );
    }
  }

  @override
  void dispose() {
    _message?.dispose();
    super.dispose();
  }

  bool get _peutEnvoyer => widget.brouillon != null && !widget.signe;

  @override
  Widget build(BuildContext context) {
    final da = ProDa.of(context);
    final version = _toutes.isEmpty ? null : _toutes[_choisie.clamp(0, _toutes.length - 1)];
    final precedente = _choisie > 0 && _toutes.isNotEmpty ? _toutes[_choisie - 1] : null;
    final ecarts = precedente != null && version != null ? ecartsVersions(precedente, version, tauxTva: widget.tauxTva) : null;
    final enPreparation = widget.brouillon != null && identical(version, widget.brouillon);
    final derniereEnvoi = _envoyees.isNotEmpty ? '${_envoyees.last['sentAt'] ?? ''}' : '${widget.devis['sentAt'] ?? ''}';
    final demande = _messages
        .where((m) => m['entreprise'] != true && (derniereEnvoi.isEmpty || '${m['le'] ?? ''}'.compareTo(derniereEnvoi) > 0))
        .lastOrNull;
    final historique = historiqueDevis(widget.devis, messages: _messages);

    return Scaffold(
      backgroundColor: da.page,
      appBar: PreferredSize(
        preferredSize: const Size.fromHeight(56),
        child: Material(
          color: da.card,
          child: SafeArea(
            bottom: false,
            child: Container(
              height: 56,
              decoration: BoxDecoration(border: Border(bottom: BorderSide(color: da.line))),
              child: Row(
                children: [
                  IconButton(
                    onPressed: () => Navigator.of(context).maybePop(),
                    tooltip: 'Retour',
                    icon: Icon(Icons.chevron_left, color: da.ink, size: 26),
                  ),
                  Expanded(
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Versions du devis', style: da.text(15, weight: FontWeight.w700)),
                        Text(
                          [widget.numeroDevis, widget.client].where((x) => x.isNotEmpty).join(' · '),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: da.text(12, color: da.grey),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 14),
                ],
              ),
            ),
          ),
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
        children: [
          if (_toutes.isNotEmpty)
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: [
                  for (final (i, v) in _toutes.indexed)
                    Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: _Onglet(
                        titre: 'Version ${numeroVersion(v)}',
                        detail: identical(v, widget.brouillon)
                            ? 'en préparation'
                            : '${_jourCourt('${v['sentAt'] ?? ''}')} · ${i < _envoyees.length - 1 ? 'remplacée' : widget.signe ? 'signée' : 'envoyée'}',
                        choisi: i == _choisie,
                        onTap: () => setState(() => _choisie = i),
                      ),
                    ),
                ],
              ),
            ),
          const SizedBox(height: 12),
          if (version == null)
            _Bloc(da: da, children: [
              Text("Le devis n'a pas encore été envoyé : la version 1 partira au premier envoi.", style: da.text(13, color: da.grey, height: 1.4)),
            ])
          else if (ecarts != null)
            _Bloc(da: da, children: [
              Text('Ce qui change entre la version ${numeroVersion(precedente)} et la version ${numeroVersion(version)}',
                  style: da.text(15, weight: FontWeight.w700)),
              const SizedBox(height: 2),
              Text(resumeEcarts(ecarts), style: da.text(12, color: da.grey)),
              if (ecarts.lignes.isEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text("Pas encore de changement : modifie le devis dans l'éditeur, les écarts s'affichent ici.",
                      style: da.text(13, color: da.grey, height: 1.4)),
                ),
              for (final l in ecarts.lignes)
                Padding(
                  padding: const EdgeInsets.only(top: 10),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                        decoration: BoxDecoration(
                            border: Border.all(color: l.kind == 'del' ? da.grey : da.ink), borderRadius: BorderRadius.circular(4)),
                        child: Text(libelleEcart(l.kind),
                            style: da.text(11, weight: FontWeight.w700, color: l.kind == 'del' ? da.grey : da.ink)),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(l.labelAvant.isNotEmpty ? '${l.labelAvant} → ${l.label}' : l.label,
                                style: da.text(13, height: 1.35, color: l.kind == 'del' ? da.grey : da.ink)),
                            Text(
                              [
                                if (l.lot.isNotEmpty) l.lot,
                                '${l.avant == null ? '—' : euros(l.avant!)} → ${l.apres == null ? '—' : euros(l.apres!)}',
                              ].join(' · '),
                              style: da.text(12, color: da.grey),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      Text(signe(l.ecart), style: da.text(13, weight: FontWeight.w600)),
                    ],
                  ),
                ),
              const SizedBox(height: 10),
              Divider(height: 1, color: da.rule),
              _Total(da: da, libelle: 'Total HT', avant: ecarts.totalHt.$1, apres: ecarts.totalHt.$2, ecart: ecarts.totalHt.$3),
              _Total(
                  da: da,
                  libelle: 'Total TTC · TVA ${'${widget.tauxTva}'.replaceAll('.', ',')} %',
                  avant: ecarts.totalTtc.$1,
                  apres: ecarts.totalTtc.$2,
                  ecart: ecarts.totalTtc.$3),
              if (enPreparation) ...[
                const SizedBox(height: 10),
                Text(
                  noteMiseAJour(
                    numero: numeroVersion(version),
                    numeroDevis: widget.numeroDevis,
                    acompteTtc: widget.acompteTtc,
                    finValidite: widget.finValidite,
                  ),
                  style: da.text(12.5, color: da.grey, height: 1.4),
                ),
              ],
            ])
          else
            _Bloc(da: da, children: [
              Text(
                'Version ${numeroVersion(version)} · ${((version['lines'] as List?) ?? const []).length} ligne${((version['lines'] as List?) ?? const []).length > 1 ? 's' : ''}',
                style: da.text(15, weight: FontWeight.w700),
              ),
              for (final l in ((version['lines'] as List?) ?? const []).whereType<Map>())
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('${l['label'] ?? ''}', style: da.text(13, height: 1.35)),
                            if ('${l['room'] ?? ''}'.isNotEmpty) Text('${l['room']}', style: da.text(12, color: da.grey)),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      Text(euros((l['totalHt'] as num?) ?? 0), style: da.text(13, weight: FontWeight.w600)),
                    ],
                  ),
                ),
              const SizedBox(height: 10),
              Divider(height: 1, color: da.rule),
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(child: Text('Total HT', style: da.text(13, color: da.grey))),
                  Text(euros((version['totalHt'] as num?) ?? 0), style: da.text(14, weight: FontWeight.w700)),
                ],
              ),
            ]),
          if (enPreparation && _message != null) ...[
            const SizedBox(height: 12),
            Text('Message joint · proposé par Koji', style: da.text(13, weight: FontWeight.w600)),
            const SizedBox(height: 6),
            Container(
              decoration: BoxDecoration(color: da.card, border: Border.all(color: da.line)),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
              child: TextField(
                controller: _message,
                minLines: 3,
                maxLines: 6,
                style: da.text(13, height: 1.4),
                decoration: const InputDecoration(border: InputBorder.none),
              ),
            ),
          ],
          if (widget.signe) ...[
            const SizedBox(height: 12),
            Text('Devis signé : toute modification passe maintenant par un avenant.', style: da.text(13, color: da.grey, height: 1.4)),
          ],
          if (demande != null) ...[
            const SizedBox(height: 16),
            _Bloc(da: da, children: [
              Text(widget.client.isNotEmpty ? 'Demande du client' : 'Demande de la cliente', style: da.text(15, weight: FontWeight.w700)),
              const SizedBox(height: 6),
              Text('« ${demande['texte'] ?? ''} »', style: da.text(13, height: 1.4)),
              const SizedBox(height: 4),
              Text(
                [
                  '${demande['auteur'] ?? ''}'.isNotEmpty ? '${demande['auteur']}' : widget.client,
                  _jourCourt('${demande['le'] ?? ''}'),
                ].where((x) => x.isNotEmpty).join(' · '),
                style: da.text(12, color: da.grey),
              ),
            ]),
          ],
          const SizedBox(height: 16),
          _Bloc(da: da, children: [
            Text('Historique', style: da.text(15, weight: FontWeight.w700)),
            if (historique.isEmpty && widget.brouillon == null)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text("Rien d'envoyé pour l'instant.", style: da.text(13, color: da.grey)),
              ),
            for (final e in historique)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Row(
                  children: [
                    Icon(Icons.check_circle, size: 16, color: da.ink),
                    const SizedBox(width: 8),
                    Expanded(child: Text(e.label, style: da.text(13, weight: FontWeight.w600))),
                    Text(e.quand, style: da.text(12, color: da.grey)),
                  ],
                ),
              ),
            if (widget.brouillon != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Row(
                  children: [
                    Icon(Icons.radio_button_unchecked, size: 16, color: da.ink),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text('Version ${numeroVersion(widget.brouillon)} en préparation', style: da.text(13, weight: FontWeight.w600)),
                    ),
                    Text('à vérifier puis envoyer', style: da.text(12, color: da.grey)),
                  ],
                ),
              ),
          ]),
          if (_peutEnvoyer) ...[
            const SizedBox(height: 16),
            if (widget.onModifier != null) _Secondaire(libelle: "Modifier dans l'éditeur", onTap: widget.onModifier!),
            if (widget.onEnvoyer != null) ...[
              const SizedBox(height: 8),
              ProPrimaryButton(
                label: 'Envoyer la version ${numeroVersion(widget.brouillon)}',
                height: 48,
                expand: true,
                onPressed: () => widget.onEnvoyer!(_message?.text ?? ''),
              ),
            ],
          ],
        ],
      ),
    );
  }
}

String _jourCourt(String iso) {
  const mois = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  final d = DateTime.tryParse(iso.length >= 10 ? iso.substring(0, 10) : iso);
  return d == null ? '' : '${d.day} ${mois[d.month - 1]}';
}

class _Onglet extends StatelessWidget {
  const _Onglet({required this.titre, required this.detail, required this.choisi, required this.onTap});
  final String titre;
  final String detail;
  final bool choisi;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final da = ProDa.of(context);
    return Semantics(
      selected: choisi,
      button: true,
      child: Material(
        color: da.card,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(4),
          side: BorderSide(color: choisi ? da.ink : da.line, width: choisi ? 1.5 : 1),
        ),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(4),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(titre, style: da.text(13, weight: FontWeight.w700)),
                Text(detail, style: da.text(11.5, color: da.grey)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Bloc extends StatelessWidget {
  const _Bloc({required this.da, required this.children});
  final ProDa da;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(color: da.card, border: Border.all(color: da.line)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
      );
}

class _Total extends StatelessWidget {
  const _Total({required this.da, required this.libelle, required this.avant, required this.apres, required this.ecart});
  final ProDa da;
  final String libelle;
  final double avant;
  final double apres;
  final double ecart;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(child: Text(libelle, style: da.text(13, color: da.grey))),
                Text(signe(ecart), style: da.text(12.5, color: da.grey)),
              ],
            ),
            Text('${euros(avant)} → ${euros(apres)}', textAlign: TextAlign.right, style: da.text(13, weight: FontWeight.w600)),
          ],
        ),
      );
}

class _Secondaire extends StatelessWidget {
  const _Secondaire({required this.libelle, required this.onTap});
  final String libelle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final da = ProDa.of(context);
    return Material(
      color: da.card,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(4), side: const BorderSide(color: Color(0xFF8A8F98))),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(4),
        child: Container(
          height: 44,
          alignment: Alignment.center,
          child: Text(libelle, style: da.text(14, weight: FontWeight.w600)),
        ),
      ),
    );
  }
}
