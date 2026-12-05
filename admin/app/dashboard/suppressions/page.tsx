import Liste, { type LigneListe } from '@/components/bo/Liste'
import { date, dateHeure, masque, maintenant as horloge } from '@/lib/bo/format'
import { demandesSuppression, demandeTraitee, echeance, estDemandeParticulier, JOURS_REPONSE } from '@/lib/bo/rgpd'
import { exigerBackOffice } from '@/lib/require-admin'

// Suppressions de compte (RGPD art. 17) : les demandes faites depuis l'app
// Koji ou l'espace particulier du site, à traiter sous 30 jours. Chaque
// demande s'ouvre sur ce qui sera supprimé et ce qui reste, puis la
// suppression définitive. Les demandes Koji Pro restent traitées à la main.
export const dynamic = 'force-dynamic'

const s = (v: unknown) => String(v ?? '')
const emailMasque = (e: string) => (e.includes('@') ? `${masque(e.split('@')[0], 2)}@${e.split('@')[1]}` : e)

export default async function Suppressions() {
  await exigerBackOffice()
  const demandes = await demandesSuppression()
  const maintenant = horloge()
  const particuliers = demandes.filter(estDemandeParticulier)
  const ouvertes = particuliers.filter((d) => !demandeTraitee(d))
  const retard = ouvertes.filter((d) => Date.parse(echeance(d)) < maintenant)
  const pro = demandes.filter((d) => !estDemandeParticulier(d) && !demandeTraitee(d))

  const lignes: LigneListe[] = demandes.map((d) => {
    const part = estDemandeParticulier(d)
    const fini = demandeTraitee(d)
    const enRetard = part && !fini && Date.parse(echeance(d)) < maintenant
    const etat = fini ? `Supprimé le ${date(s(d.traiteeLe))}` : !part ? 'À la main' : enRetard ? 'En retard' : 'À traiter'
    return {
      id: s(d.id),
      cellules: [
        { b: s(d.requesterName) || 'Sans nom', small: emailMasque(s(d.requesterEmail)) },
        part ? (s(d.sessionKind) === 'particulier' ? 'Koji · espace du site' : 'Koji · app') : 'Koji Pro',
        dateHeure(s(d.createdAt)),
        fini ? '—' : date(echeance(d)),
        { tag: etat, ton: enRetard ? 'plein' : fini || !part ? 'gris' : '' }
      ],
      filtres: [part ? (fini ? 'traitees' : 'ouvertes') : 'pro', enRetard ? 'retard' : ''].filter(Boolean),
      recherche: `${s(d.requesterName)} ${s(d.requesterEmail)} ${s(d.reason)}`,
      lien: { href: `/dashboard/suppressions/${encodeURIComponent(s(d.id))}`, label: fini || !part ? 'Voir' : 'Examiner' }
    }
  })

  return (
    <div className="bo">
      <div className="bo-h">
        <div><span className="bo-eyebrow"><span className="bo-u client">Koji Client</span> {ouvertes.length} à traiter{retard.length ? ` · ${retard.length} en retard` : ''}</span><h1>Suppressions de compte</h1></div>
      </div>
      <Liste
        colonnes={['Demandé par', 'Depuis', 'Reçue', 'À traiter avant', 'État']}
        lignes={lignes}
        placeholder="Nom, e-mail, raison…"
        filtres={[{ id: 'ouvertes', label: 'À traiter', compte: true }, { id: 'retard', label: 'En retard', compte: true }, { id: 'traitees', label: 'Traitées' }, { id: 'pro', label: 'Koji Pro', compte: true }, { id: 'tous', label: 'Toutes' }]}
        initial="ouvertes"
        vide="Aucune demande."
      />
      <p className="bo-note">Le RGPD impose de répondre sous {JOURS_REPONSE} jours. Ouvrir une demande montre ce qui sera supprimé, ce qui sera anonymisé et ce qui reste chez les entreprises (devis et factures, conservation légale), avant toute suppression. {pro.length ? `${pro.length} demande${pro.length > 1 ? 's' : ''} Koji Pro : traitement à la main, hors de cet outil.` : ''}</p>
    </div>
  )
}
