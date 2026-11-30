import 'package:flutter_test/flutter_test.dart';
import 'package:koji/apps/client/lien_compte_site.dart';

// T-55 : un seul compte pour Koji. Quand l'app ouvre-t-elle (ou ferme-t-elle)
// l'espace Koji du site ?
void main() {
  ({bool oublier, bool relier}) d({required bool apres, required bool site, String? proprio}) =>
      decisionLienSite(apresConnexion: apres, sessionSite: site, proprietaire: proprio, compteApp: 'sb-1');

  test("juste après une connexion : on repart de zéro et on ouvre l'espace du compte", () {
    expect(d(apres: true, site: true, proprio: 'sb-precedent'), (oublier: true, relier: true));
    expect(d(apres: true, site: true, proprio: null), (oublier: true, relier: true),
        reason: "une session laissée par la personne précédente n'est jamais gardée");
    expect(d(apres: true, site: false), (oublier: false, relier: true));
  });

  test("au démarrage : on ouvre l'espace s'il n'y en a pas", () {
    expect(d(apres: false, site: false), (oublier: false, relier: true));
  });

  test("au démarrage : on garde l'espace du même compte, ou celui retrouvé par code", () {
    expect(d(apres: false, site: true, proprio: 'sb-1'), (oublier: false, relier: false));
    expect(d(apres: false, site: true, proprio: null), (oublier: false, relier: false));
  });

  test("au démarrage : jamais l'espace d'un autre compte de l'app", () {
    expect(d(apres: false, site: true, proprio: 'sb-2'), (oublier: true, relier: true));
  });
}
