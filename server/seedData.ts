import { hashPassword } from './helpers';
import { ALL_PERMISSIONS as SHARED_PERMISSIONS, PERMISSION_GROUPS } from '../shared/permissions';

// Catalogue unique des permissions attribuables à un rôle, aligné sur le
// vocabulaire canonique de shared/permissions.js (module.verbe au singulier),
// celui qu'utilisent hasPermission et le middleware d'autorisation.
// '*' et 'super_admin.access' sont des gardes techniques, pas des permissions
// à cocher dans la matrice des rôles.
export const ALL_PERMISSIONS: string[] = SHARED_PERMISSIONS.filter(
  (code) => code !== '*' && code !== 'super_admin.access'
);

export interface TenantRecord {
  id: number;
  nom: string;
  slug: string;
  domaine: string;
  ville: string;
  telephone: string;
  email: string;
  adresse: string;
  verifie: boolean;
  papi_enabled: boolean;
  created_at: string;
}

export interface UserRecord {
  id: number;
  email: string;
  username: string;
  password: string;
  nom: string;
  prenom: string;
  telephone: string;
  role: string;
  tenant_id: number | null;
  permissions: string[];
  must_change_password: boolean;
  is_active: boolean;
  created_at: string;
}

export interface ProductTier {
  min: number;
  max: number | null;
  prix: number;
}

export interface ProductRecord {
  id: number;
  reference: string;
  nom: string;
  categorie: string;
  categorie_nom: string;
  description_courte: string;
  description_longue: string;
  prix_vente_ht: number;
  prix_achat_ht: number;
  prix_gros: number;
  tva: number;
  quantite_stock: number;
  seuil_alerte: number;
  moq: number;
  unite: string;
  image_url: string;
  badge: string;
  note: number;
  avis: number;
  tenant_id: number;
  tenant_nom: string;
  fournisseur: { nom: string; verified: boolean; ville: string };
  paliers: ProductTier[];
  visible_catalogue: boolean;
  is_active: boolean;
  created_at: string;
}

const nowIso = new Date().toISOString();
const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString();

export const initialTenants: TenantRecord[] = [
  {
    id: 1,
    nom: 'MIHAJA Distribution SARL',
    slug: 'mihaja-distribution',
    domaine: 'mihaja.mg',
    ville: 'Antananarivo',
    telephone: '+261 34 12 345 67',
    email: 'contact@mihaja.mg',
    adresse: 'Lot II A 42, Analakely, Antananarivo 101',
    verifie: true,
    papi_enabled: true,
    created_at: daysAgo(420),
  },
  {
    id: 2,
    nom: 'SunElec Madagascar',
    slug: 'sunelec-mada',
    domaine: 'sunelec.mg',
    ville: 'Antananarivo',
    telephone: '+261 34 45 678 90',
    email: 'ventes@sunelec.mg',
    adresse: 'Zone Industrielle Forello, Tanjombato',
    verifie: true,
    papi_enabled: true,
    created_at: daysAgo(310),
  },
  {
    id: 3,
    nom: 'Cimenterie Itosy',
    slug: 'cimenterie-itosy',
    domaine: 'itosy-btp.mg',
    ville: 'Toamasina',
    telephone: '+261 32 88 210 44',
    email: 'commandes@itosy-btp.mg',
    adresse: 'Boulevard de l’OUA, Toamasina 501',
    verifie: true,
    papi_enabled: false,
    created_at: daysAgo(500),
  },
  {
    id: 4,
    nom: 'Coopérative Befotaka',
    slug: 'coop-befotaka',
    domaine: 'befotaka-agro.mg',
    ville: 'Fianarantsoa',
    telephone: '+261 33 11 402 98',
    email: 'agro@befotaka.mg',
    adresse: 'Route Nationale 7, Fianarantsoa 301',
    verifie: true,
    papi_enabled: true,
    created_at: daysAgo(290),
  },
];

const DEMO_SEED_PASSWORD_HASH = () => hashPassword(process.env.DEMO_USER_PASSWORD || 'password123');

