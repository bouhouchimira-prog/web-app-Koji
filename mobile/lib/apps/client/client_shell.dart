import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:koji/apps/client/client_nav.dart';
import 'package:koji/design/koji_client_charte.dart';
import 'package:koji/design/koji_icons.dart';

/// Frame of every signed-in client page.
///
/// * Phones and tablets: the main pages ([clientTabPaths], and those opened from them,
///   see [clientOngletDe]) share the bottom bar of the
///   client charter ([ClientBottomBar]); deeper pages (chat, signature…) are
///   full screen.
class ClientShell extends ConsumerWidget {
  const ClientShell({super.key, required this.location, required this.child});

  final String location;
  final Widget child;


  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Tablette comme téléphone : la barre du bas de la charte Koji (revue du
    // 30 nov. : l'ancien menu latéral menait à des écrans remplacés).
    final onglet = clientOngletDe(location);
    if (onglet == null) return child;
    return ClientPageAvecBarre(onglet: onglet, child: child);
  }

}

/// Page de téléphone avec la barre du bas, [onglet] allumé. Sert à la
/// coquille et aux pages plein écran qui la montrent selon leur état
/// (page d'un chantier, maquette CLI-02).
class ClientPageAvecBarre extends ConsumerWidget {
  const ClientPageAvecBarre({
    super.key,
    required this.onglet,
    required this.child,
  });

  final String onglet;
  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final bas = MediaQuery.paddingOf(context).bottom;
    return Stack(
      children: [
        Scaffold(
          body: child,
          // Place de la barre ; elle est dessinée par-dessus, parce que le
          // « + » dépasse sur la page.
          bottomNavigationBar: SizedBox(height: ClientBottomBar.hauteur + bas),
        ),
        Positioned(
          left: 0,
          right: 0,
          bottom: 0,
          child: ClientBottomBar(
            location: onglet,
            onSelect: (path) => context.go(path),
            onNouveau: () => ouvrirNouveauProjet(context, ref),
          ),
        ),
      ],
    );
  }
}

/// Barre du bas du téléphone (maquette `.cl-tb`) : Projets, Messages, le « + »
/// central, Paiements (masqué tant que [paiementsPret] est faux), Profil.
/// Sa hauteur compte les 14 px dont le « + » dépasse au-dessus de la barre ;
/// cette bande reste transparente et laisse passer les gestes vers la page.
class ClientBottomBar extends StatelessWidget {
  const ClientBottomBar({
    super.key,
    required this.location,
    required this.onSelect,
    required this.onNouveau,
  });

  final String location;
  final ValueChanged<String> onSelect;
  final VoidCallback onNouveau;

  /// Hauteur de la barre blanche, sans la marge basse de l'appareil.
  static const double hauteur = 56;
  static const double _depassement = 14;

  @override
  Widget build(BuildContext context) {
    final bas = MediaQuery.paddingOf(context).bottom;
    Widget onglet(String path, String icone, String label) => Expanded(
          child: Align(
            alignment: Alignment.bottomCenter,
            child: SizedBox(
              height: hauteur,
              child: _Onglet(
                icone: icone,
                label: label,
                actif: location == path,
                onTap: () => onSelect(path),
              ),
            ),
          ),
        );

    // Fond transparent : la barre est posée hors du Scaffold (le « + »
    // dépasse sur la page), il lui faut un Material pour ses textes.
    return Material(
      type: MaterialType.transparency,
      child: MediaQuery.withClampedTextScaling(
        maxScaleFactor: 1.3,
        child: SizedBox(
          height: _depassement + hauteur + bas,
          child: Stack(
            children: [
              const Positioned(
                left: 0,
                right: 0,
                top: _depassement,
                bottom: 0,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: ClCharte.blanc,
                    border: Border(top: BorderSide(color: ClCharte.ligne)),
                  ),
                ),
              ),
              Positioned.fill(
                bottom: bas,
                child: Row(
                  children: [
                    onglet('/client-home', ClIcones.projets, 'Projets'),
                    onglet('/client/messages', ClIcones.messages, 'Messages'),
                    Expanded(
                      child: Align(
                        alignment: Alignment.topCenter,
                        child: _Plus(onTap: onNouveau),
                      ),
                    ),
                    if (paiementsPret)
                      onglet(
                          '/client/paiements', ClIcones.paiements, 'Paiements'),
                    onglet('/client/profil', ClIcones.profil, 'Profil'),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Un onglet : pictogramme 22 px et libellé 11 px ; actif, marine et gras
/// avec un filet de 2 px au-dessus.
class _Onglet extends StatelessWidget {
  const _Onglet({
    required this.icone,
    required this.label,
    required this.actif,
    required this.onTap,
  });

  final String icone;
  final String label;
  final bool actif;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final couleur = actif ? ClCharte.marine : ClCharte.gris;
    return Semantics(
      container: true,
      button: true,
      selected: actif,
      child: GestureDetector(
        onTap: onTap,
        behavior: HitTestBehavior.opaque,
        child: Container(
          decoration: BoxDecoration(
            border: Border(
              top: BorderSide(
                color: actif ? ClCharte.marine : Colors.transparent,
                width: 2,
              ),
            ),
          ),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              KojiIcon(icone, size: 22, color: couleur),
              const SizedBox(height: 3),
              Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: ClCharte.texte(11,
                    graisse: actif ? FontWeight.w700 : FontWeight.w400,
                    couleur: couleur,
                    hauteur: 1.2),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Le « + » central : carré marine de 44 px, sans libellé.
class _Plus extends StatelessWidget {
  const _Plus({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      container: true,
      button: true,
      label: 'Nouveau projet',
      excludeSemantics: true,
      child: Material(
        color: ClCharte.marine,
        borderRadius: BorderRadius.circular(2),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: const SizedBox(
            width: 44,
            height: 44,
            child: Center(
              child: KojiIcon(ClIcones.plus, size: 24, color: ClCharte.blanc),
            ),
          ),
        ),
      ),
    );
  }
}
