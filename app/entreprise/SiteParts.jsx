import KojiWordmark from '../../components/KojiWordmark';
import { metierHref } from './metiers/metiers-data';
import { CARTES, euros, ht, PRIX, PRIX_PIONNIER } from '../../lib/offres';

// Morceaux communs du site entreprises : SITE-01 (/entreprise) et SITE-03
// (/entreprise/tarifs) — même en-tête, même bloc d'offres, même pied de
// page, pour que les deux pages ne divergent jamais.

export const SIGNUP = '/signup?type=entreprise';
export const LOGIN = '/login?type=entreprise';
export const PARTICULIER = '/particulier';
export const TARIFS = '/entreprise/tarifs';
// Service client Koji Pro (12 nov) : entreprise@ ; contact@ reste celui des particuliers.
export const CONTACT = 'mailto:entreprise@getkoji.io';

export function Check() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 12l5 5L20 6" />
    </svg>
  );
}

// Prix et contenu : note d'ABL v3 revue par les propositions d'Imed
// (lib/offres.js). Prix TTC en gros, HT en petit dessous. Annuel = 10 mois
// payés pour 12 ; Standard n'existe qu'au mois.
export const PLANS = CARTES.map((c) => {
  const p = PRIX[c.id];
  const gratuit = p.mois === 0;
  const mensuelSeul = !gratuit && !p.an;
  return {
    name: c.nom,
    badge: c.badge,
    subtitle: c.pour,
    monthly: gratuit ? '0 €' : `${euros(p.mois)} TTC`,
    monthlyNote: gratuit ? 'pour commencer' : `par mois · ${euros(ht(p.mois))} HT`,
    annual: gratuit ? '0 €' : mensuelSeul ? `${euros(p.mois)} TTC` : `${euros(p.an)} TTC`,
    annualNote: gratuit ? 'pour commencer' : mensuelSeul ? `par mois, au mois seulement · ${euros(ht(p.mois))} HT` : `par an · ${euros(ht(p.an))} HT · 10 mois payés pour 12`,
    table: gratuit ? '0 €' : `${euros(p.mois)} TTC / mois`,
    pionnier: PRIX_PIONNIER[c.id] ? `${euros(PRIX_PIONNIER[c.id].mois)} TTC par mois (${euros(PRIX_PIONNIER[c.id].an)} par an)` : '',
    features: c.points,
    cta: c.cta,
    primary: c.id === 'start',
  };
});

// En-tête collant. `page` : 'accueil' (ancres de la page), 'tarifs' ou
// 'metier'. « Questions » vise la FAQ de la page quand elle en a une.
export function SiteHeader({ page = 'accueil' }) {
  const home = page === 'accueil' ? '' : '/entreprise';
  const faq = page === 'metier' ? '/entreprise#lp-faq' : '#lp-faq';
  return (
    <header className="lp-h">
      <a href="/" className="lp-w" aria-label="Koji, accueil"><KojiWordmark height={16} /></a>
      <nav aria-label="Navigation principale">
        <a href={`${home}#lp-tour`}>Fonctionnalités</a>
        <a href={`${home}#lp-tour`}>Radar des chantiers</a>
        <a href={TARIFS} aria-current={page === 'tarifs' ? 'page' : undefined}>Tarifs</a>
        <a href={faq}>Questions</a>
      </nav>
      <a href={PARTICULIER} className="lp-cli">Vous avez un projet de travaux ?</a>
      <span className="lp-lg" aria-label="Langue : français">FR</span>
      <a href={LOGIN} className="lp-in">Se connecter</a>
      <a href={SIGNUP} className="lp-y">Créer mon compte</a>
    </header>
  );
}

