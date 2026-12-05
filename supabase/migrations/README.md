# Migrations Supabase — Kôji

Chaque fichier ici est une migration numérotée à exécuter dans l'ordre dans
le SQL Editor Supabase. Règle : ne jamais modifier une migration déjà
appliquée en prod ; créer une nouvelle avec le prochain numéro.

| Fichier | Contenu |
|---|---|
| 0001_web_state.sql | Tables web_state (koji_web_state, particulier_users_state, radar_offer_drafts) + RLS deny-all (copie de ../supabase_web_setup.sql) |
| (à venir) 0002_rls_users_quotes.sql | Correctif RLS users/quotes (voir ../admin/RLS_FIX_USERS_QUOTES.sql) |
| 0002_koji_ouvrages.sql | Table koji_ouvrages (catalogue partage web <-> mobile) |
| 0003_device_tokens.sql | Table device_tokens (push notifications FCM/APNs) |
| 0004_is_admin.sql | Colonne is_admin sur users (remplace la liste d'emails) |
| 0005_storage_rls.sql | RLS Storage (buckets logos, photos, documents) |
| 0006_users_typed_columns.sql | Colonnes typees sur users (unification source de verite) |
| 0008_subscriptions.sql | Table subscriptions unifiee (billing) |
| 0007_koji_ouvrages_columns.sql | Colonnes code/original_id/hourly_rate/coefficient sur koji_ouvrages |
| 0009_protect_billing_fields.sql | Protection des champs de facturation contre les écritures utilisateur |
| 0010_profil_a_l_inscription.sql | Création/réparation des profils utilisateur à l'inscription |
| 0011_mention_tva_signature.sql | Mention TVA certifiée à la signature |
| 0012_securiser_signature_rpc.sql | Interdiction d'écraser une signature existante via RPC (e-mail non exigé, voir l'en-tête) |
| (à venir) 0013 | Numéro réservé au contrôle renforcé de la signature annoncé dans l'en-tête de 0012 |
| 0014_urgences.sql | Table urgences, une ligne par urgence avec numéro de version (« le premier qui accepte l'obtient ») + reprise des urgences du bloc |
| 0019_limites_devis_app.sql | Fonctions check_quote_creation_limit et check_and_record_trial_edit appelées par l'app Koji Pro avant d'enregistrer un devis (absentes de la base : aucun devis ne s'enregistrait depuis l'app) |
| 0020_mots_de_passe_devis_en_clair.sql | Lot A1 : efface les mots de passe de devis gardés en clair (quotes.access_password de l'app Koji Pro, web_extras.clientPortalAccess.password) ; étape 1 sans risque, étape 2 après la transition (voir l'en-tête) |
| (à venir) 0003_subscriptions.sql | Table subscriptions unifiée (billing) |

Les fichiers SQL historiques restent dans `../admin/` et `../signature/` pour
référence ; les nouvelles migrations doivent être créées ici.
