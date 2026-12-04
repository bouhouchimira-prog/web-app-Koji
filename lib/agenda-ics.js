// « Ajouter à mon agenda » (audit du 1er déc., messagerie ligne 28) : la
// visite confirmée au format iCalendar (RFC 5545), lisible par Google
// Agenda, Apple Calendrier et Outlook. Le fichier est fabriqué dans le
// navigateur ou dans l'app, sans appel au serveur. Règles pures, testées
// dans tests/unit/lot-g2-messagerie.test.js ; port Dart dans
// mobile/lib/features/marketplace/agenda_ics.dart (mêmes règles).

const DUREE_MIN = 60;

const deuxChiffres = (n) => String(n).padStart(2, "0");
// Date UTC au format iCalendar : 20261204T130000Z.
export function dateIcs(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getUTCFullYear()}${deuxChiffres(d.getUTCMonth() + 1)}${deuxChiffres(d.getUTCDate())}T${deuxChiffres(d.getUTCHours())}${deuxChiffres(d.getUTCMinutes())}${deuxChiffres(d.getUTCSeconds())}Z`;
}

// Texte échappé (virgule, point-virgule, antislash, retours à la ligne).
export function texteIcs(s = "") {
  return String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

// Lignes de 75 octets au plus, suite précédée d'une espace (RFC 5545 §3.1).
function plier(ligne) {
  const octets = new TextEncoder();
  const morceaux = [];
  let courant = "";
  for (const c of ligne) {
    if (octets.encode(courant + c).length > (morceaux.length ? 74 : 75)) {
      morceaux.push(courant);
      courant = c;
    } else {
      courant += c;
    }
  }
  morceaux.push(courant);
  return morceaux.join("\r\n ");
}

/**
 * Fichier .ics d'une visite. `uid` stable (même visite = même événement si
 * on l'ajoute deux fois). Renvoie "" si la date est illisible.
 */
export function visiteIcs({ uid = "", debut = "", dureeMin = DUREE_MIN, titre = "Visite", lieu = "", description = "", maintenant = new Date().toISOString() } = {}) {
  const d = dateIcs(debut);
  if (!d) return "";
  const fin = dateIcs(new Date(new Date(debut).getTime() + Math.max(15, Number(dureeMin) || DUREE_MIN) * 60000).toISOString());
  const lignes = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Koji//Visite//FR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${texteIcs(uid || `visite-${d}`)}@getkoji.io`,
    `DTSTAMP:${dateIcs(maintenant)}`,
    `DTSTART:${d}`,
    `DTEND:${fin}`,
    `SUMMARY:${texteIcs(titre)}`,
    lieu ? `LOCATION:${texteIcs(lieu)}` : "",
    description ? `DESCRIPTION:${texteIcs(description)}` : "",
    "BEGIN:VALARM",
    "TRIGGER:-PT1H",
    "ACTION:DISPLAY",
    `DESCRIPTION:${texteIcs(titre)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR"
  ].filter(Boolean);
  return `${lignes.map(plier).join("\r\n")}\r\n`;
}

/** Nom du fichier proposé : « visite-2026-12-04.ics ». */
export function nomFichierIcs(debut = "") {
  const d = new Date(debut);
  return Number.isNaN(d.getTime()) ? "visite.ics" : `visite-${d.toISOString().slice(0, 10)}.ics`;
}

/**
 * Visites confirmées d'un fil Radar (côté client) : la proposition dont la
 * réponse est « accepted », à venir. [{ id, rdvDate }]
 */
export function visitesConfirmees(messages = [], maintenant = new Date().toISOString()) {
  const acceptees = new Set(messages.filter((m) => m.kind === "rdv_response" && m.rdvStatus === "accepted").map((m) => m.respondsToId));
  return messages
    .filter((m) => m.kind === "rdv_proposal" && acceptees.has(m.id) && m.rdvDate && new Date(m.rdvDate).getTime() > new Date(maintenant).getTime())
    .map((m) => ({ id: m.id, rdvDate: m.rdvDate }));
}

/** Téléchargement dans le navigateur (site). */
export function telechargerIcs(contenu, nom = "visite.ics") {
  if (typeof window === "undefined" || !contenu) return;
  const url = URL.createObjectURL(new Blob([contenu], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nom;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