// Choix Mensuel / Annuel en boutons radio + CSS (landing.css) : fonctionne
// sans JavaScript.
// [placesPionniers] : places pionniers restantes (chiffre réel), ou null.
export function PlansBlock({ placesPionniers = null } = {}) {
  return (
    <div className="lp-bill">
      <input type="radio" name="lpb" id="lpb0" defaultChecked aria-label="Prix mensuel" />
      <input type="radio" name="lpb" id="lpb1" aria-label="Prix annuel" />
      <div className="lp-sw">
        <label htmlFor="lpb0">Mensuel</label>
        <label htmlFor="lpb1">Annuel · 2 mois offerts</label>
      </div>
      <div className="lp-pg">
        {PLANS.map((plan, idx) => (
          <div key={plan.name} className={`lp-pl${idx === 0 ? ' first' : ''}`}>
            <div className="lp-pn">
              <b>{plan.name}</b>
              {plan.badge ? <span className="lp-badge">{plan.badge}</span> : null}
            </div>
            <span className="lp-pw">{plan.subtitle}</span>
            <div className="pr m">{plan.monthly}<small>{plan.monthlyNote}</small></div>
            <div className="pr a">{plan.annual}<small>{plan.annualNote}</small></div>
            {plan.pionnier && placesPionniers > 0 ? (
              <p className="lp-pio-px">Prix pionnier {plan.pionnier} · bloqué 24 mois · il reste {placesPionniers} place{placesPionniers > 1 ? 's' : ''}</p>
            ) : null}
            <ul>
              {plan.features.map((feature) => (
                <li key={feature}><Check />{feature}</li>
              ))}
            </ul>
            <a href={SIGNUP} className={plan.primary ? 'lp-y' : 'lp-sec'}>{plan.cta}</a>
          </div>
        ))}
      </div>
    </div>
  );
}

export function PlansFine() {
  return (
    <p className="lp-fine c">
      Prix TTC (TVA 20 %), HT indiqué dessous. Radar des chantiers : des jetons, débités seulement quand un client accepte un rendez-vous avec vous, jamais de commission. Changez d'offre ou arrêtez à tout moment.
    </p>
  );
}

export function EndCta() {
  return (
    <section className="lp-end">
      <div>
        <h2>Votre prochain devis peut partir ce soir.</h2>
        <p>Gratuit pour commencer · iPhone, Android et ordinateur</p>
      </div>
      <a href={SIGNUP} className="lp-y big">Créer mon compte gratuit</a>
    </section>
  );
}

// Pied de page. Métiers et Ressources : pages à créer (SITE-04, SITE-05).
export function SiteFooter({ page = 'accueil' }) {
  const home = page === 'accueil' ? '' : '/entreprise';
  return (
    <>
      <footer className="lp-f">
        <div className="lp-fb">
          <span className="lp-w"><KojiWordmark height={16} /></span>
          <p>Devis, chantiers et factures pour les artisans et entreprises du bâtiment.</p>
          <a href={PARTICULIER} className="lp-cli f">Particulier avec un projet de travaux ? Koji Client</a>
        </div>
        <div className="lp-fc">
          <b>Produit</b>
          <a href={`${home}#lp-tour`}>Devis guidé</a>
          <a href={`${home}#lp-tour`}>Radar des chantiers</a>
          <a href={`${home}#lp-tour`}>Factures</a>
          <a href={`${home}#lp-tour`}>Équipe</a>
          <a href={`${home}#lp-koji`}>Koji, l'assistant</a>
          <a href={TARIFS}>Tarifs</a>
        </div>
        <div className="lp-fc">
          <b>Métiers</b>
          {/* Lien seulement pour les métiers dont la page existe (SITE-04). */}
          {['Plombier', 'Électricien', 'Carreleur', 'Peintre', 'Maçon'].map((nom) => (
            <a key={nom} href={metierHref(nom)}>{nom}</a>
          ))}
          <a>Tous les métiers</a>
        </div>
        <div className="lp-fc">
          <b>Ressources</b>
          <a href="/aide">Aide</a>
          <a>Facture électronique 2026</a>
          <a>TVA dans le bâtiment</a>
          <a>Modèles de devis</a>
        </div>
        <div className="lp-fc">
          <b>Koji</b>
          <a href="/a-propos">À propos</a>
          <a href="/entreprise/contact">Contact</a>
          <a href="/legal/mentions-legales">Mentions légales</a>
          <a href="/legal/conditions-professionnels">Conditions d'utilisation</a>
          <a href="/legal/confidentialite">Confidentialité</a>
          <a href="/legal/cookies">Cookies</a>
        </div>
        <div className="lp-fl">
          <span>© 2026 Koji</span>
          <span>Fait à Paris</span>
        </div>
      </footer>

      {/* Téléphone : l'action reste sous le pouce */}
      <div className="lp-mbar">
        <a href={SIGNUP} className="lp-y">Créer mon compte gratuit</a>
      </div>
    </>
  );
}
