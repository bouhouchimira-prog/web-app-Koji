// iOS Universal Links (lot E, audit du 1er déc. 2026, n° 11) : contenu de
// https://getkoji.io/.well-known/apple-app-site-association
// (app/.well-known/apple-app-site-association/route.js). Un lien
// /client/… ou /signature/… ouvre l'app Koji (com.koji.client) ; les avenants
// restent sur le site. Sans identifiant d'équipe Apple valable, rien n'est
// associé : le lien s'ouvre dans Safari, comme avant.
export function associationApple(teamId = "") {
  const id = String(teamId || "").trim();
  const details = /^[A-Z0-9]{10}$/.test(id)
    ? [{
        appIDs: [`${id}.com.koji.client`],
        components: [
          { "/": "/signature/avenant/*", exclude: true },
          { "/": "/client" },
          { "/": "/client/*" },
          { "/": "/signature/*" }
        ]
      }]
    : [];
  return { applinks: { details } };
}
