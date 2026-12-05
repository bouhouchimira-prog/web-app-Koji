import { redirect } from "next/navigation";

// Ancien tableau « Mes chantiers » : les chantiers sont dans « Mes projets »
// (maquette CLI-01). Plus aucun lien n'y mène ; la redirection garde les
// anciens favoris en état de marche.
export default function AnciensChantiers() {
  redirect("/client");
}
