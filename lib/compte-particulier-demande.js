// Espace Koji Client créé ou relié à l'envoi d'une demande (maquettes
// PRO-13.2 / PRO-13.5 « Votre espace Koji se crée à l'envoi, sans mot de
// passe », et CLI-01 « Recevoir les propositions »). Lot C, 2 déc. 2026.
//
// - Un compte particulier existe déjà pour cette adresse : la demande lui
//   est reliée (jamais de changement de son mot de passe ni de son état).
// - Sinon un compte est créé SANS mot de passe et inactif : seul le
//   titulaire de l'adresse y entre, avec le code reçu par e-mail
//   (/api/auth/particulier-code, « Retrouver mon projet »), qui l'active
//   (lib/activation-particulier.js).
// - Une adresse déjà prise par un compte Koji Pro, ou un compte suspendu :
//   rien n'est relié.
//
// Règle pure (testée dans tests/unit/compte-particulier-demande.test.js) :
// modifie `db.users` ; l'appelant écrit la base ensuite.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Ce que la page dit après l'envoi d'une demande KojiPage (réponse de
// /api/site/[slug]/lead) : où la réponse de l'entreprise arrivera.
export function confirmationDemande({ espaceKoji = false, connecte = false } = {}, nom = "L'entreprise") {
  if (connecte) return { texte: `${nom} vous répond dans votre espace Koji : messages, visite et devis au même endroit.`, lien: "/client/messages", libelle: "Ouvrir mes messages" };
  if (espaceKoji) return { texte: `${nom} vous répond dans votre espace Koji, créé avec votre adresse e-mail. Pas de mot de passe : vous y entrez avec un code reçu par e-mail.`, lien: "/login?type=particulier", libelle: "Ouvrir mon espace Koji" };
  return { texte: `${nom} vous répond par téléphone.`, lien: "", libelle: "" };
}
const normal = (e) => String(e || "").trim().toLowerCase();

export function compteParticulierPourDemande(db, { email = "", prenom = "", nom = "", telephone = "", source = "", maintenant = new Date().toISOString(), nouvelId, identifiant = "" } = {}) {
  const adresse = normal(email);
  if (!EMAIL.test(adresse) || adresse.length > 200) return null;
  db.users = Array.isArray(db.users) ? db.users : [];
  const memes = db.users.filter((u) => normal(u?.email) === adresse);
  const particulier = memes.find((u) => u.accountType === "particulier");
  if (particulier) return particulier.suspendu ? null : { user: particulier, cree: false };
  if (memes.length) return null;
  if (typeof nouvelId !== "function") return null;
  const nomComplet = String(nom || prenom || "").trim().slice(0, 80);
  const user = {
    id: nouvelId(),
    email: adresse,
    name: nomComplet || adresse.split("@")[0],
    accountType: "particulier",
    isActive: false,
    activationToken: null,
    activationExpiresAt: null,
    ...(identifiant ? { portalIdentifier: identifiant } : {}),
    createdAt: maintenant,
    updatedAt: maintenant,
    profileComplete: true,
    personal: { firstName: String(prenom || nomComplet.split(/\s+/)[0] || "").trim().slice(0, 60), phone: String(telephone || "").trim().slice(0, 30) },
    clientAccess: { quoteIds: [], projectIds: [] },
    creePar: source || "demande",
    sansMotDePasse: true
  };
  db.users.push(user);
  return { user, cree: true };
}
