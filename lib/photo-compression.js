// Photos réduites dans le navigateur avant l'envoi (audit A6, lot D) : une
// photo de téléphone (4 000 px, 3 à 6 Mo) dépassait vite la limite de corps
// des fonctions Vercel (~4,5 Mo) et celle des images de l'API. Plus grand
// côté 1 600 px, JPEG qualité 0,7 : quelques centaines de Ko, assez pour
// lire un mur ou une fuite.

export const PHOTO_COTE_MAX = 1600;
export const PHOTO_QUALITE = 0.7;
export const MESSAGE_PHOTOS_TROP_LOURDES = "Vos photos sont trop lourdes pour être envoyées. Retirez-en une ou deux, puis réessayez.";

/** Dimensions réduites en gardant les proportions (jamais agrandies). */
export function dimensionsCible(largeur, hauteur, max = PHOTO_COTE_MAX) {
  const l = Math.max(1, Math.round(Number(largeur) || 0));
  const h = Math.max(1, Math.round(Number(hauteur) || 0));
  const ratio = Math.min(1, max / Math.max(l, h));
  return { largeur: Math.max(1, Math.round(l * ratio)), hauteur: Math.max(1, Math.round(h * ratio)) };
}

/** Taille approximative (octets) d'une photo en data URL base64. */
export function poidsDataUrl(dataUrl) {
  const i = String(dataUrl || "").indexOf(",");
  return i < 0 ? 0 : Math.floor(((String(dataUrl).length - i - 1) * 3) / 4);
}

function lireDataUrl(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => resolve("");
    reader.readAsDataURL(file);
  });
}

/** Fichier image → data URL JPEG réduite ; la photo d'origine si le navigateur ne sait pas la lire. */
export async function compresserPhoto(file, { max = PHOTO_COTE_MAX, qualite = PHOTO_QUALITE } = {}) {
  const origine = await lireDataUrl(file);
  if (typeof document === "undefined" || !origine) return origine;
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = origine;
    });
    const { largeur, hauteur } = dimensionsCible(image.naturalWidth || image.width, image.naturalHeight || image.height, max);
    const canvas = document.createElement("canvas");
    canvas.width = largeur;
    canvas.height = hauteur;
    const ctx = canvas.getContext("2d");
    if (!ctx) return origine;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, largeur, hauteur);
    ctx.drawImage(image, 0, 0, largeur, hauteur);
    const reduite = canvas.toDataURL("image/jpeg", qualite);
    return reduite && reduite.length < origine.length ? reduite : origine;
  } catch {
    return origine;
  }
}
