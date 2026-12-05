import { TarifsPage } from "./TarifsPage";
import { placesPionniersRestantes } from "../../../lib/pionniers-serveur";

// getkoji.io/entreprise/tarifs : page Tarifs (maquette SITE-03), avec le
// compteur réel des places pionniers (relu toutes les 5 minutes).
export const revalidate = 300;

export const metadata = {
  title: "Tarifs Koji — Start gratuit, Pro et Business pour les artisans",
  description: "Start gratuit, Standard à 15 € TTC par mois, Pro à 39 € TTC par mois, Business à 89 € TTC par mois. Sans engagement. Le détail outil par outil et les jetons du Radar des chantiers."
};

export default async function Page() {
  return <TarifsPage placesPionniers={await placesPionniersRestantes()} />;
}