export const initialUsers: UserRecord[] = [
  {
    id: 1,
    email: 'admin@mihaja.mg',
    username: 'admin@mihaja.mg',
    password: DEMO_SEED_PASSWORD_HASH(),
    nom: 'Rakoto',
    prenom: 'Mihaja',
    telephone: '+261 34 12 345 67',
    role: 'admin',
    tenant_id: 1,
    permissions: ['*'],
    must_change_password: false,
    is_active: true,
    created_at: daysAgo(300),
  },
  {
    id: 2,
    email: 'client@mihaja.mg',
    username: 'client@mihaja.mg',
    password: DEMO_SEED_PASSWORD_HASH(),
    nom: 'Rasoa',
    prenom: 'Hélène',
    telephone: '+261 33 55 123 45',
    role: 'user',
    tenant_id: null,
    permissions: [],
    must_change_password: false,
    is_active: true,
    created_at: daysAgo(120),
  },
  {
    id: 3,
    email: 'superadmin@mihaja.mg',
    username: 'superadmin@mihaja.mg',
    password: DEMO_SEED_PASSWORD_HASH(),
    nom: 'Andria',
    prenom: 'Faly',
    telephone: '+261 34 00 999 00',
    role: 'super_admin',
    tenant_id: null,
    permissions: ['*', 'super_admin.access'],
    must_change_password: false,
    is_active: true,
    created_at: daysAgo(450),
  },
  {
    id: 4,
    email: 'manager@mihaja.mg',
    username: 'manager@mihaja.mg',
    password: DEMO_SEED_PASSWORD_HASH(),
    nom: 'Rasoanirina',
    prenom: 'Miora',
    telephone: '+261 34 31 200 11',
    role: 'manager',
    tenant_id: 1,
    permissions: [
      'dashboard.view',
      'product.view', 'product.create', 'product.update',
      'client.view', 'client.create', 'client.update',
      'sale.view', 'sale.create', 'sale.update',
      'invoice.view', 'invoice.create', 'invoice.update',
      'payment.view', 'payment.create',
      'stock.view', 'stock.update',
      'supplier.view', 'supplier.create',
      'purchase_order.view', 'purchase_order.create',
      'delivery.view', 'delivery.update',
      'quote.view', 'quote.create',
    ],
    must_change_password: false,
    is_active: true,
    created_at: daysAgo(210),
  },
  {
    id: 5,
    email: 'commercial@mihaja.mg',
    username: 'commercial@mihaja.mg',
    password: DEMO_SEED_PASSWORD_HASH(),
    nom: 'Randria',
    prenom: 'Sébastien',
    telephone: '+261 32 45 810 22',
    role: 'sales',
    tenant_id: 1,
    permissions: [
      'dashboard.view',
      'product.view',
      'client.view', 'client.create', 'client.update',
      'sale.view', 'sale.create', 'sale.update',
      'quote.view', 'quote.create',
      'invoice.view',
    ],
    must_change_password: false,
    is_active: true,
    created_at: daysAgo(165),
  },
  {
    id: 6,
    email: 'comptable@mihaja.mg',
    username: 'comptable@mihaja.mg',
    password: DEMO_SEED_PASSWORD_HASH(),
    nom: 'Rabe',
    prenom: 'Lova',
    telephone: '+261 33 78 440 19',
    role: 'accountant',
    tenant_id: 1,
    permissions: [
      'dashboard.view',
      'invoice.view', 'invoice.create', 'invoice.update',
      'payment.view', 'payment.create',
      'compte.view', 'compte.create', 'compte.update',
      'ecriture.view', 'ecriture.create', 'ecriture.update',
      'tresorerie.view', 'tresorerie.create', 'tresorerie.update',
      'quote.view',
    ],
    must_change_password: false,
    is_active: true,
    created_at: daysAgo(140),
  },
];

