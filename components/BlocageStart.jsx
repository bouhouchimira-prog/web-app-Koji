"use client";

import Link from "next/link";
import { euros, ht } from "../lib/offres";

// Écran de blocage de Start (note v3, parties 3 et 6 ; lot 2) : ouvert dès
// qu'une action dépasse une limite de Start (2e devis du mois, 2e facture,
// avenant, 4e chantier actif, Réseau pro). Pro d'abord, mis en avant ; puis
// le module qui suffit, quand il en existe un. Le contenu vient du serveur
// (lib/droits.js blocageStart), reçu par lib/client-api.js.
export function BlocageStart({ blocage, onClose }) {
  if (!blocage) return null;
  const { message, pro, module } = blocage;
  return (
    <>
      <div className="env-scrim" onClick={onClose} />
      <section className="env-panel" role="dialog" aria-modal="true" aria-labelledby="blocage-titre">
        <div className="env-h">
          <h2 id="blocage-titre">Passez à Pro pour continuer</h2>
          <button type="button" className="link" onClick={onClose}>Fermer</button>
        </div>
        <p className="rx-p">{message}</p>
        <div className="env-ch">
          <div className="rd-tok" style={{ borderColor: "var(--ink)" }}>
            <span className="ic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5L19 7" /></svg></span>
            <div>
              <strong>Pro · {euros(pro.prix)} TTC par mois ({euros(ht(pro.prix))} HT)</strong>
              <small>Devis et factures illimités, avenants, fournitures, bibliothèque, Mes prix, dépenses, Réseau pro. Ou {euros(pro.an)} TTC par an, 10 mois payés pour 12.</small>
            </div>
          </div>
        </div>
        {module ? (
          <div className="env-ch">
            <span className="lab">Ou seulement ce qu'il vous faut</span>
            <p className="rx-p"><b>Module {module.nom} · {euros(module.prix)} TTC par mois</b><br />{module.contenu}. Au mois, sans engagement.</p>
          </div>
        ) : null}
        <div className="env-act">
          {module ? <Link className="btn btn-sec" href="/entreprise/tarifs#lp-modules" onClick={onClose}>Voir les modules</Link> : <button type="button" className="btn btn-sec" onClick={onClose}>Plus tard</button>}
          <Link className="btn btn-main" href="/parametres/abonnement" onClick={onClose}>Passer en Pro</Link>
        </div>
      </section>
    </>
  );
}
