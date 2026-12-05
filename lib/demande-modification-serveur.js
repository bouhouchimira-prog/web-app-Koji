import { readDb, writeDb } from "./db.js";
import { getSupabaseAdmin } from "./supabase.js";
import { fixText } from "./text.js";
import { normalizeEmail } from "./portal-acces.js";
import { notifierEntreprise, notifMessageDevis } from "./notifications-entreprise.js";
import { refusDemandeModification, texteDemandeModification } from "./demande-modification.js";

// « Demander une modification » (audit 5, n° 31), côté serveur : le message
// est écrit dans le fil du devis (quote_messages, comme « Poser une
// question » et Messages de Koji Pro), puis l'entreprise reçoit la
// notification habituelle d'un message du client. Utilisé par Koji Client
// (app/api/client/chantier/[quoteId]/modification, site et app Koji) et par
// la page du lien (app/api/signatures/[token]/modification).
//
// `db` : base déjà lue par l'appelant (sinon lue ici) ; `particulierUserId`
// : compte Koji Client, pour respecter un blocage entre les deux ;
// `supabase` et `ecrire` : remplacés dans les tests (rien n'est écrit).
export async function enregistrerDemandeModification({ quote, texte, auteurNom = "", auteurEmail = "", db = null, particulierUserId = "", supabase = null, ecrire = writeDb, maintenant = new Date().toISOString() }) {
  const refus = refusDemandeModification(quote);
  if (refus) return refus;
  const message = texteDemandeModification(fixText(String(texte || "")));
  if (!message) return { erreur: "Écrivez ce que vous souhaitez changer.", code: 400 };
  const client = supabase || getSupabaseAdmin();
  const { data: ligne, error } = await client
    .from("quote_messages")
    .insert({ quote_id: quote.id, text: message, author_name: fixText(String(auteurNom || quote.client || "Client")).trim() || "Client", author_email: normalizeEmail(auteurEmail || "") })
    .select()
    .single();
  if (error || !ligne) return { erreur: "La demande n'est pas partie. Réessayez.", code: 500 };
  try {
    const base = db || (await readDb());
    notifierEntreprise(base, notifMessageDevis(quote, { texte: message, client: auteurNom || quote.client }), { particulierUserId, maintenant });
    await ecrire(base);
  } catch (error) {
    // La demande est dans le fil : une notification manquée ne l'annule pas.
    console.warn(`demande de modification : notification non écrite (${error.message})`);
  }
  return { ok: true, message: { id: String(ligne.id || ""), texte: message, le: ligne.created_at || maintenant } };
}
