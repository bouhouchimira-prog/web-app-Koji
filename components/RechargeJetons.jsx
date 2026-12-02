"use client";

import Link from "next/link";
import { useState } from "react";
import { apiSend } from "../lib/client-api";
import { ht, PACKS_JETONS, PRIX_JETON_TTC, UNITE_MAX } from "../lib/jetons-tarifs";

// Recharger des jetons du Radar (maquette PRO-04, décision du 14 novembre ;
// prix de la note d'ABL v3 du 2 décembre) : 7 € TTC le jeton à l'unité pour
// toutes les offres, packs de 10, 30 et 100 réservés à Pro et Business
// (visibles et grisés en Start, avec le lien vers les offres). Prix TTC, HT
// à côté. Paiement Stripe, crédité dès que le paiement est reçu.
const prix = (n) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(n);

export function RechargeJetons({ jetons, manque = 0, retour = "/marketplace", onClose }) {
  const prixTtc = Number(jetons?.prixTtc) || PRIX_JETON_TTC;
  const packsOuverts = !jetons?.packsReserves;
  const [choix, setChoix] = useState(() => (manque > 0 || !packsOuverts ? { pack: 0, quantite: Math.max(1, manque || 6) } : { pack: 10, quantite: 10 }));
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");

  const packChoisi = PACKS_JETONS.find((p) => p.quantite === choix.pack);
  const quantite = packChoisi ? packChoisi.quantite : choix.quantite;
  const totalTtc = packChoisi ? packChoisi.prixTtc : choix.quantite * prixTtc;
  const parJeton = packChoisi ? packChoisi.prixTtc / packChoisi.quantite : prixTtc;

  async function payer() {
    setEnvoi(true);
    setErreur("");
    try {
      const { url } = await apiSend("/api/radar/jetons", packChoisi ? { pack: packChoisi.quantite, retour } : { quantite: choix.quantite, retour });
      window.location.href = url;
    } catch (error) {
      setErreur(error.message || "Le paiement n'a pas pu démarrer.");
      setEnvoi(false);
    }
  }

  const unite = (n) => setChoix({ pack: 0, quantite: Math.min(UNITE_MAX, Math.max(1, Math.floor(Number(n)) || 1)) });

  return (
    <>
      <div className="env-scrim" onClick={envoi ? undefined : onClose} />
      <section className="env-panel" role="dialog" aria-modal="true" aria-label="Recharger des jetons">
        <div className="env-h">
          <h2>Recharger des jetons</h2>
          <button type="button" className="link" onClick={onClose}>Fermer</button>
        </div>
        <div className="env-ch">
          <span className="lab">Votre solde</span>
          <p className="rx-p"><b>{jetons?.solde ?? 0} jeton{(jetons?.solde ?? 0) > 1 ? "s" : ""}</b>{jetons?.reserves ? ` · ${jetons.reserves} réservé${jetons.reserves > 1 ? "s" : ""}` : ""}{manque ? ` · il en manque ${manque} pour ce chantier` : ""}</p>
        </div>
        <div className="env-ch">
          <span className="lab">Combien de jetons</span>
          <div className="rx-qt">
            <button type="button" className={`rd-sl${!packChoisi ? " on" : ""}`} onClick={() => unite(choix.quantite)} aria-pressed={!packChoisi}>
              <b>À l'unité</b>
              <span>{prix(prixTtc)} TTC le jeton</span>
            </button>
            {PACKS_JETONS.map((p) => (
              <button key={p.quantite} type="button" className={`rd-sl${choix.pack === p.quantite ? " on" : ""}`} onClick={() => setChoix({ pack: p.quantite, quantite: p.quantite })} aria-pressed={choix.pack === p.quantite} disabled={!packsOuverts} title={packsOuverts ? undefined : "Packs réservés aux offres Pro et Business"}>
                <b>Pack {p.quantite}</b>
                <span>{prix(p.prixTtc)} TTC · {prix(p.prixTtc / p.quantite)} le jeton</span>
              </button>
            ))}
          </div>
          {!packChoisi ? (
            <label className="rx-un">
              <span>Nombre de jetons</span>
              <input type="number" min="1" max={UNITE_MAX} step="1" value={choix.quantite} onChange={(e) => unite(e.target.value)} />
            </label>
          ) : null}
          {!packsOuverts ? <p className="rx-p muted">Les packs sont réservés aux offres Pro et Business. <Link className="link" href="/parametres/abonnement">Passer en Pro</Link></p> : null}
        </div>
        <div className="rd-tok">
          <span className="ic"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="M9 12h6M12 9v6" /></svg></span>
          <div>
            <strong>{quantite} jeton{quantite > 1 ? "s" : ""} · {prix(totalTtc)} TTC · {prix(ht(totalTtc))} HT</strong>
            <small>{prix(parJeton)} TTC le jeton, valables 12 mois. Débités seulement quand un client accepte un rendez-vous avec vous ; sinon rendus. Jamais remboursés en argent.</small>
          </div>
        </div>
        {erreur ? <p className="err" role="alert">{erreur}</p> : null}
        <div className="env-act">
          <Link className="btn btn-sec" href="/entreprise/tarifs">Voir les offres</Link>
          <button type="button" className="btn btn-main" onClick={payer} disabled={envoi}>{envoi ? "Ouverture du paiement…" : "Payer et recharger"}</button>
        </div>
      </section>
    </>
  );
}
