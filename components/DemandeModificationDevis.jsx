"use client";

import { useState } from "react";
import { TEXTE_MAX_DEMANDE } from "../lib/demande-modification";

// « Demander une modification » (audit 5, n° 31 ; maquette PRO-03.6) : sur un
// devis à signer, le client écrit ce qu'il veut changer. La demande part
// dans le fil du devis ; l'entreprise la voit (« Demande de la cliente ») et
// envoie une nouvelle version si besoin. Même bloc dans l'onglet Devis de
// Koji Client et sur la page du lien ; seule la requête change
// (onEnvoyer(texte) renvoie la confirmation ou lève une erreur lisible).
export function DemandeModificationDevis({ onEnvoyer, ouvertParDefaut = false }) {
  const [ouvert, setOuvert] = useState(ouvertParDefaut);
  const [texte, setTexte] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const [confirmation, setConfirmation] = useState("");

  async function envoyer() {
    if (!texte.trim() || envoi) return;
    setEnvoi(true);
    setErreur("");
    try {
      const r = await onEnvoyer(texte.trim());
      setConfirmation(r || "Demande envoyée à l'entreprise.");
      setTexte("");
      setOuvert(false);
    } catch (e) {
      setErreur(e?.message || "La demande n'est pas partie. Réessayez.");
    } finally {
      setEnvoi(false);
    }
  }

  if (confirmation) return <p className="kc2-ok" role="status">{confirmation}</p>;
  if (!ouvert) {
    return <button type="button" className="kc-sec" onClick={() => setOuvert(true)}>Demander une modification</button>;
  }
  return (
    // Pas de <form> : le bloc peut être placé dans le formulaire de signature
    // (SignatureDevisClient, `suite`), où un formulaire imbriqué enverrait
    // la signature.
    <div className="kc2-form" role="group" aria-label="Demander une modification">
      <label htmlFor="kc-demande-modif"><b>Demander une modification</b></label>
      <p className="kc-n" style={{ margin: 0 }}>Dites à l'entreprise ce que vous souhaitez changer (un poste, une quantité, un matériau). Elle vous enverra une nouvelle version à signer.</p>
      <textarea
        id="kc-demande-modif"
        value={texte}
        onChange={(e) => { setTexte(e.target.value); setErreur(""); }}
        rows={4}
        maxLength={TEXTE_MAX_DEMANDE}
        placeholder="Par exemple : remplacer le carrelage par du parquet dans la chambre."
      />
      {erreur ? <p className="kc-alerte" role="alert">{erreur}</p> : null}
      <div className="kc2-actions">
        <button type="button" className="kc-sec" onClick={() => { setOuvert(false); setErreur(""); }} disabled={envoi}>Annuler</button>
        <button type="button" className="kc-btn sm" onClick={envoyer} disabled={!texte.trim() || envoi}>{envoi ? "Envoi…" : "Envoyer la demande"}</button>
      </div>
    </div>
  );
}