export const initialProducts: ProductRecord[] = [
  {
    id: 1,
    reference: 'SOL-550',
    nom: 'Panneau solaire monocristallin 550 W',
    categorie: 'solaire',
    categorie_nom: 'Énergie solaire',
    description_courte: 'Module 550 Wc haute efficacité, garantie 25 ans, certifié IEC. Stock à Antananarivo.',
    description_longue: 'Panneau photovoltaïque monocristallin PERC demi-cellules 550 Wc idéal pour installations industrielles, hôtels et fermes agricoles. Cadre aluminium anodisé résistant aux cyclones.',
    prix_vente_ht: 320000,
    prix_achat_ht: 255000,
    prix_gros: 289000,
    tva: 20,
    quantite_stock: 145,
    seuil_alerte: 25,
    moq: 10,
    unite: 'unités',
    image_url: '/marketplace/panneau-solaire.jpg',
    badge: 'ready',
    note: 4.8,
    avis: 126,
    tenant_id: 2,
    tenant_nom: 'SunElec Madagascar',
    fournisseur: { nom: 'SunElec Madagascar', verified: true, ville: 'Antananarivo' },
    paliers: [
      { min: 10, max: 49, prix: 320000 },
      { min: 50, max: 199, prix: 305000 },
      { min: 200, max: null, prix: 289000 },
    ],
    visible_catalogue: true,
    is_active: true,
    created_at: daysAgo(90),
  },
  {
    id: 2,
    reference: 'CIM-425',
    nom: 'Ciment CPJ 42.5 — sac de 50 kg',
    categorie: 'materiaux',
    categorie_nom: 'Matériaux & BTP',
    description_courte: 'Ciment Portland composé 42.5 pour chantiers professionnels. Palettes de 40 sacs.',
    description_longue: 'Ciment CPJ 42.5 certifié pour béton armé, dallages et maçonnerie lourde. Livraison nationale par camion plateau depuis le port de Toamasina.',
    prix_vente_ht: 52000,
    prix_achat_ht: 43000,
    prix_gros: 47900,
    tva: 20,
    quantite_stock: 1850,
    seuil_alerte: 300,
    moq: 100,
    unite: 'sacs',
    image_url: '/marketplace/ciment.jpg',
    badge: 'ready',
    note: 4.7,
    avis: 312,
    tenant_id: 3,
    tenant_nom: 'Cimenterie Itosy',
    fournisseur: { nom: 'Cimenterie Itosy', verified: true, ville: 'Toamasina' },
    paliers: [
      { min: 100, max: 499, prix: 52000 },
      { min: 500, max: 1999, prix: 49500 },
      { min: 2000, max: null, prix: 47900 },
    ],
    visible_catalogue: true,
    is_active: true,
    created_at: daysAgo(110),
  },
  {
    id: 3,
    reference: 'AGRO-MK25',
    nom: 'Riz Makalioka parfumé — sac de 25 kg',
    categorie: 'agro',
    categorie_nom: 'Agroalimentaire',
    description_courte: 'Riz de qualité supérieure récolté à Madagascar, calibrage régulier et sans brisures.',
    description_longue: 'Riz Makalioka trié et conditionné en sacs de 25 kg étanches. Idéal pour grossistes, hôtels et collectivités avec approvisionnement mensuel garanti.',
    prix_vente_ht: 145000,
    prix_achat_ht: 120000,
    prix_gros: 137000,
    tva: 0,
    quantite_stock: 640,
    seuil_alerte: 100,
    moq: 20,
    unite: 'sacs',
    image_url: '/marketplace/riz-makalioka.jpg',
    badge: 'ready',
    note: 4.9,
    avis: 208,
    tenant_id: 4,
    tenant_nom: 'Coopérative Befotaka',
    fournisseur: { nom: 'Coopérative Befotaka', verified: true, ville: 'Fianarantsoa' },
    paliers: [
      { min: 20, max: 149, prix: 145000 },
      { min: 150, max: null, prix: 137000 },
    ],
    visible_catalogue: true,
    is_active: true,
    created_at: daysAgo(65),
  },
  {
    id: 4,
    reference: 'IT-PRO14',
    nom: 'Ordinateur portable Pro 14" — lot B2B',
    categorie: 'electronique',
    categorie_nom: 'Électronique & Télécom',
    description_courte: 'Core i5, 16 Go RAM, SSD 512 Go, garantie 24 mois sur site à Antananarivo.',
    description_longue: 'Flotte professionnelle adaptée aux bureaux, centres d’appels et écoles. Clavier AZERTY, Windows Pro préinstallé et service après-vente local.',
    prix_vente_ht: 2450000,
    prix_achat_ht: 2050000,
    prix_gros: 2290000,
    tva: 20,
    quantite_stock: 38,
    seuil_alerte: 10,
    moq: 5,
    unite: 'unités',
    image_url: '/marketplace/ordinateur-portable.jpg',
    badge: 'ready',
    note: 4.6,
    avis: 74,
    tenant_id: 1,
    tenant_nom: 'MIHAJA Distribution SARL',
    fournisseur: { nom: 'MIHAJA Distribution SARL', verified: true, ville: 'Antananarivo' },
    paliers: [
      { min: 5, max: 14, prix: 2450000 },
      { min: 15, max: null, prix: 2290000 },
    ],
    visible_catalogue: true,
    is_active: true,
    created_at: daysAgo(50),
  },
  {
    id: 5,
    reference: 'TEX-COT100',
    nom: 'Tissu coton peigné — rouleau 50 m',
    categorie: 'textile',
    categorie_nom: 'Textile & Habillement',
    description_courte: '100 % coton 180 g/m², teinture grand teint pour confection et uniformes.',
    description_longue: 'Rouleaux de 50 mètres en largeur 150 cm disponibles en 14 coloris. Parfait pour ateliers de confection, hôtellerie et tenues de travail.',
    prix_vente_ht: 420000,
    prix_achat_ht: 340000,
    prix_gros: 385000,
    tva: 20,
    quantite_stock: 92,
    seuil_alerte: 20,
    moq: 5,
    unite: 'rouleaux',
    image_url: '/marketplace/tissu-coton.jpg',
    badge: 'ready',
    note: 4.7,
    avis: 91,
    tenant_id: 1,
    tenant_nom: 'MIHAJA Distribution SARL',
    fournisseur: { nom: 'MIHAJA Distribution SARL', verified: true, ville: 'Antananarivo' },
    paliers: [
      { min: 5, max: 19, prix: 420000 },
      { min: 20, max: null, prix: 385000 },
    ],
    visible_catalogue: true,
    is_active: true,
    created_at: daysAgo(75),
  },
  {
    id: 6,
    reference: 'EMP-JUTE50',
    nom: 'Sacs de jute 50 kg — lot de 100',
    categorie: 'emballage',
    categorie_nom: 'Emballages & Imprimerie',
    description_courte: 'Toile naturelle respirante certifiée export pour café, cacao, girofle et riz.',
    description_longue: 'Sacs de jute lourds avec double couture renforcée pour conditionnement agricole et export maritime.',
    prix_vente_ht: 680000,
    prix_achat_ht: 540000,
    prix_gros: 620000,
    tva: 20,
    quantite_stock: 18,
    seuil_alerte: 20,
    moq: 2,
    unite: 'lots',
    image_url: '/marketplace/sacs-jute.jpg',
    badge: 'order',
    note: 4.5,
    avis: 58,
    tenant_id: 4,
    tenant_nom: 'Coopérative Befotaka',
    fournisseur: { nom: 'Coopérative Befotaka', verified: true, ville: 'Fianarantsoa' },
    paliers: [
      { min: 2, max: 9, prix: 680000 },
      { min: 10, max: null, prix: 620000 },
    ],
    visible_catalogue: true,
    is_active: true,
    created_at: daysAgo(45),
  },
  {
    id: 7,
    reference: 'AGRO-CAF10',
    nom: 'Café Arabica lavé — sac de 10 kg',
    categorie: 'agro',
    categorie_nom: 'Agroalimentaire',
    description_courte: 'Grains Arabica des Hauts Plateaux, torréfaction artisanale sur demande.',
    description_longue: 'Sélection Arabica origine Madagascar récoltée à la main, notes chocolatées et florales pour cafés, hôtels et exportateurs.',
    prix_vente_ht: 295000,
    prix_achat_ht: 230000,
    prix_gros: 270000,
    tva: 0,
    quantite_stock: 112,
    seuil_alerte: 20,
    moq: 10,
    unite: 'sacs',
    image_url: '/marketplace/cafe-arabica.jpg',
    badge: 'ready',
    note: 4.9,
    avis: 164,
    tenant_id: 4,
    tenant_nom: 'Coopérative Befotaka',
    fournisseur: { nom: 'Coopérative Befotaka', verified: true, ville: 'Fianarantsoa' },
    paliers: [
      { min: 10, max: 49, prix: 295000 },
      { min: 50, max: null, prix: 270000 },
    ],
    visible_catalogue: true,
    is_active: true,
    created_at: daysAgo(40),
  },
  {
    id: 8,
    reference: 'AGRO-SUC50',
    nom: 'Sucre roux de canne — sac de 50 kg',
    categorie: 'agro',
    categorie_nom: 'Agroalimentaire',
    description_courte: 'Sucre roux naturel non raffiné, idéal agro-industrie et distribution gros.',
    description_longue: 'Production sucrière malgache livrée sur palettes filmées pour boulangeries, limonaderies et grossistes alimentaires.',
    prix_vente_ht: 198000,
    prix_achat_ht: 165000,
    prix_gros: 184000,
    tva: 0,
    quantite_stock: 310,
    seuil_alerte: 50,
    moq: 10,
    unite: 'sacs',
    image_url: '/marketplace/sucre-roux.jpg',
    badge: 'ready',
    note: 4.6,
    avis: 83,
    tenant_id: 4,
    tenant_nom: 'Coopérative Befotaka',
    fournisseur: { nom: 'Coopérative Befotaka', verified: true, ville: 'Fianarantsoa' },
    paliers: [
      { min: 10, max: 49, prix: 198000 },
      { min: 50, max: null, prix: 184000 },
    ],
    visible_catalogue: true,
    is_active: true,
    created_at: daysAgo(35),
  },
  {
    id: 9,
    reference: 'BTP-TOLE30',
    nom: 'Tôle galvanisée ondulée 3 m — 0,40 mm',
    categorie: 'materiaux',
    categorie_nom: 'Matériaux & BTP',
    description_courte: 'Tôle anti-corrosion pour toitures industrielles, hangars et habitations.',
    description_longue: 'Feuilles galvanisées à chaud épaisseur 0,40 mm, longueur 3 mètres, profil résistant aux vents tropicaux.',
    prix_vente_ht: 78000,
    prix_achat_ht: 61000,
    prix_gros: 71500,
    tva: 20,
    quantite_stock: 520,
    seuil_alerte: 80,
    moq: 25,
    unite: 'feuilles',
    image_url: '/marketplace/tole.jpg',
    badge: 'ready',
    note: 4.7,
    avis: 147,
    tenant_id: 3,
    tenant_nom: 'Cimenterie Itosy',
    fournisseur: { nom: 'Cimenterie Itosy', verified: true, ville: 'Toamasina' },
    paliers: [
      { min: 25, max: 99, prix: 78000 },
      { min: 100, max: null, prix: 71500 },
    ],
    visible_catalogue: true,
    is_active: true,
    created_at: daysAgo(28),
  },
  {
    id: 10,
    reference: 'EPI-GANT12',
    nom: 'Gants de manutention renforcés — lot de 12 paires',
    categorie: 'maison',
    categorie_nom: 'Maison & Restauration',
    description_courte: 'Paume enduite nitrile anti-dérapante, norme EN 388 pour chantiers et dépôts.',
    description_longue: 'Protection mécanique durable pour équipes logistiques, ateliers et travaux BTP. Tailles assorties M, L, XL.',
    prix_vente_ht: 84000,
    prix_achat_ht: 62000,
    prix_gros: 75000,
    tva: 20,
    quantite_stock: 9,
    seuil_alerte: 15,
    moq: 5,
    unite: 'lots',
    image_url: '/marketplace/gants-manutention.jpg',
    badge: 'ready',
    note: 4.6,
    avis: 105,
    tenant_id: 1,
    tenant_nom: 'MIHAJA Distribution SARL',
    fournisseur: { nom: 'MIHAJA Distribution SARL', verified: true, ville: 'Antananarivo' },
    paliers: [
      { min: 5, max: 24, prix: 84000 },
      { min: 25, max: null, prix: 75000 },
    ],
    visible_catalogue: true,
    is_active: true,
    created_at: daysAgo(19),
  },
];

