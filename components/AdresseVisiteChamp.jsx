"use client";

// Champ « Adresse exacte du chantier » affiché avec « Accepter » sur une
// visite proposée (maquette PRO-13.5) quand la demande a été publiée avec la
// ville seule. Partagé par Messages (app/client/messages) et la fiche de la
// demande (app/client/radar/[id]) ; classes de la charte Koji Client
// (kc-fld, kc-s, kc3-err, kc3-adr).
export function AdresseVisiteChamp({ id, value, onChange, erreur, disabled }) {
  return (
    <div className="kc-fld kc3-adr">
      <label htmlFor={id}>Adresse exacte du chantier</label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Numéro, rue, code postal, ville"
        autoComplete="street-address"
        maxLength={200}
        disabled={disabled}
        aria-invalid={erreur ? true : undefined}
        aria-describedby={`${id}-note`}
      />
      <small id={`${id}-note`} className="kc-s">Donnée à cette entreprise seulement, pour la visite.</small>
      {erreur ? <p className="kc3-err" role="alert">{erreur}</p> : null}
    </div>
  );
}
