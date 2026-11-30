import { redirect } from "next/navigation";

// Ancienne page de test du chat de l'assistant : le même chat est dans
// « Publier un chantier » (/client/radar/new, même moteur /api/radar-chat).
// Plus aucun lien n'y mène ; la redirection garde les anciens favoris en
// état de marche.
export default function AncienChat() {
  redirect("/client/radar/new");
}