export const initialClients = [
  { id: 1, nom: 'Teknisyo SARL', email: 'achat@teknisyo.mg', telephone: '+261 34 21 555 10', adresse: 'Ivandry, Antananarivo', type: 'entreprise', nif: '3000123456', stat: '46101 11 2020 0 10012', total_achats: 14850000, tenant_id: 1, created_at: daysAgo(180) },
  { id: 2, nom: 'Boutique Tolagnaro', email: 'gerante@tolagnaro.mg', telephone: '+261 33 14 222 89', adresse: 'Centre-ville, Tolagnaro', type: 'entreprise', nif: '3000456789', stat: '47111 21 2019 0 00412', total_achats: 8240000, tenant_id: 1, created_at: daysAgo(140) },
  { id: 3, nom: 'MadaImport SA', email: 'finance@madaimport.mg', telephone: '+261 32 77 901 12', adresse: 'Ankorondrano, Antananarivo', type: 'entreprise', nif: '4000998811', stat: '46900 11 2018 0 02344', total_achats: 26300000, tenant_id: 1, created_at: daysAgo(210) },
  { id: 4, nom: 'Hôtel Horizon Nosy Be', email: 'direction@horizon-nosybe.mg', telephone: '+261 34 65 890 01', adresse: 'Ambatoloaka, Nosy Be', type: 'entreprise', nif: '5000334422', stat: '55100 32 2021 0 00817', total_achats: 11200000, tenant_id: 1, created_at: daysAgo(95) },
];

