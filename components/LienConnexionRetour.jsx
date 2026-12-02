"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { lienConnexionAvecRetour } from "../lib/retour-connexion";

// « Se connecter » d'une page de Koji Client ouverte sans session (lien
// d'un e-mail de notification, d'un push) : après la connexion, la personne
// revient sur cette page, plus sur /client (audit du 1er déc. 2026, n° 11
// et 30, lot E). L'adresse se lit après l'affichage (page rendue d'abord
// sans elle).
export function LienConnexionRetour({ className = "kc-btn", children = "Se connecter" }) {
  const [href, setHref] = useState("/login?type=particulier");
  useEffect(() => {
    setHref(lienConnexionAvecRetour(window.location.pathname + window.location.search));
  }, []);
  return <Link className={className} href={href}>{children}</Link>;
}
