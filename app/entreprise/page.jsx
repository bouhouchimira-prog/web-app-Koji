import { EntrepriseLanding } from "./EntrepriseLanding";
import { placesPionniersRestantes } from "../../lib/pionniers-serveur";

// Compteur réel des places pionniers, relu toutes les 5 minutes.
export const revalidate = 300;

export const metadata = {
  title: "Koji — Devis, chantiers et factures pour le bâtiment",
  description: "Devis guidés, chantiers, factures et équipe pour les artisans et entreprises du bâtiment. Gratuit pour commencer."
};

export default async function EntreprisePage() {
  return <EntrepriseLanding placesPionniers={await placesPionniersRestantes()} />;
}
