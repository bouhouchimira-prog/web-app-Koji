import { NextResponse } from 'next/server'
import { sessionBackOffice } from '@/lib/require-admin'
import { CONFIRMATION, resumeBilan, supprimerDefinitivement } from '@/lib/bo/rgpd'
import { journaliser } from '@/lib/bo/journal'

// Suppression définitive du compte d'un particulier (page Suppressions) :
// le site l'exécute et marque la demande traitée (date, administrateur,
// bilan) ; le back-office l'inscrit au journal des accès. La confirmation
// tapée est revérifiée ici, pas seulement dans le navigateur.
export async function POST(request: Request) {
  const admin = await sessionBackOffice()
  if (!admin) return NextResponse.json({ error: 'Non autorisé' }, { status: 401 })
  const body = await request.json().catch(() => ({}))
  const requestId = String(body.requestId || '')
  if (!requestId) return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 })
  if (String(body.confirmation || '').trim() !== CONFIRMATION) return NextResponse.json({ error: `Tapez ${CONFIRMATION} pour confirmer.` }, { status: 400 })
  const email = String(admin.email || '')
  const r = await supprimerDefinitivement(requestId, email)
  if (!r.ok) return NextResponse.json({ error: r.erreur }, { status: r.status })
  const { bilan, erreurs, comptes } = r.data
  const journal = await journaliser({
    admin: email,
    action: 'suppression définitive d’un compte particulier',
    cibleType: 'particulier',
    cibleId: comptes.siteId || comptes.supabaseUserId || requestId,
    motif: `RGPD art. 17 · demande ${requestId} · ${resumeBilan(bilan)}${erreurs.length ? ` · ${erreurs.length} erreur(s)` : ''}`
  })
  return NextResponse.json({ bilan, erreurs, resume: resumeBilan(bilan), journal })
}