export const initialFournisseurs = [
  { id: 1, nom: 'SunElec Madagascar', contact: 'Rivo Rakoto', email: 'ventes@sunelec.mg', telephone: '+261 34 45 678 90', ville: 'Antananarivo', adresse: 'Zone Forello, Tanjombato', categorie: 'Énergie solaire', tenant_id: 1, created_at: daysAgo(220) },
  { id: 2, nom: 'Cimenterie Itosy', contact: 'Marc Randria', email: 'commandes@itosy-btp.mg', telephone: '+261 32 88 210 44', ville: 'Toamasina', adresse: 'Boulevard de l’OUA', categorie: 'Matériaux & BTP', tenant_id: 1, created_at: daysAgo(200) },
  { id: 3, nom: 'Coopérative Befotaka', contact: 'Lala Rasoa', email: 'agro@befotaka.mg', telephone: '+261 33 11 402 98', ville: 'Fianarantsoa', adresse: 'RN7, Fianarantsoa', categorie: 'Agroalimentaire', tenant_id: 1, created_at: daysAgo(190) },
];

export const initialSales = [
  { id: 1, numero: 'VTE-2026-001', reference: 'VTE-2026-001', client_id: 1, client_nom: 'Teknisyo SARL', date: daysAgo(0), montant_ht: 2450000, tva: 490000, montant_ttc: 2940000, total_ttc: 2940000, total: 2940000, statut: 'payee', mode_paiement: 'virement', lignes: [{ produit_id: 4, produit_nom: 'Ordinateur portable Pro 14" — lot B2B', quantite: 1, prix_unitaire: 2450000 }], tenant_id: 1, created_at: daysAgo(0) },
  { id: 2, numero: 'VTE-2026-002', reference: 'VTE-2026-002', client_id: 2, client_nom: 'Boutique Tolagnaro', date: daysAgo(1), montant_ht: 1680000, tva: 336000, montant_ttc: 2016000, total_ttc: 2016000, total: 2016000, statut: 'payee', mode_paiement: 'mvola', lignes: [{ produit_id: 5, produit_nom: 'Tissu coton peigné — rouleau 50 m', quantite: 4, prix_unitaire: 420000 }], tenant_id: 1, created_at: daysAgo(1) },
  { id: 3, numero: 'VTE-2026-003', reference: 'VTE-2026-003', client_id: 3, client_nom: 'MadaImport SA', date: daysAgo(2), montant_ht: 3200000, tva: 640000, montant_ttc: 3840000, total_ttc: 3840000, total: 3840000, statut: 'en_attente', mode_paiement: 'cheque', lignes: [{ produit_id: 1, produit_nom: 'Panneau solaire monocristallin 550 W', quantite: 10, prix_unitaire: 320000 }], tenant_id: 1, created_at: daysAgo(2) },
  { id: 4, numero: 'VTE-2026-004', reference: 'VTE-2026-004', client_id: 4, client_nom: 'Hôtel Horizon Nosy Be', date: daysAgo(4), montant_ht: 2900000, tva: 0, montant_ttc: 2900000, total_ttc: 2900000, total: 2900000, statut: 'payee', mode_paiement: 'papi', lignes: [{ produit_id: 3, produit_nom: 'Riz Makalioka parfumé — sac de 25 kg', quantite: 20, prix_unitaire: 145000 }], tenant_id: 1, created_at: daysAgo(4) },
  { id: 5, numero: 'VTE-2026-005', reference: 'VTE-2026-005', client_id: 1, client_nom: 'Teknisyo SARL', date: daysAgo(5), montant_ht: 1950000, tva: 390000, montant_ttc: 2340000, total_ttc: 2340000, total: 2340000, statut: 'payee', mode_paiement: 'orange_money', lignes: [{ produit_id: 9, produit_nom: 'Tôle galvanisée ondulée 3 m — 0,40 mm', quantite: 25, prix_unitaire: 78000 }], tenant_id: 1, created_at: daysAgo(5) },
];

