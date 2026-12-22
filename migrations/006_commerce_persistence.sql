-- ============================================================================
-- 006_commerce_persistence.sql - Phase 2b-3 : ventes, factures, paiements
--
-- `extra` conserve les champs arbitraires acceptés par le CRUD générique
-- (nom, libelle, commentaire…) qui n'ont pas de colonne dédiée : sans eux,
-- un PATCH { commentaire: … } serait silencieusement perdu en MySQL alors
-- qu'il est conservé en mémoire.
--
-- Les colonnes telephone / order_reference couvrent les paiements PAPI :
-- un paiement de commande n'est lié à aucune facture (invoice_id NULL) et
-- conserve le numéro de commande ainsi que le mobile money saisi.
-- ============================================================================

ALTER TABLE sales ADD COLUMN extra JSON NULL;
ALTER TABLE invoices ADD COLUMN extra JSON NULL;
ALTER TABLE payments ADD COLUMN extra JSON NULL;
ALTER TABLE payments ADD COLUMN telephone VARCHAR(40) NULL;
ALTER TABLE payments ADD COLUMN order_reference VARCHAR(50) NULL;
