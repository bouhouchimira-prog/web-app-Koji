import { redirect } from "next/navigation";

// Ancienne fiche d'un devis : un devis se lit et se signe dans l'onglet
// Devis de son chantier (maquette CLI-02, même identifiant). Plus aucun lien
// n'y mène ; la redirection garde les anciens favoris en état de marche.
export default async function AncienDevis({ params }) {
  const { id } = await params;
  redirect(id ? `/client/chantier/${encodeURIComponent(id)}?onglet=devis` : "/client");
}
