-- ============================================================================
-- 003_logistics.sql — Module logistique (entrepôts, livreurs, véhicules,
-- itinéraires, livraisons et leur suivi)
--
-- RÈGLES DE DESIGN
--  * IDs AUTO_INCREMENT : les seeds fournissent des IDs explicites, MySQL les
--    accepte et met le compteur à jour.
--  * Alias non stockés (générés par le sérialiseur, cf. docs/ARCHITECTURE.md) :
--      vehicules.plaque_immatriculation = immatriculation
--      vehicules.capacite_charge        = capacite_kg
--      livraisons.adresse_livraison     = adresse
--      livraisons.date_livraison_prevue = date_prevue
--  * `livraisons.suivis[]` est une vraie table (livraison_suivis), pas du JSON :
--    c'est l'historique de traçabilité d'une livraison.
--  * `itineraires.points_intermediaires` reste en TEXT : l'application stocke
--    une chaîne JSON (JSON.stringify), on conserve exactement ce format pour
--    ne pas casser le frontend pendant la transition.
--  * Les références inter-modules (`vente_id`, `commande_client_id`) restent en
--    BIGINT simple indexé, SANS clé étrangère : pendant la Phase 2 la vente ou
--    la commande correspondante peut encore n'exister qu'en mémoire, une FK
--    ferait échouer l'insertion.
-- ============================================================================

CREATE TABLE IF NOT EXISTS entrepots (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  nom VARCHAR(190) NOT NULL,
  code VARCHAR(50) NOT NULL,
  ville VARCHAR(120),
  adresse VARCHAR(255),
  capacite DECIMAL(15,3) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_entrepots_code (tenant_id, code),
  INDEX idx_entrepots_tenant (tenant_id),
  CONSTRAINT fk_entrepots_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS livreurs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  nom VARCHAR(120) NOT NULL,
  prenom VARCHAR(120),
  nom_complet VARCHAR(190),
  telephone VARCHAR(50),
  email VARCHAR(190),
  numero_permis VARCHAR(60),
  statut VARCHAR(30) NOT NULL DEFAULT 'actif',
  zone VARCHAR(190),
  utilisateur_id BIGINT UNSIGNED NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_livreurs_tenant (tenant_id),
  INDEX idx_livreurs_statut (statut),
  CONSTRAINT fk_livreurs_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT fk_livreurs_utilisateur FOREIGN KEY (utilisateur_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vehicules (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  immatriculation VARCHAR(50) NOT NULL,
  marque VARCHAR(80),
  modele VARCHAR(80),
  type VARCHAR(50),
  capacite_kg DECIMAL(15,3) NOT NULL DEFAULT 0,
  capacite_volume DECIMAL(15,3) NOT NULL DEFAULT 0,
  statut VARCHAR(30) NOT NULL DEFAULT 'disponible',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_vehicules_immat (tenant_id, immatriculation),
  INDEX idx_vehicules_tenant (tenant_id),
  CONSTRAINT fk_vehicules_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS itineraires (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  nom VARCHAR(190) NOT NULL,
  description TEXT,
  date_depart DATE NULL,
  date_retour DATE NULL,
  points_intermediaires TEXT,
  livreur_id BIGINT UNSIGNED NULL,
  vehicule_id BIGINT UNSIGNED NULL,
  statut VARCHAR(30) NOT NULL DEFAULT 'planifie',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_itineraires_tenant (tenant_id),
  INDEX idx_itineraires_livreur (livreur_id),
  CONSTRAINT fk_itineraires_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT fk_itineraires_livreur FOREIGN KEY (livreur_id) REFERENCES livreurs(id) ON DELETE SET NULL,
  CONSTRAINT fk_itineraires_vehicule FOREIGN KEY (vehicule_id) REFERENCES vehicules(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS livraisons (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  reference VARCHAR(50) NOT NULL,
  -- Références inter-modules : volontairement sans FK (voir en-tête).
  vente_id BIGINT UNSIGNED NULL,
  commande_client_id BIGINT UNSIGNED NULL,
  commande_ref VARCHAR(50),
  itineraire_id BIGINT UNSIGNED NULL,
  client_nom VARCHAR(190),
  nom_destinataire VARCHAR(190),
  adresse TEXT,
  ville_livraison VARCHAR(120),
  telephone_livraison VARCHAR(50),
  livreur_id BIGINT UNSIGNED NULL,
  livreur_nom VARCHAR(190),
  vehicule_id BIGINT UNSIGNED NULL,
  statut VARCHAR(30) NOT NULL DEFAULT 'en_attente',
  date_prevue DATETIME NULL,
  notes TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_livraisons_reference (reference),
  INDEX idx_livraisons_tenant (tenant_id),
  INDEX idx_livraisons_statut (statut),
  INDEX idx_livraisons_livreur (livreur_id),
  INDEX idx_livraisons_itineraire (itineraire_id),
  CONSTRAINT fk_livraisons_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT fk_livraisons_livreur FOREIGN KEY (livreur_id) REFERENCES livreurs(id) ON DELETE SET NULL,
  CONSTRAINT fk_livraisons_vehicule FOREIGN KEY (vehicule_id) REFERENCES vehicules(id) ON DELETE SET NULL,
  CONSTRAINT fk_livraisons_itineraire FOREIGN KEY (itineraire_id) REFERENCES itineraires(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Historique de traçabilité (remplace le tableau `suivis[]` imbriqué).
CREATE TABLE IF NOT EXISTS livraison_suivis (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  livraison_id BIGINT UNSIGNED NOT NULL,
  statut VARCHAR(30) NOT NULL,
  commentaire TEXT,
  localisation_lat DECIMAL(10,7) NULL,
  localisation_lng DECIMAL(10,7) NULL,
  date_mise_a_jour DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_livraison_suivis_livraison (livraison_id),
  CONSTRAINT fk_livraison_suivis_livraison
    FOREIGN KEY (livraison_id) REFERENCES livraisons(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
