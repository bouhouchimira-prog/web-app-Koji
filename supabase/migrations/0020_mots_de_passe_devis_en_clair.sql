-- 0020 — Plus aucun mot de passe de devis en clair (1er décembre 2026, lot A1)
--
-- Contexte : jusqu'au lot A1, l'app Koji Pro gardait le mot de passe d'accès
-- au devis EN CLAIR dans la colonne quotes.access_password (avec
-- quotes.access_code), et le site gardait le mot de passe Koji Client en
-- clair dans web_extras.clientPortalAccess.password. Depuis le lot A1 :
--   * le serveur crée l'accès de signature des devis de l'app comme pour le
--     site (empreinte scrypt dans web_extras, lib/acces-signature.js) et vide
--     access_password à chaque envoi, relance ou nouveau lien ;
--   * /api/auth/signature-login accepte UNE fois l'ancien couple
--     access_code / access_password d'un devis déjà envoyé, le convertit en
--     empreinte et vide access_password ;
--   * web_extras.clientPortalAccess ne reçoit plus de mot de passe.
--
-- Ce fichier efface ce qui reste. Il ne crée ni ne supprime aucune colonne.
-- À exécuter dans Supabase → SQL Editor, PAR UNE PERSONNE, en deux temps.
--
-- Conséquence voulue : un devis dont access_password est vidé ne s'ouvre plus
-- par l'ancien parcours « Identifiant chantier » de l'app Koji (RPC
-- login_with_access_code), qui fait signer sans information de rétractation
-- (audit du 1er déc., 5-signature n° 69). Il s'ouvre par getkoji.io/signature
-- ou l'écran « J'ai reçu un lien de signature » de l'app Koji.

-- ─── Étape 1 — sans risque, à exécuter dès la mise en ligne du lot A1 ──────

-- 1a. Mot de passe Koji Client en clair dans web_extras.clientPortalAccess.
UPDATE quotes
SET web_extras = web_extras #- '{clientPortalAccess,password}'
WHERE web_extras -> 'clientPortalAccess' ? 'password';

-- 1b. access_password des devis qui n'en ont plus besoin : déjà passés au
-- modèle du site, signés, annulés, archivés ou refusés.
UPDATE quotes
SET access_password = NULL
WHERE access_password IS NOT NULL
  AND (
    COALESCE(web_extras ->> 'signatureAccessIdentifier', '') <> ''
    OR signed_at IS NOT NULL
    OR status IN ('Signe', 'accepte', 'Annule', 'Archive', 'Refuse')
    OR COALESCE(web_extras ->> 'signatureStatus', '') = 'Signe'
  );

-- 1c. Ancien mot de passe en clair du site (avant le hachage, octobre) quand
-- une empreinte existe déjà ou que le devis est signé.
UPDATE quotes
SET web_extras = jsonb_set(web_extras, '{signatureAccessPassword}', '""'::jsonb)
WHERE COALESCE(web_extras ->> 'signatureAccessPassword', '') <> ''
  AND (
    COALESCE(web_extras ->> 'signatureAccessPasswordHash', '') <> ''
    OR signed_at IS NOT NULL
    OR COALESCE(web_extras ->> 'signatureStatus', '') = 'Signe'
  );

-- Contrôle (doit lister ce qui reste en attente de l'étape 2) :
-- SELECT id, reference, status, web_extras ->> 'sentAt' AS envoye_le
-- FROM quotes
-- WHERE access_password IS NOT NULL
--    OR COALESCE(web_extras ->> 'signatureAccessPassword', '') <> '';

-- ─── Étape 2 — plus tard, après la période de transition ──────────────────
-- Quand les clients ayant reçu un ancien devis de l'app ont eu le temps de
-- s'en servir (proposition : 30 jours après la mise en ligne, soit la durée
-- d'un accès), et quand les anciennes versions de l'app Koji Pro (qui écrivent
-- encore access_password à chaque enregistrement) ne sont plus utilisées.
-- Après cette étape, un client qui n'a que l'ancien identifiant utilise
-- « Recevoir un nouveau lien » (devis envoyés) ou l'entreprise renvoie le devis.
--
-- UPDATE quotes SET access_password = NULL WHERE access_password IS NOT NULL;
--
-- UPDATE quotes
-- SET web_extras = jsonb_set(web_extras, '{signatureAccessPassword}', '""'::jsonb)
-- WHERE COALESCE(web_extras ->> 'signatureAccessPassword', '') <> '';
--
-- Facultatif, pour les anciennes versions de l'app encore installées : la
-- base refuse de garder un mot de passe en clair, quoi que l'app envoie.
-- (L'ancien parcours « Identifiant chantier » cesse alors de marcher pour
-- les nouveaux devis enregistrés par ces versions.)
--
-- CREATE OR REPLACE FUNCTION quotes_sans_mot_de_passe_clair()
-- RETURNS trigger
-- LANGUAGE plpgsql
-- AS $$
-- BEGIN
--   NEW.access_password := NULL;
--   RETURN NEW;
-- END;
-- $$;
--
-- DROP TRIGGER IF EXISTS quotes_sans_mot_de_passe_clair ON quotes;
-- CREATE TRIGGER quotes_sans_mot_de_passe_clair
--   BEFORE INSERT OR UPDATE OF access_password ON quotes
--   FOR EACH ROW EXECUTE FUNCTION quotes_sans_mot_de_passe_clair();
