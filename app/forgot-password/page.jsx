"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { EntrepriseAuthLayout } from "../../components/EntrepriseAuthLayout";
import { MotDePasseOublie } from "../../components/EntrepriseAccountScreens";
import { LienSupabaseExpireClient, MotDePasseOublieClient } from "../../components/MotDePasseClient";

// Koji Pro : maquette PRO-00.1 (mot de passe oublié). Particulier : même
// écran dans la charte Koji Client (audit du 1er déc., n° 35), sans les
// onglets Entreprise / Particulier de l'ancien écran.
function ForgotPasswordScreen() {
  const params = useSearchParams();
  if (params.get("type") === "particulier") return <MotDePasseOublieClient />;
  // Lien e-mail Supabase expiré (lib/auth-link-redirect.js) : on ne sait pas
  // de quelle app il vient, la personne choisit Koji ou Koji Pro.
  if (params.get("lien") === "expire" && !params.get("type")) return <LienSupabaseExpireClient />;
  return (
    <EntrepriseAuthLayout>
      <MotDePasseOublie />
    </EntrepriseAuthLayout>
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ForgotPasswordScreen />
    </Suspense>
  );
}
