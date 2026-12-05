// Archive ZIP sans compression (méthode « stored »), pour rendre plusieurs
// PDF en un seul téléchargement (audit du 1er déc. 2026, n° 56). Les PDF
// sont déjà compressés : les ranger tels quels suffit. Format : APPNOTE
// (en-tête local, données, répertoire central, fin de répertoire), noms en
// UTF-8 (bit 11). Pas de ZIP64 : au plus 65 535 fichiers et 4 Go.

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(octets) {
  let c = 0xffffffff;
  for (let i = 0; i < octets.length; i++) c = TABLE[(c ^ octets[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Date et heure au format DOS (heure locale du serveur, précision 2 s).
function dateDos(d) {
  const annee = Math.max(1980, d.getFullYear());
  return {
    heure: ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() / 2) & 31),
    jour: (((annee - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31)
  };
}

// Noms uniques : « Facture.pdf », « Facture (2).pdf »…
export function nomsUniques(noms = []) {
  const vus = new Map();
  return noms.map((nom) => {
    const propre = String(nom || "document").replace(/[\\:*?"<>|]+/g, "-").replace(/^\/+/, "") || "document";
    const cle = propre.toLowerCase();
    const n = (vus.get(cle) || 0) + 1;
    vus.set(cle, n);
    if (n === 1) return propre;
    const point = propre.lastIndexOf(".");
    return point > propre.lastIndexOf("/") ? `${propre.slice(0, point)} (${n})${propre.slice(point)}` : `${propre} (${n})`;
  });
}

/** fichiers : [{ nom, octets (Uint8Array | Buffer) }] → Buffer du ZIP. */
export function creerZip(fichiers = [], { date = new Date() } = {}) {
  const noms = nomsUniques(fichiers.map((f) => f.nom));
  const { heure, jour } = dateDos(date);
  const locaux = [];
  const centraux = [];
  let decalage = 0;
  fichiers.forEach((f, i) => {
    const donnees = Buffer.from(f.octets || []);
    const nom = Buffer.from(noms[i], "utf8");
    const crc = crc32(donnees);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version nécessaire
    local.writeUInt16LE(0x0800, 6); // noms en UTF-8
    local.writeUInt16LE(0, 8); // stocké, sans compression
    local.writeUInt16LE(heure, 10);
    local.writeUInt16LE(jour, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(donnees.length, 18);
    local.writeUInt32LE(donnees.length, 22);
    local.writeUInt16LE(nom.length, 26);
    local.writeUInt16LE(0, 28);
    locaux.push(local, nom, donnees);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version qui a créé
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(heure, 12);
    central.writeUInt16LE(jour, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(donnees.length, 20);
    central.writeUInt32LE(donnees.length, 24);
    central.writeUInt16LE(nom.length, 28);
    central.writeUInt16LE(0, 30); // extra
    central.writeUInt16LE(0, 32); // commentaire
    central.writeUInt16LE(0, 34); // disque
    central.writeUInt16LE(0, 36); // attributs internes
    central.writeUInt32LE(0, 38); // attributs externes
    central.writeUInt32LE(decalage, 42);
    centraux.push(central, nom);
    decalage += local.length + nom.length + donnees.length;
  });
  const repertoire = Buffer.concat(centraux);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(0, 4);
  fin.writeUInt16LE(0, 6);
  fin.writeUInt16LE(fichiers.length, 8);
  fin.writeUInt16LE(fichiers.length, 10);
  fin.writeUInt32LE(repertoire.length, 12);
  fin.writeUInt32LE(decalage, 16);
  fin.writeUInt16LE(0, 20);
  return Buffer.concat([...locaux, repertoire, fin]);
}