export const initialInvoices = [
  { id: 1, numero: 'FAC-2026-001', client_id: 1, client_nom: 'Teknisyo SARL', date_emission: daysAgo(0), date_echeance: daysAgo(-30), montant_ht: 2450000, tva: 490000, montant_ttc: 2940000, total_ttc: 2940000, montant_paye: 2940000, paiements: [{ id: 101, montant: 2940000, mode_paiement: 'virement', date: daysAgo(0) }], statut: 'payee', tenant_id: 1, created_at: daysAgo(0) },
  { id: 2, numero: 'FAC-2026-002', client_id: 2, client_nom: 'Boutique Tolagnaro', date_emission: daysAgo(1), date_echeance: daysAgo(-14), montant_ht: 1680000, tva: 336000, montant_ttc: 2016000, total_ttc: 2016000, montant_paye: 2016000, paiements: [{ id: 102, montant: 2016000, mode_paiement: 'mvola', date: daysAgo(1) }], statut: 'payee', tenant_id: 1, created_at: daysAgo(1) },
  { id: 3, numero: 'FAC-2026-003', client_id: 3, client_nom: 'MadaImport SA', date_emission: daysAgo(2), date_echeance: daysAgo(-28), montant_ht: 3200000, tva: 640000, montant_ttc: 3840000, total_ttc: 3840000, montant_paye: 1200000, paiements: [{ id: 103, montant: 1200000, mode_paiement: 'cheque', date: daysAgo(1) }], statut: 'partielle', tenant_id: 1, created_at: daysAgo(2) },
  { id: 4, numero: 'FAC-2026-004', client_id: 4, client_nom: 'Hôtel Horizon Nosy Be', date_emission: daysAgo(4), date_echeance: daysAgo(-10), montant_ht: 2900000, tva: 0, montant_ttc: 2900000, total_ttc: 2900000, montant_paye: 0, paiements: [], statut: 'en_attente', tenant_id: 1, created_at: daysAgo(4) },
];

export const initialPayments = [
  { id: 1, reference: 'PAY-2026-001', facture_id: 1, facture_numero: 'FAC-2026-001', client_nom: 'Teknisyo SARL', montant: 2940000, mode_paiement: 'virement', date: daysAgo(0), statut: 'confirme', tenant_id: 1 },
  { id: 2, reference: 'PAY-2026-002', facture_id: 2, facture_numero: 'FAC-2026-002', client_nom: 'Boutique Tolagnaro', montant: 2016000, mode_paiement: 'mvola', date: daysAgo(1), statut: 'confirme', tenant_id: 1 },
  { id: 3, reference: 'PAY-2026-003', facture_id: 3, facture_numero: 'FAC-2026-003', client_nom: 'MadaImport SA', montant: 1200000, mode_paiement: 'papi', date: daysAgo(2), statut: 'confirme', tenant_id: 1 },
];

export const initialOrders = [
  {
    id: 1,
    reference: 'CMD-2026-1001',
    client_nom: 'Rasoa Hélène',
    client_email: 'client@mihaja.mg',
    client_telephone: '+261 33 55 123 45',
    adresse_livraison: 'Analakely, Antananarivo',
    ville: 'Antananarivo',
    mode_paiement: 'mvola',
    statut: 'en_livraison',
    montant_total: 2900000,
    user_id: 2,
    tenant_id: 4,
    tenant_nom: 'Coopérative Befotaka',
    lignes: [{ produit_id: 3, nom: 'Riz Makalioka parfumé — sac de 25 kg', quantite: 20, prix_unitaire: 145000, total: 2900000 }],
    historique: [
      { statut: 'en_attente', date: daysAgo(3), commentaire: 'Commande enregistrée sur la marketplace.' },
      { statut: 'confirmee', date: daysAgo(2), commentaire: 'Validée par Coopérative Befotaka.' },
      { statut: 'en_livraison', date: daysAgo(1), commentaire: 'Expédiée vers Antananarivo.' },
    ],
    created_at: daysAgo(3),
  },
];

export const initialEntrepots = [
  { id: 1, nom: 'Entrepôt Central Tanjombato', code: 'ENT-TANA', ville: 'Antananarivo', adresse: 'Zone Forello, Tanjombato', capacite: 5000, tenant_id: 1 },
  { id: 2, nom: 'Dépôt Portuaire Toamasina', code: 'ENT-TMM', ville: 'Toamasina', adresse: 'Boulevard de l’OUA', capacite: 3200, tenant_id: 1 },
];

export const initialLivreurs = [
  {
    id: 1,
    nom: 'Rabe',
    prenom: 'Tojo',
    nom_complet: 'Tojo Rabe',
    telephone: '+261 34 50 111 22',
    email: 'tojo@mihaja.mg',
    numero_permis: 'MG-TANA-45821',
    statut: 'actif',
    zone: 'Antananarivo',
    utilisateur_id: null,
    tenant_id: 1,
  },
  {
    id: 2,
    nom: 'Hery',
    prenom: 'Naina',
    nom_complet: 'Naina Hery',
    telephone: '+261 33 44 888 77',
    email: 'naina@mihaja.mg',
    numero_permis: 'MG-TMM-78214',
    statut: 'en_mission',
    zone: 'RN2 / Toamasina',
    utilisateur_id: null,
    tenant_id: 1,
  },
];

