// Koji Client · Aide (maquette CLI-06) : quatre thèmes, leurs questions et
// des réponses courtes, d'après le fonctionnement réel de Koji. La question
// tapée en tête filtre cette liste sur l'appareil (pas d'IA : la FAQ couvre
// les questions de la maquette, et chaque réponse renvoie à sa page). Pas de
// « prix recommandé » : aucun prix n'est calculé par Koji pour le
// particulier (décision du 10 novembre).

// Une seule FAQ pour le site et l'app Koji (lot D, audit G2 et outils #59) :
// l'app lit la même liste (GET /api/client/aide), avec une copie générée
// pour le mode hors ligne (scripts/generer-aide-client-dart.mjs →
// mobile/lib/apps/client/aide_client_faq.g.dart). Chaque réponse renvoie à
// la bonne page (CLI-06 « Koji répond ou renvoie à la bonne page ») : `web`
// pour le site, `app` pour la route de l'app Koji.

const LIEN = {
  projets: { libelle: "Aller à Mes projets", web: "/client", app: "/client-home" },
  publier: { libelle: "Décrire un projet", web: "/client/radar/new", app: "/client/marketplace/new" },
  messages: { libelle: "Aller à Messages", web: "/client/messages", app: "/client/messages" },
  paiements: { libelle: "Aller à Paiements", web: "/client/paiements", app: "/client/paiements" },
  profil: { libelle: "Aller au Profil", web: "/client/profil", app: "/client/profil" },
  parametres: { libelle: "Aller aux Paramètres", web: "/client/parametres", app: "/client/parametres" }
};

const q = (question, reponse, lien = null) => ({ question, reponse, lien });

export const THEMES_AIDE = [
  {
    cle: "devis",
    titre: "Mon devis",
    questions: [
      q("Comment comparer les propositions ?", "Dans Mes projets, ouvrez votre demande puis « Comparer » : une colonne par entreprise, avec son prix, la date de début, la visite, l'assurance décennale et les garanties. Les entreprises sont classées par date de réponse, pas par paiement.", LIEN.projets),
      q("Qui fixe le prix des travaux ?", "Chaque entreprise, avec ses propres tarifs. Koji ne calcule aucun prix pour vous. Une estimation envoyée avant la visite est confirmée par le devis après la visite.", LIEN.projets),
      q("Puis-je changer d'avis après signature ?", "Si vous avez signé en ligne ou chez vous, vous avez 14 jours pour annuler (vous rétracter), sans donner de motif : ouvrez votre chantier, onglet Devis, « Me rétracter ». Un devis signé dans les locaux de l'entreprise n'ouvre pas ce délai.", LIEN.projets),
      q("Publier une demande coûte-t-il quelque chose ?", "Non. Décrire vos travaux, avec l'assistant Koji ou vous-même, et recevoir des propositions est gratuit.", LIEN.publier)
    ]
  },
  {
    cle: "chantier",
    titre: "Le chantier",
    questions: [
      q("Qui voit mes photos ?", "Les photos jointes à votre demande ne sont pas montrées aux entreprises d'office. Quand une entreprise les demande, vous les débloquez pour elle seule, dans Messages.", LIEN.messages),
      q("Quand mon téléphone est-il transmis ?", "Seulement quand vous confirmez une visite avec une entreprise, et à elle seule. Avant, vous échangez dans Messages.", LIEN.messages),
      q("Comment signaler un problème ?", "Sur la page de votre chantier, « Signaler quelque chose » : une photo et un message, sur tout le chantier ou sur un ouvrage. L'entreprise le reçoit comme une réserve proposée et vous répond ; vous êtes prévenu quand elle le prend en compte. Après la réception, c'est possible pendant un an.", LIEN.projets),
      q("Qu'est-ce qu'une réserve ?", "Un défaut constaté à la réception des travaux et noté sur le procès-verbal. L'entreprise doit le corriger ; la réserve est alors levée. La garantie de parfait achèvement court un an après la réception.", LIEN.projets)
    ]
  },
  {
    cle: "paiements",
    titre: "Paiements",
    questions: [
      q("Quand payer ?", "Aux étapes prévues par le devis signé : souvent un acompte, puis des situations au fil des travaux, et le solde à la fin. Si vous avez signé chez vous, aucun paiement ne peut vous être demandé avant 7 jours.", LIEN.paiements),
      q("Qu'est-ce que la retenue de garantie ?", "Si le devis la prévoit, vous gardez au plus 5 % du prix pendant un an après la réception, le temps que les réserves soient levées. Elle est ensuite versée à l'entreprise.", LIEN.paiements),
      q("Où est mon reçu ?", "Dans Paiements, avec chaque facture à régler ou réglée, et dans l'onglet Documents de votre chantier : factures, reçus des paiements en ligne, devis signé.", LIEN.paiements)
    ]
  },
  {
    cle: "compte",
    titre: "Mon compte",
    questions: [
      q("Changer de téléphone ou d'adresse", "Profil › Coordonnées pour le nom et le téléphone, Profil › Mon logement pour l'adresse. Sur un nouveau téléphone, installez Koji et connectez-vous avec la même adresse e-mail : vos projets vous suivent. Pour changer d'adresse e-mail, écrivez à contact@getkoji.io.", LIEN.profil),
      q("Supprimer mes données", "Profil › Mes données : téléchargez vos devis signés et vos factures (PDF) et vos données, puis demandez la suppression du compte. Elle est faite sous 30 jours ; les devis signés et les factures restent aussi chez chaque entreprise pendant la durée légale.", LIEN.profil),
      q("Langue", "Koji Client est en français. Les compagnons qui écrivent dans une autre langue peuvent faire traduire leurs messages en français avant de vous les envoyer.", LIEN.parametres),
      q("Revenir sans mot de passe", "Sur l'écran de connexion, « Retrouver mon projet » : saisissez votre adresse e-mail, vous recevez un code valable 10 minutes.")
    ]
  }
];

// Résumé d'un thème sous son titre (« Comment comparer… ? Qui fixe… ? »).
export function resumeTheme(theme) {
  const liste = theme.questions.map((x) => x.question);
  if (liste.every((x) => x.endsWith("?"))) return liste.join(" ");
  return `${liste.map((x, i) => (i ? x[0].toLowerCase() + x.slice(1) : x)).join(", ")}.`;
}

const sansAccents = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const MOTS_VIDES = new Set(["je", "j", "puis", "peux", "est", "ce", "que", "qu", "le", "la", "les", "un", "une", "de", "des", "du", "d", "l", "a", "au", "aux", "mon", "ma", "mes", "et", "ou", "en", "il", "on", "pour", "comment", "quoi", "qui", "quand", "apres", "avoir"]);

// Questions dont le texte contient tous les mots utiles de la recherche
// (sans accents ni mots vides ; préfixe accepté : « annul » → « annuler »).
export function chercherAide(recherche, themes = THEMES_AIDE) {
  const mots = sansAccents(recherche).split(/[^a-z0-9]+/).filter((m) => m.length > 1 && !MOTS_VIDES.has(m));
  if (!mots.length) return [];
  const resultats = [];
  for (const theme of themes) {
    for (const { question, reponse, lien } of theme.questions) {
      const texte = sansAccents(`${question} ${reponse} ${theme.titre}`);
      const mots2 = texte.split(/[^a-z0-9]+/);
      if (mots.every((m) => mots2.some((x) => x.startsWith(m.length > 4 ? m.slice(0, Math.max(4, m.length - 2)) : m)))) resultats.push({ theme: theme.titre, question, reponse, lien });
    }
  }
  return resultats;
}
