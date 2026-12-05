"use client";

import Link from "next/link";
import { euros, ht } from "../lib/offres";

// Écran de blocage de Start et Standard (note v3 revue par les propositions
// d'Imed) : ouvert dès qu'une action dépasse une limite (documents du mois,
// Réseau pro, fournitures…). Pro d'abord, mis en avant ; puis Standard pour
// un compte Start à court de documents. Le contenu vient du serveur
// (lib/droits.js blocageStart), reçu par lib/client-api.js.
export function BlocageStart({ blocage, onClose }) {
  if (!blocage) return null;
  const { message, pro, standard } = blocage;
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
              <small>Tous les outils sans limite : devis, factures, avenants, fournitures, bibliothèque, Mes prix, dépenses, Réseau pro, packs de jetons. Ou {euros(pro.an)} TTC par an, 10 mois payés pour 12.</small>
            </div>
          </div>
        </div>
        {standard ? (
          <div className="env-ch">
            <span className="lab">Ou une marche plus petite</span>
            <p className="rx-p"><b>Standard · {euros(standard.prix)} TTC par mois</b><br />{standard.documents} documents par mois pour vos clients (devis, facture ou avenant). Sans engagement.</p>
          </div>
        ) : null}
        <div className="env-act">
          <button type="button" className="btn btn-sec" onClick={onClose}>Plus tard</button>
          <Link className="btn btn-main" href="/parametres/abonnement" onClick={onClose}>Voir les offres</Link>
        </div>
      </section>
    </>
  );
}
