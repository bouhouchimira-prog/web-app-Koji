-- 0021 — Un devis signé ne se modifie plus, même hors de l'API (2 déc. 2026, lot B)
--
-- Contexte (audit du 1er déc., 5-signature n° 53) : le site refuse désormais
-- toute modification d'un devis signé (PATCH /api/quotes « update » et
-- « send » → 409, l'avenant prend le relais) et l'app Koji Pro n'ouvre plus
-- un devis signé qu'en lecture seule. Mais l'app (et toute ancienne version
-- encore installée) écrit directement dans Supabase : seule la base peut
-- garantir que le contenu signé ne bouge plus.
--
-- L'exemplaire signé (PDF + empreinte SHA-256, web_extras.exemplaireSigne)
-- reste de toute façon la référence ; ce verrou évite que les écrans, les
-- factures et les situations partent d'un contenu modifié après signature.
--
-- Ce qui reste permis sur un devis signé : statut (rétractation, archivage),
-- chantier, coordonnées du client (metadata), tout web_extras SAUF la version
-- signée (versionSignee), l'instantané envoyé (versionEnvoyee) et l'exemplaire
-- une fois enregistré.
--
-- À exécuter dans Supabase → SQL Editor, PAR UNE PERSONNE, après la mise en
-- ligne du lot B (les versions de l'app sans lecture seule recevront une
-- erreur en enregistrant un devis signé : c'est voulu).
-- Retour arrière : voir tout en bas.

CREATE OR REPLACE FUNCTION koji_devis_signe(q quotes)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(q.web_extras ->> 'signatureStatus', '') IN ('Signe', 'Retracte')
      OR COALESCE(q.status, '') IN ('Signe', 'accepte')
      OR q.signed_at IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION koji_devis_signe_fige()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF koji_devis_signe(OLD) AND (
       NEW.items IS DISTINCT FROM OLD.items
    OR NEW.rooms IS DISTINCT FROM OLD.rooms
    OR NEW.total_ht IS DISTINCT FROM OLD.total_ht
    OR NEW.total_ttc IS DISTINCT FROM OLD.total_ttc
    OR NEW.tva_rate IS DISTINCT FROM OLD.tva_rate
    OR (NEW.web_extras -> 'versionSignee') IS DISTINCT FROM (OLD.web_extras -> 'versionSignee')
    OR (NEW.web_extras -> 'versionEnvoyee') IS DISTINCT FROM (OLD.web_extras -> 'versionEnvoyee')
    OR ((OLD.web_extras -> 'exemplaireSigne') IS NOT NULL
        AND jsonb_typeof(OLD.web_extras -> 'exemplaireSigne') = 'object'
        AND (NEW.web_extras -> 'exemplaireSigne') IS DISTINCT FROM (OLD.web_extras -> 'exemplaireSigne'))
  ) THEN
    RAISE EXCEPTION 'Ce devis est signé : il ne se modifie plus. Toute modification passe par un avenant.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS quotes_devis_signe_fige ON quotes;
CREATE TRIGGER quotes_devis_signe_fige
  BEFORE UPDATE ON quotes
  FOR EACH ROW EXECUTE FUNCTION koji_devis_signe_fige();

-- Lignes des devis faits dans l'app (quote_rooms / quote_tasks) : figées
-- aussi une fois le devis signé.
CREATE OR REPLACE FUNCTION koji_lignes_devis_signe_figees()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  devis quotes;
  devis_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'quote_rooms' THEN
    devis_id := COALESCE(NEW.quote_id, OLD.quote_id);
  ELSE
    SELECT r.quote_id INTO devis_id FROM quote_rooms r WHERE r.id = COALESCE(NEW.room_id, OLD.room_id);
  END IF;
  IF devis_id IS NOT NULL THEN
    SELECT * INTO devis FROM quotes WHERE id = devis_id;
    IF FOUND AND koji_devis_signe(devis) THEN
      RAISE EXCEPTION 'Ce devis est signé : il ne se modifie plus. Toute modification passe par un avenant.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS quote_rooms_devis_signe_fige ON quote_rooms;
CREATE TRIGGER quote_rooms_devis_signe_fige
  BEFORE INSERT OR UPDATE OR DELETE ON quote_rooms
  FOR EACH ROW EXECUTE FUNCTION koji_lignes_devis_signe_figees();

-- À VÉRIFIER avant d'exécuter : le nom de la colonne qui relie une tâche à
-- sa pièce (room_id ci-dessus). Requête de contrôle :
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'quote_tasks';
DROP TRIGGER IF EXISTS quote_tasks_devis_signe_fige ON quote_tasks;
CREATE TRIGGER quote_tasks_devis_signe_fige
  BEFORE INSERT OR UPDATE OR DELETE ON quote_tasks
  FOR EACH ROW EXECUTE FUNCTION koji_lignes_devis_signe_figees();

-- Contrôle : un devis signé, essai de modification (doit échouer) :
--   UPDATE quotes SET total_ht = total_ht + 1 WHERE id = '<id d''un devis signé>';

-- Retour arrière :
--   DROP TRIGGER IF EXISTS quotes_devis_signe_fige ON quotes;
--   DROP TRIGGER IF EXISTS quote_rooms_devis_signe_fige ON quote_rooms;
--   DROP TRIGGER IF EXISTS quote_tasks_devis_signe_fige ON quote_tasks;
--   DROP FUNCTION IF EXISTS koji_lignes_devis_signe_figees();
--   DROP FUNCTION IF EXISTS koji_devis_signe_fige();
--   DROP FUNCTION IF EXISTS koji_devis_signe(quotes);
