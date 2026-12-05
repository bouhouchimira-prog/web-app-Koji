import { createHmac } from 'crypto'
import type { Ligne } from './client'
import { exigerBackOffice } from '@/lib/require-admin'
import { etatWeb } from './donnees'

// Suppression du compte d'un particulier (RGPD art. 17, page
// « Suppressions »). L'aperçu et la suppression sont faits par le site
// (koji-web, /api/interne/rgpd-suppression, règles dans
// lib/rgpd-particulier.js) : c'est lui qui tient la base partagée. Requête
// signée comme pour les signalements (lib/interne-signature.js dans
// koji-web) ; le back-office inscrit chaque suppression au journal.
const SITE = process.env.KOJI_WEB_URL || 'https://getkoji.io'
const s = (v: unknown) => String(v ?? '')

export const JOURS_REPONSE = 30
export const CONFIRMATION = 'SUPPRIMER'

// Même règle que le site (lib/rgpd-particulier.js) : demande de l'app Koji
// ou de l'espace particulier.
export function estDemandeParticulier(d: Ligne) {
  if (s(d.sessionKind) === 'particulier') return true
  if (s(d.sessionKind) === 'ouvrier') return false
  return ['particulier', 'client', 'portal'].includes(s(d.accountType).toLowerCase())
}
export const demandeTraitee = (d: Ligne) => ['supprime', 'traite', 'traitee', 'refuse'].includes(s(d.status).toLowerCase())
export const echeance = (d: Ligne) => new Date((Date.parse(s(d.createdAt)) || 0) + JOURS_REPONSE * 86400000).toISOString()

export async function demandesSuppression(): Promise<Ligne[]> {
  await exigerBackOffice()
  const db = await etatWeb()
  return ((db.accountDeletionRequests || []) as Ligne[]).slice().sort((a, b) => s(b.createdAt).localeCompare(s(a.createdAt)))
}

export type LigneBilan = { cle: string; libelle: string; nombre: number; detail: string }
export type Plan = { supprime: LigneBilan[]; anonymise: LigneBilan[]; garde: LigneBilan[]; bloquants: string[] }
export type Apple = { statut: string; detail?: string; le?: string } | null
export type Comptes = { siteId: string; supabaseUserId: string; nom: string; email: string }
export type Apercu = { demande: Ligne; comptes: Comptes; plan: Plan; photos: number; apple: Apple }
export type Resultat = { ok: true; bilan: Record<string, number | string>; erreurs: string[]; comptes: Comptes }

export function texteApple(a: Apple) {
  if (!a) return 'Sans objet (compte sans « Se connecter avec Apple », ou ancienne version de l’app).'
  if (a.statut === 'revoque') return 'Accès Apple révoqué au moment de la demande.'
  const pourquoi = a.statut === 'non_configure' ? 'clé Sign in with Apple absente du serveur' : s(a.detail) || a.statut
  return `Non révoqué (${pourquoi}). Le code Apple ne vaut que 5 minutes et n’est pas conservé : la révocation ne peut pas être refaite d’ici. La personne peut retirer Koji dans Réglages › son nom › Connexion et sécurité › Se connecter avec Apple.`
}

export function resumeBilan(b: Record<string, number | string>) {
  const n = (k: string) => Number(b[k]) || 0
  const p = (k: string, un: string, plus: string) => (n(k) ? `${n(k)} ${n(k) > 1 ? plus : un}` : '')
  return [
    n('compte') ? 'compte du site' : '', n('compteApp') ? 'compte de l’app' : '',
    p('demandes', 'demande', 'demandes'), p('messages', 'message', 'messages'), p('notifications', 'notification', 'notifications'),
    p('avis', 'avis', 'avis'), p('urgences', 'urgence anonymisée', 'urgences anonymisées'), p('photos', 'photo', 'photos')
  ].filter(Boolean).join(', ') || 'rien à effacer'
}

function cle() {
  const k = process.env.SUPABASE_SERVICE_ROLE_KEY
  return k ? createHmac('sha256', k).update('koji-appels-internes-v1').digest() : null
}

async function appeler<T>(action: 'apercu' | 'supprimer', requestId: string, par: string): Promise<{ ok: true; data: T } | { ok: false; erreur: string; status: number }> {
  await exigerBackOffice()
  const k = cle()
  if (!k) return { ok: false, erreur: 'SUPABASE_SERVICE_ROLE_KEY manquant.', status: 500 }
  const corps = JSON.stringify({ action, requestId, par })
  const t = String(Date.now())
  const signature = `${t}.${createHmac('sha256', k).update(`${t}.${corps}`).digest('base64url')}`
  try {
    const r = await fetch(`${SITE}/api/interne/rgpd-suppression`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-koji-interne': signature },
      body: corps,
      cache: 'no-store'
    })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return { ok: false, erreur: s(j.error) || `Erreur du site (${r.status}).`, status: r.status }
    return { ok: true, data: j as T }
  } catch {
    return { ok: false, erreur: 'Le site ne répond pas.', status: 502 }
  }
}

export const apercuSuppression = (requestId: string, par: string) => appeler<Apercu>('apercu', requestId, par)
export const supprimerDefinitivement = (requestId: string, par: string) => appeler<Resultat>('supprimer', requestId, par)
