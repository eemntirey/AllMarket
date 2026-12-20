-- ============================================================================
-- 002_commerce.sql — Module commerce / facturation (Phase 2 : persistance)
--
-- Couvre les collections qui vivent encore en mémoire dans `state` :
--   clients, fournisseurs, sales, invoices, payments
--
-- RÈGLES DE DESIGN
--  * IDs en AUTO_INCREMENT : les seeds fournissent des IDs explicites, MySQL
--    accepte ces inserts et met le compteur à jour (cf. `orders` en 001).
--  * Seules les colonnes canoniques sont stockées. Les alias historiques
--    renvoyés par l'API (`total`, `total_ttc`, `facture_numero`, `paiements[]`)
--    sont générés par le sérialiseur de repository, jamais stockés, pour
--    éviter toute divergence de valeurs.
--  * Tout est indexé par `tenant_id` : c'est la clé du filtrage multi-tenant
--    (`filterByTenant`).
-- ============================================================================

CREATE TABLE IF NOT EXISTS clients (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  nom VARCHAR(190) NOT NULL,
  email VARCHAR(190),
  telephone VARCHAR(50),
  adresse VARCHAR(255),
  type VARCHAR(50) NOT NULL DEFAULT 'particulier',
  nif VARCHAR(50),
  stat VARCHAR(50),
  total_achats DECIMAL(15,2) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_clients_tenant (tenant_id),
  INDEX idx_clients_nom (nom),
  CONSTRAINT fk_clients_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fournisseurs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  nom VARCHAR(190) NOT NULL,
  contact VARCHAR(190),
  email VARCHAR(190),
  telephone VARCHAR(50),
  ville VARCHAR(120),
  adresse VARCHAR(255),
  categorie VARCHAR(120),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_fournisseurs_tenant (tenant_id),
  CONSTRAINT fk_fournisseurs_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sales (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  numero VARCHAR(50) NOT NULL,
  reference VARCHAR(50) NOT NULL,
  client_id BIGINT UNSIGNED NULL,
  client_nom VARCHAR(190) NOT NULL,
  date_sale DATE NOT NULL,
  montant_ht DECIMAL(15,2) NOT NULL DEFAULT 0,
  tva DECIMAL(15,2) NOT NULL DEFAULT 0,
  montant_ttc DECIMAL(15,2) NOT NULL DEFAULT 0,
  statut VARCHAR(30) NOT NULL DEFAULT 'en_attente',
  mode_paiement VARCHAR(30),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_sales_numero (numero),
  INDEX idx_sales_tenant (tenant_id),
  INDEX idx_sales_date (date_sale),
  INDEX idx_sales_statut (statut),
  INDEX idx_sales_client (client_id),
  CONSTRAINT fk_sales_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT fk_sales_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Lignes de vente : table réelle (pas de JSON) pour permettre la
-- réconciliation stock <-> ventes et les rappels de commande.
CREATE TABLE IF NOT EXISTS sale_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  sale_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NULL,
  produit_nom VARCHAR(190) NOT NULL,
  quantite DECIMAL(15,3) NOT NULL,
  prix_unitaire DECIMAL(15,2) NOT NULL,
  montant_total DECIMAL(15,2) NOT NULL,
  PRIMARY KEY (id),
  INDEX idx_sale_items_sale (sale_id),
  CONSTRAINT fk_sale_items_sale FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
  CONSTRAINT fk_sale_items_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS invoices (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  numero VARCHAR(50) NOT NULL,
  client_id BIGINT UNSIGNED NULL,
  client_nom VARCHAR(190) NOT NULL,
  date_emission DATE NOT NULL,
  date_echeance DATE NULL,
  montant_ht DECIMAL(15,2) NOT NULL DEFAULT 0,
  tva DECIMAL(15,2) NOT NULL DEFAULT 0,
  montant_ttc DECIMAL(15,2) NOT NULL DEFAULT 0,
  montant_paye DECIMAL(15,2) NOT NULL DEFAULT 0,
  statut VARCHAR(30) NOT NULL DEFAULT 'en_attente',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_invoices_numero (numero),
  INDEX idx_invoices_tenant (tenant_id),
  INDEX idx_invoices_statut (statut),
  INDEX idx_invoices_echeance (date_echeance),
  CONSTRAINT fk_invoices_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT fk_invoices_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Encaissements rattachés à une facture (remplace le tableau `paiements[]`
-- imbriqué dans l'objet facture).
CREATE TABLE IF NOT EXISTS invoice_payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  invoice_id BIGINT UNSIGNED NOT NULL,
  montant DECIMAL(15,2) NOT NULL,
  mode_paiement VARCHAR(30) NOT NULL,
  date_paiement DATE NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_invoice_payments_invoice (invoice_id),
  CONSTRAINT fk_invoice_payments_invoice FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  reference VARCHAR(50) NOT NULL,
  invoice_id BIGINT UNSIGNED NULL,
  facture_numero VARCHAR(50),
  client_nom VARCHAR(190),
  montant DECIMAL(15,2) NOT NULL,
  mode_paiement VARCHAR(30) NOT NULL,
  date_paiement DATE NOT NULL,
  statut VARCHAR(30) NOT NULL DEFAULT 'en_attente',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_payments_reference (reference),
  INDEX idx_payments_tenant (tenant_id),
  INDEX idx_payments_statut (statut),
  INDEX idx_payments_invoice (invoice_id),
  CONSTRAINT fk_payments_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT fk_payments_invoice FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