export const initialVehicules = [
  {
    id: 1,
    immatriculation: '1234 TAB',
    plaque_immatriculation: '1234 TAB',
    marque: 'Toyota',
    modele: 'Hilux Cargo',
    type: 'voiture',
    capacite_kg: 1200,
    capacite_charge: 1200,
    capacite_volume: 3500,
    statut: 'disponible',
    tenant_id: 1,
  },
  {
    id: 2,
    immatriculation: '5678 TBA',
    plaque_immatriculation: '5678 TBA',
    marque: 'Isuzu',
    modele: 'NPR 4T',
    type: 'camion',
    capacite_kg: 4000,
    capacite_charge: 4000,
    capacite_volume: 14000,
    statut: 'en_mission',
    tenant_id: 1,
  },
];

export const initialItineraires = [
  {
    id: 1,
    nom: 'Tournée Centre-Ville Tana',
    description: 'Livraisons matinales Analakely, Ivandry et Ankorondrano.',
    date_depart: daysAgo(1),
    date_retour: nowIso,
    points_intermediaires: JSON.stringify(['Analakely', 'Ankorondrano', 'Ivandry']),
    livreur_id: 2,
    vehicule_id: 2,
    statut: 'en_cours',
    tenant_id: 1,
    created_at: daysAgo(1),
  },
];

export const initialLivraisons = [
  {
    id: 1,
    reference: 'LIV-2026-001',
    vente_id: null,
    commande_client_id: 1,
    itineraire_id: 1,
    commande_ref: 'CMD-2026-1001',
    client_nom: 'Rasoa Hélène',
    nom_destinataire: 'Rasoa Hélène',
    adresse: 'Lot II A 18, Analakely',
    adresse_livraison: 'Lot II A 18, Analakely',
    ville_livraison: 'Antananarivo',
    telephone_livraison: '+261 33 55 123 45',
    livreur_id: 2,
    livreur_nom: 'Naina Hery',
    vehicule_id: 2,
    statut: 'en_route',
    date_prevue: nowIso,
    date_livraison_prevue: nowIso,
    notes: 'Appeler 15 min avant arrivée.',
    suivis: [
      {
        id: 1,
        livraison_id: 1,
        statut: 'en_attente',
        commentaire: 'Commande validée, en attente de chargement.',
        localisation_lat: -18.9137,
        localisation_lng: 47.5236,
        date_mise_a_jour: daysAgo(1),
      },
      {
        id: 2,
        livraison_id: 1,
        statut: 'en_route',
        commentaire: 'Départ de l’entrepôt Tanjombato vers Analakely.',
        localisation_lat: -18.9522,
        localisation_lng: 47.5256,
        date_mise_a_jour: nowIso,
      },
    ],
    tenant_id: 1,
    created_at: daysAgo(1),
  },
  {
    id: 2,
    reference: 'LIV-2026-002',
    vente_id: 1,
    commande_client_id: null,
    itineraire_id: 1,
    commande_ref: 'VTE-2026-001',
    client_nom: 'Teknisyo SARL',
    nom_destinataire: 'Teknisyo SARL',
    adresse: 'Immeuble Tana Water Front, Ivandry',
    adresse_livraison: 'Immeuble Tana Water Front, Ivandry',
    ville_livraison: 'Antananarivo',
    telephone_livraison: '+261 34 20 888 11',
    livreur_id: 1,
    livreur_nom: 'Tojo Rabe',
    vehicule_id: 1,
    statut: 'livree',
    date_prevue: daysAgo(0),
    date_livraison_prevue: daysAgo(0),
    notes: 'Bon de livraison signé à la réception.',
    suivis: [
      {
        id: 1,
        livraison_id: 2,
        statut: 'chargee',
        commentaire: 'Chargée dans Toyota Hilux Cargo.',
        localisation_lat: -18.9522,
        localisation_lng: 47.5256,
        date_mise_a_jour: daysAgo(1),
      },
      {
        id: 2,
        livraison_id: 2,
        statut: 'livree',
        commentaire: 'Remise au responsable réception.',
        localisation_lat: -18.8792,
        localisation_lng: 47.5214,
        date_mise_a_jour: daysAgo(0),
      },
    ],
    tenant_id: 1,
    created_at: daysAgo(0),
  },
];

export const initialEmployes = [
  { id: 1, matricule: 'EMP-001', nom: 'Rakoto', prenom: 'Mihaja', poste: 'Directeur Général', departement: 'Direction', email: 'admin@mihaja.mg', telephone: '+261 34 12 345 67', salaire_base: 4200000, date_embauche: '2022-03-01', statut: 'actif', tenant_id: 1 },
  { id: 2, matricule: 'EMP-002', nom: 'Rasoanirina', prenom: 'Miora', poste: 'Responsable Commerciale', departement: 'Ventes', email: 'miora@mihaja.mg', telephone: '+261 34 31 200 11', salaire_base: 2400000, date_embauche: '2023-01-15', statut: 'actif', tenant_id: 1 },
  { id: 3, matricule: 'EMP-003', nom: 'Randrianarisoa', prenom: 'Koto', poste: 'Chef Magasinier', departement: 'Logistique', email: 'koto@mihaja.mg', telephone: '+261 32 55 771 02', salaire_base: 1650000, date_embauche: '2023-06-10', statut: 'actif', tenant_id: 1 },
];

