import { AccordConditions } from "../../components/AccordConditions";

// Toutes les pages de Koji Client : l'accord aux conditions est demandé à
// l'ouverture si le compte connecté n'en a aucun (décision du 5 déc. 2026).
// Sans session (visiteur qui décrit son projet), rien ne s'affiche.
export default function ClientLayout({ children }) {
  return (
    <>
      {children}
      <AccordConditions />
    </>
  );
}
