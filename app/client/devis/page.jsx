import { redirect } from "next/navigation";

// Ancienne liste « Devis reçus » : les devis sont dans « Mes projets »
// (maquette CLI-01). Plus aucun lien n'y mène ; la redirection garde les
// anciens favoris et les anciens liens en état de marche.
export default function AnciensDevis() {
  redirect("/client");
}
