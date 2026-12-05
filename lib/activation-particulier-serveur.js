import { makeToken } from "./db";
import { readUsers, writeUsers } from "./particulier-users";
import { sendParticulierVerificationEmail } from "./mailer";
import { compteParticulierParEmail, preparerNouveauLienActivation } from "./activation-particulier";

// Renvoi du lien d'activation d'un compte Koji (particulier) qui ne l'a pas
// encore utilisé (audit du 1er déc. 2026, n° 16). Partagé par
// /api/auth/resend-activation et /api/auth/particulier-signup (réinscription
// d'une adresse déjà inscrite mais jamais activée). La limite d'envoi est à
// la charge de l'appelant. Ne dit jamais si l'adresse existe : renvoie
// seulement si un e-mail est parti.
export async function renvoyerLienActivationParticulier(email, appUrl) {
  const users = await readUsers();
  const user = compteParticulierParEmail(users, email);
  const jeton = preparerNouveauLienActivation(user, { nouveauJeton: () => makeToken("activate") });
  if (!jeton) return false;
  await writeUsers(users);
  const activationUrl = `${appUrl}/activate?token=${jeton}&type=particulier`;
  const envoi = await sendParticulierVerificationEmail({ email: user.email, name: user.name, activationUrl });
  return Boolean(envoi?.ok);
}