export const initialComptes = [
  { id: 1, code: '101', libelle: 'Capital social', classe: '1', type: 'passif', solde: 50000000, tenant_id: 1 },
  { id: 2, code: '411', libelle: 'Clients', classe: '4', type: 'actif', solde: 5540000, tenant_id: 1 },
  { id: 3, code: '401', libelle: 'Fournisseurs', classe: '4', type: 'passif', solde: 3200000, tenant_id: 1 },
  { id: 4, code: '512', libelle: 'Banque BNI', classe: '5', type: 'actif', solde: 28400000, tenant_id: 1 },
  { id: 5, code: '530', libelle: 'Caisse & Mvola', classe: '5', type: 'actif', solde: 6250000, tenant_id: 1 },
  { id: 6, code: '701', libelle: 'Ventes de marchandises', classe: '7', type: 'produit', solde: 14036000, tenant_id: 1 },
];

export const initialEcritures = [
  { id: 1, date: daysAgo(0), libelle: 'Vente VTE-2026-001 Teknisyo SARL', compte_debit: '512', compte_credit: '701', montant: 2940000, reference: 'FAC-2026-001', journal: 'VT', tenant_id: 1 },
  { id: 2, date: daysAgo(1), libelle: 'Encaissement Mvola Boutique Tolagnaro', compte_debit: '530', compte_credit: '411', montant: 2016000, reference: 'PAY-2026-002', journal: 'TR', tenant_id: 1 },
  { id: 3, date: daysAgo(2), libelle: 'Acompte PAPI MadaImport SA', compte_debit: '512', compte_credit: '411', montant: 1200000, reference: 'PAY-2026-003', journal: 'TR', tenant_id: 1 },
];

// Les rôles n'utilisent que des codes explicites du catalogue : pas de motif
// `module.*`, que hasPermission ne saurait pas interpréter.
const permissionsFor = (...groups: string[]): string[] =>
  groups.flatMap((name) => (PERMISSION_GROUPS as Record<string, string[]>)[name] || []);

export const initialRoles = [
  { id: 1, name: 'admin', label: 'Administrateur', description: 'Accès complet à l’espace entreprise', permissions: ['*'], tenant_id: 1 },
  { id: 2, name: 'manager', label: 'Gestionnaire', description: 'Gestion commerciale, stocks et factures', permissions: ['dashboard.view', ...permissionsFor('products', 'clients', 'sales', 'stocks', 'invoices')], tenant_id: 1 },
  { id: 3, name: 'sales', label: 'Commercial', description: 'Ventes, clients et devis', permissions: ['dashboard.view', 'product.view', ...permissionsFor('clients', 'sales')], tenant_id: 1 },
  { id: 4, name: 'stock', label: 'Magasinier', description: 'Produits, entrepôts et livraisons', permissions: ['dashboard.view', 'product.view', ...permissionsFor('stocks', 'delivery')], tenant_id: 1 },
  { id: 5, name: 'accountant', label: 'Comptable', description: 'Factures, paiements et comptabilité', permissions: ['dashboard.view', ...permissionsFor('invoices', 'payments', 'accounting')], tenant_id: 1 },
];

export const initialNotifications = [
  { id: 1, title: 'Stock faible', message: 'Gants de manutention renforcés : 9 lots restants (seuil 15).', type: 'warning', read: false, read_at: null, link: '/inventory', created_at: daysAgo(0), is_active: true },
  { id: 2, title: 'Nouvelle commande', message: 'CMD-2026-1001 confirmée — expédition vers Antananarivo.', type: 'success', read: false, read_at: null, link: '/delivery', created_at: daysAgo(1), is_active: true },
  { id: 3, title: 'Paiement reçu', message: 'PAY-2026-001 (2 940 000 Ar) confirmé pour FAC-2026-001.', type: 'info', read: true, read_at: daysAgo(0), link: '/payments', created_at: daysAgo(1), is_active: true },
];

export const initialPlans = [
  { id: 1, code: 'starter', nom: 'Starter', prix_mensuel: 0, description: 'Idéal pour démarrer sur la marketplace et gérer vos premiers clients.', features: ['Catalogue public', 'Jusqu’à 100 produits', 'Facturation de base'], popular: false },
  { id: 2, code: 'pro', nom: 'Pro Entreprise', prix_mensuel: 99000, description: 'Pilotage complet des ventes, stocks, livraisons et RH.', features: ['Multi-utilisateurs & RBAC', 'Stocks multi-entrepôts', 'Livraisons & suivi', 'Paiements PAPI / Mvola'], popular: true },
  { id: 3, code: 'scale', nom: 'Distribution', prix_mensuel: 249000, description: 'Pour les grossistes multi-sites avec comptabilité et analyses avancées.', features: ['Sites illimités', 'Comptabilité complète', 'Analyses prédictives', 'Support prioritaire'], popular: false },
];
