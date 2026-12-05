// Pastille de catégorie d'un chantier du Radar (note d'ABL v2 : la couleur
// est celle du chantier, pas du jeton). Au-delà de 60 000 €, le nom n'est
// pas encore choisi : la tranche s'affiche. Rien si la catégorie manque.
export function CategorieChantier({ c }) {
  if (!c?.id) return null;
  return <span className={`rd-cat ${c.id}`} title={`Chantier de ${c.tranche}`}>{c.nom || c.tranche}</span>;
}
