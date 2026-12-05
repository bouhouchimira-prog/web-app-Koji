'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

// Bouton « Supprimer définitivement » : il faut cocher la vérification,
// taper SUPPRIMER, puis confirmer une dernière fois. Le serveur revérifie
// la confirmation tapée.
const CONFIRMATION = 'SUPPRIMER'

export default function SupprimerCompte({ requestId, nom }: { requestId: string; nom: string }) {
  const router = useRouter()
  const [verifie, setVerifie] = useState(false)
  const [tape, setTape] = useState('')
  const [enCours, setEnCours] = useState(false)
  const [message, setMessage] = useState('')
  const [erreur, setErreur] = useState('')
  const pret = verifie && tape.trim() === CONFIRMATION && !enCours

  async function supprimer() {
    if (!pret) return
    if (!window.confirm(`Supprimer définitivement le compte de ${nom} et ses données ? C’est irréversible.`)) return
    setEnCours(true)
    setErreur('')
    setMessage('')
    const r = await fetch('/api/admin/suppressions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, confirmation: tape.trim() }) })
    const j = await r.json().catch(() => ({}))
    setEnCours(false)
    if (!r.ok) { setErreur(j.error || 'Erreur.'); return }
    const reste = Array.isArray(j.erreurs) && j.erreurs.length ? ` ${j.erreurs.length} point(s) à reprendre à la main, listés sur cette page.` : ''
    setMessage(`Fait : ${j.resume || 'supprimé'}.${reste}${j.journal === false ? ' Attention : la ligne du journal n’a pas pu être écrite.' : ''}`)
    router.refresh()
  }

  return (
    <div>
      <label className="bo-note" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 8 }}>
        <input type="checkbox" checked={verifie} onChange={(e) => setVerifie(e.target.checked)} />
        <span>J&apos;ai vérifié que la demande vient bien de cette personne et relu ce qui sera supprimé.</span>
      </label>
      <div className="bo-form">
        <input value={tape} onChange={(e) => setTape(e.target.value)} placeholder={`Tapez ${CONFIRMATION}`} aria-label={`Tapez ${CONFIRMATION} pour confirmer`} autoComplete="off" />
        <button type="button" className="bo-btn main" disabled={!pret} onClick={supprimer}>{enCours ? '…' : 'Supprimer définitivement'}</button>
      </div>
      {message ? <p className="bo-ok" style={{ marginTop: 10 }}>{message}</p> : null}
      {erreur ? <p className="bo-err">{erreur}</p> : null}
    </div>
  )
}
