import { redirect } from "next/navigation";

// Ancienne page de connexion de koji-signature (retirée le 26 oct). Les
// devis envoyés depuis l'app Koji Pro jusqu'au lot A1 (1er déc. 2026)
// pointaient ici : on renvoie vers la page de signature de getkoji.io, qui
// accepte encore une fois l'ancien identifiant (KOJI-XXXXXX) et son mot de
// passe, puis les convertit au modèle du site.
export default function LoginPage() {
  redirect("https://getkoji.io/signature/login");
}
