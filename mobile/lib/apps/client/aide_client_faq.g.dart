// GÉNÉRÉ par scripts/generer-aide-client-dart.mjs depuis lib/aide-client.js.
// Ne pas modifier à la main : changer lib/aide-client.js puis relancer
// « node scripts/generer-aide-client-dart.mjs ».

/// Une question de l'aide : réponse courte et page où aller (route de l'app).
typedef AideQuestion = ({String question, String reponse, String lienLibelle, String lienApp});

/// Un thème de l'aide (maquette CLI-06).
typedef AideTheme = ({String titre, List<AideQuestion> questions});

const List<AideTheme> themesAide = [
  (
    titre: "Mon devis",
    questions: [
      (
        question: "Comment comparer les propositions ?",
        reponse: "Dans Mes projets, ouvrez votre demande puis « Comparer » : une colonne par entreprise, avec son prix, la date de début, la visite, l'assurance décennale et les garanties. Les entreprises sont classées par date de réponse, pas par paiement.",
        lienLibelle: "Aller à Mes projets",
        lienApp: "/client-home",
      ),
      (
        question: "Qui fixe le prix des travaux ?",
        reponse: "Chaque entreprise, avec ses propres tarifs. Koji ne calcule aucun prix pour vous. Une estimation envoyée avant la visite est confirmée par le devis après la visite.",
        lienLibelle: "Aller à Mes projets",
        lienApp: "/client-home",
      ),
      (
        question: "Puis-je changer d'avis après signature ?",
        reponse: "Si vous avez signé en ligne ou chez vous, vous avez 14 jours pour annuler (vous rétracter), sans donner de motif : ouvrez votre chantier, onglet Devis, « Me rétracter ». Un devis signé dans les locaux de l'entreprise n'ouvre pas ce délai.",
        lienLibelle: "Aller à Mes projets",
        lienApp: "/client-home",
      ),
      (
        question: "Publier une demande coûte-t-il quelque chose ?",
        reponse: "Non. Décrire vos travaux, avec l'assistant Koji ou vous-même, et recevoir des propositions est gratuit.",
        lienLibelle: "Décrire un projet",
        lienApp: "/client/marketplace/new",
      ),
    ],
  ),
  (
    titre: "Le chantier",
    questions: [
      (
        question: "Qui voit mes photos ?",
        reponse: "Les photos jointes à votre demande ne sont pas montrées aux entreprises d'office. Quand une entreprise les demande, vous les débloquez pour elle seule, dans Messages.",
        lienLibelle: "Aller à Messages",
        lienApp: "/client/messages",
      ),
      (
        question: "Quand mon téléphone est-il transmis ?",
        reponse: "Seulement quand vous confirmez une visite avec une entreprise, et à elle seule. Avant, vous échangez dans Messages.",
        lienLibelle: "Aller à Messages",
        lienApp: "/client/messages",
      ),
      (
        question: "Comment signaler un problème ?",
        reponse: "Sur la page de votre chantier, « Signaler quelque chose » : une photo et un message, sur tout le chantier ou sur un ouvrage. L'entreprise le reçoit comme une réserve proposée et vous répond ; vous êtes prévenu quand elle le prend en compte. Après la réception, c'est possible pendant un an.",
        lienLibelle: "Aller à Mes projets",
        lienApp: "/client-home",
      ),
      (
        question: "Qu'est-ce qu'une réserve ?",
        reponse: "Un défaut constaté à la réception des travaux et noté sur le procès-verbal. L'entreprise doit le corriger ; la réserve est alors levée. La garantie de parfait achèvement court un an après la réception.",
        lienLibelle: "Aller à Mes projets",
        lienApp: "/client-home",
      ),
    ],
  ),
  (
    titre: "Paiements",
    questions: [
      (
        question: "Quand payer ?",
        reponse: "Aux étapes prévues par le devis signé : souvent un acompte, puis des situations au fil des travaux, et le solde à la fin. Si vous avez signé chez vous, aucun paiement ne peut vous être demandé avant 7 jours.",
        lienLibelle: "Aller à Paiements",
        lienApp: "/client/paiements",
      ),
      (
        question: "Qu'est-ce que la retenue de garantie ?",
        reponse: "Si le devis la prévoit, vous gardez au plus 5 % du prix pendant un an après la réception, le temps que les réserves soient levées. Elle est ensuite versée à l'entreprise.",
        lienLibelle: "Aller à Paiements",
        lienApp: "/client/paiements",
      ),
      (
        question: "Où est mon reçu ?",
        reponse: "Dans Paiements, avec chaque facture à régler ou réglée, et dans l'onglet Documents de votre chantier : factures, reçus des paiements en ligne, devis signé.",
        lienLibelle: "Aller à Paiements",
        lienApp: "/client/paiements",
      ),
    ],
  ),
  (
    titre: "Mon compte",
    questions: [
      (
        question: "Changer de téléphone ou d'adresse",
        reponse: "Profil › Coordonnées pour le nom et le téléphone, Profil › Mon logement pour l'adresse. Sur un nouveau téléphone, installez Koji et connectez-vous avec la même adresse e-mail : vos projets vous suivent. Pour changer d'adresse e-mail, écrivez à contact@getkoji.io.",
        lienLibelle: "Aller au Profil",
        lienApp: "/client/profil",
      ),
      (
        question: "Supprimer mes données",
        reponse: "Profil › Mes données : téléchargez vos devis signés et vos factures (PDF) et vos données, puis demandez la suppression du compte. Elle est faite sous 30 jours ; les devis signés et les factures restent aussi chez chaque entreprise pendant la durée légale.",
        lienLibelle: "Aller au Profil",
        lienApp: "/client/profil",
      ),
      (
        question: "Langue",
        reponse: "Koji Client est en français. Les compagnons qui écrivent dans une autre langue peuvent faire traduire leurs messages en français avant de vous les envoyer.",
        lienLibelle: "Aller aux Paramètres",
        lienApp: "/client/parametres",
      ),
      (
        question: "Revenir sans mot de passe",
        reponse: "Sur l'écran de connexion, « Retrouver mon projet » : saisissez votre adresse e-mail, vous recevez un code valable 10 minutes.",
        lienLibelle: "",
        lienApp: "",
      ),
    ],
  ),
];
