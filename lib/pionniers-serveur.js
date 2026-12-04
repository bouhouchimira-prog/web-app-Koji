import { readDb } from "./db";
import { placesRestantes } from "./pionniers";

// Places pionniers restantes, pour les pages publiques (Tarifs, accueil
// entreprise). Toujours le chiffre réel ; null si la base ne répond pas
// (la page s'affiche alors sans compteur).
export async function placesPionniersRestantes() {
  try {
    const db = await readDb();
    return placesRestantes(db.pionniers || []);
  } catch {
    return null;
  }
}
