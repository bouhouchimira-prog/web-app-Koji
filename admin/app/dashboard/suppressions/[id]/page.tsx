import Link from 'next/link'
import { notFound } from 'next/navigation'
import { date, dateHeure, masque } from '@/lib/bo/format'
import { apercuSuppression, demandeTraitee, echeance, estDemandeParticulier, resumeBilan, texteApple, type LigneBilan } from '@/lib/bo/rgpd'
import { journaliser } from '@/lib/bo/journal'
import { exigerBackOffice } from '@/lib/require-admin'
import SupprimerCompte from './SupprimerCompte'

// Une demande de suppression : qui la fait, les comptes visés, puis
// exactement ce qui sera supprimé, anonymisé ou gardé (calculé par le site
// sur les données du moment), et le bouton « Supprimer définitivement ».
// L'ouverture est inscrite au journal des accès.
export const dynamic = 'force-dynamic'

const s = (v: unknown) => String(v ?? '')
const emailMasque = (e: string) => (e.includes('@') ? `${masque(e.split('@')[0], 2)}@${e.split('@')[1]}` : e || '—')

function Bloc({ titre, lignes, vide }: { titre: string; lignes: LigneBilan[]; vide: string }) {
  return (
    <div className="bo-card">
      <h2>{titre}</h2>
      {lignes.length ? lignes.map((l) => (
        <div key={l.cle} className="bo-alerte"><div><b>{l.libelle}</b>{l.detail ? <small>{l.detail}</small> : null}</div><span className="bo-tag">{l.nombre}</span></div>
      )) : <p className="bo-note">{vide}</p>}
    </div>
  )
}

export default async function DemandeSuppression({ params }: { params: Promise<{ id: string }> }) {
  const admin = await exigerBackOffice()
  const id = decodeURIComponent((await params).id)
  const r = await apercuSuppression(id, s(admin?.email))
  if (!r.ok && r.status === 404) notFound()
  if (!r.ok) {
    return (
      <div className="bo">
        <div className="bo-h"><div><span className="bo-eyebrow"><Link href="/dashboard/suppressions">Suppressions</Link></span><h1>Demande de suppression</h1></div></div>
        <p className="bo-err">{r.erreur}</p>
      </div>
    )
  }
  const { demande, comptes, plan, apple } = r.data
  await journaliser({ admin: s(admin?.email), action: 'aperçu d’une demande de suppression', cibleType: 'particulier', cibleId: comptes.siteId || comptes.supabaseUserId || id, motif: `RGPD art. 17 · demande ${id}` })

  const part = estDemandeParticulier(demande)
  const fini = demandeTraitee(demande)
  const bilan = (demande.bilan || {}) as Record<string, number | string>
  const erreurs = (demande.erreurs || []) as string[]
  const nom = s(comptes.nom || demande.requesterName) || 'Sans nom'

  return (
    <div className="bo">
      <div className="bo-h">
        <div><span className="bo-eyebrow"><span className="bo-u client">Koji Client</span> <Link href="/dashboard/suppressions">Suppressions</Link> › {nom}</span><h1>Suppression du compte</h1></div>
        <div className="bo-acts"><span className={`bo-tag ${fini ? 'gris' : 'plein'}`}>{fini ? 'Traitée' : part ? `À traiter avant le ${date(echeance(demande))}` : 'Koji Pro · à la main'}</span></div>
      </div>
      <div className="bo-g2 fiche">
        <div className="bo">
          <div className="bo-card">
            <h2>La demande</h2>
            <div className="bo-kv"><span>Demandée par</span><b>{nom} · {emailMasque(s(comptes.email || demande.requesterEmail))}</b></div>
            <div className="bo-kv"><span>Depuis</span><b>{part ? (s(demande.sessionKind) === 'particulier' ? 'Koji · espace du site' : 'Koji · app') : 'Koji Pro'}</b></div>
            <div className="bo-kv"><span>Reçue</span><b>{dateHeure(s(demande.createdAt))}</b></div>
            <div className="bo-kv"><span>Raison</span><b>{s(demande.reason) || '—'}</b></div>
            <div className="bo-kv"><span>Compte du site</span><b>{comptes.siteId ? <Link href={`/dashboard/particuliers/${encodeURIComponent(comptes.siteId)}`}>{comptes.siteId}</Link> : 'aucun'}</b></div>
            <div className="bo-kv"><span>Compte de l&apos;app</span><b>{comptes.supabaseUserId || 'aucun'}</b></div>
            <div className="bo-kv"><span>Apple</span><b>{apple ? (apple.statut === 'revoque' ? 'révoqué' : 'non révoqué') : 'sans objet'}</b></div>
            <p className="bo-note">{texteApple(apple)}</p>
          </div>
          {fini ? (
            <div className="bo-card">
              <h2>Suppression faite</h2>
              <div className="bo-kv"><span>Le</span><b>{dateHeure(s(demande.traiteeLe))}</b></div>
              <div className="bo-kv"><span>Par</span><b>{s(demande.traiteePar) || '—'}</b></div>
              <div className="bo-kv"><span>Bilan</span><b>{resumeBilan(bilan)}</b></div>
              {erreurs.length ? <><p className="bo-err">Points à reprendre à la main :</p><ul className="bo-note">{erreurs.map((e, i) => <li key={i}>{e}</li>)}</ul></> : null}
            </div>
          ) : !part ? (
            <div className="bo-card"><h2>Hors de cet outil</h2><p className="bo-note">Demande d&apos;un compte Koji Pro ou d&apos;un ouvrier : elle reste traitée à la main (devis, factures, équipe et abonnement sont en jeu).</p></div>
          ) : (
            <div className="bo-card">
              <h2>Supprimer définitivement</h2>
              {plan.bloquants.length ? plan.bloquants.map((b, i) => <p key={i} className="bo-err">{b}</p>) : (
                <SupprimerCompte requestId={s(demande.id)} nom={nom} />
              )}
              <p className="bo-note">Irréversible. La demande est ensuite marquée traitée (date, administrateur, bilan) et la suppression inscrite au journal des accès. Pensez à confirmer à la personne par e-mail que c&apos;est fait.</p>
            </div>
          )}
        </div>
        <div className="bo">
          {fini ? <p className="bo-note">Ci-dessous, ce qui reste aujourd&apos;hui dans les données (normalement plus rien à supprimer).</p> : null}
          <Bloc titre="Supprimé définitivement" lignes={plan.supprime} vide="Rien à supprimer." />
          <Bloc titre="Anonymisé (gardé sans son nom)" lignes={plan.anonymise} vide="Rien à anonymiser." />
          <Bloc titre="Gardé" lignes={plan.garde} vide="Rien n’est gardé." />
          <p className="bo-note">Les devis et factures restent chez chaque entreprise, tels quels : elles doivent les conserver (obligation comptable, 10 ans). Le code ne prévoit pas d&apos;anonymiser le client sur ces documents.</p>
        </div>
      </div>
    </div>
  )
}
