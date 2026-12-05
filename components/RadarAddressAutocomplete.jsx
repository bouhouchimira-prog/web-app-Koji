"use client";

import { useEffect, useState } from "react";

function SendIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 2L11 13" />
      <path d="M22 2L15 22l-4-9-9-4 20-7z" />
    </svg>
  );
}
function PinIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 21s7-6.6 7-11.5A7 7 0 105 9.5C5 14.4 12 21 12 21z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </svg>
  );
}

// Extrait de app/client/radar/new/page.jsx (23 septembre) pour etre reutilise
// par le parcours "Creer une offre rapide" — peut etre confirmee de deux
// facons : cliquer une suggestion BAN (adresse geocodee, avec lat/lon pour
// le matching geographique des entreprises), ou taper l'adresse a la main et
// valider avec Entree/le bouton d'envoi si aucune suggestion ne correspond
// — sans ca, un client qui tape une adresse precise sans jamais cliquer de
// suggestion reste bloque sans aucun moyen de continuer (bug remonte le 7
// septembre).
//
// variante="ville" (maquette PRO-13.5, 30 nov.) : seules les communes sont
// proposées (`type=municipality`), chacune avec son code postal ; sert à
// « Ville du chantier », l'adresse exacte n'étant demandée qu'à la
// confirmation d'une visite. Sans variante, le comportement est inchangé.
export function RadarAddressAutocomplete({ value, onChange, onSelect, onManualSubmit, variante = "adresse", id, autoFocus = true, placeholder }) {
  const [suggestions, setSuggestions] = useState([]);
  const ville = variante === "ville";

  useEffect(() => {
    const query = value.trim();
    if (query.length < 3) { setSuggestions([]); return; }
    const handle = setTimeout(() => {
      fetch(`https://api-adresse.data.gouv.fr/search/?q=${encodeURIComponent(query)}&limit=5${ville ? "&type=municipality" : ""}`)
        .then((r) => r.json())
        .then((data) => setSuggestions(data.features || []))
        .catch(() => setSuggestions([]));
    }, 350);
    return () => clearTimeout(handle);
  }, [value, ville]);

  function handleSubmit(event) {
    event.preventDefault();
    if (!value.trim()) return;
    onManualSubmit(value.trim());
    setSuggestions([]);
  }

  return (
    <label className="radar-field radar-address-field">
      <form className="address-autocomplete-row" onSubmit={handleSubmit}>
        <input
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder || (ville ? "Ville ou code postal" : "Numéro, rue, ville, code postal")}
          autoComplete="off"
          autoFocus={autoFocus}
        />
        <button type="submit" className="radar-chat-send" disabled={!value.trim()} aria-label={ville ? "Valider cette ville" : "Valider cette adresse"}>
          <SendIcon />
        </button>
      </form>
      {suggestions.length > 0 ? (
        <ul className="radar-address-suggestions">
          {suggestions.map((feature) => (
            <li key={feature.properties.id}>
              <button type="button" onClick={() => { onSelect(feature); setSuggestions([]); }}>
                <PinIcon />
                {ville && feature.properties.postcode ? `${feature.properties.label} (${feature.properties.postcode})` : feature.properties.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </label>
  );
}
