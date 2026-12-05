import { ok } from "../../../../lib/http";

// Ancien journal de la conversation Radar (2 oct), retiré (audit B15, 5 déc.).
// Il réécrivait le blob partagé koji_web_state à chaque message, avec un
// historique non borné envoyé par le navigateur. Depuis le 2 déc., le
// serveur journalise chaque tour lui-même dans ai_conversations
// (app/api/radar-chat/route.js) ; ni la page du site ni l'app ne l'appellent
// plus (l'app ne l'a jamais fait). Gardée en réponse vide plutôt que
// supprimée : un onglet ouvert sur une ancienne version de la page pourrait
// encore l'appeler, et ne doit pas voir d'erreur. Rien n'est lu ni écrit ;
// les conversations déjà enregistrées dans db.radarConversations restent
// lisibles par l'admin (app/api/admin/conversations) et dans l'export RGPD.
export async function POST() {
  return ok({ saved: true });
}
