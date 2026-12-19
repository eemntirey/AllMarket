// src/data/marketplaceMock.js
//
// Jeu de données fictives B2B (Madagascar) utilisé par la page d'accueil
// marketplace. Ces données servent de remplissage tant que l'API Flask
// (`GET /api/v1/public/produits`) ne renvoie rien (catalogue vide, démo,
// hors-ligne).
//
// Branchement backend :
//   1. Les produits réels passent par `normalizeMarketplaceProduct()` qui
//      convertit la réponse Flask en fiche carte marketplace.
//   2. Les catégories / bannières pourront être remplacées par des appels
//      `publicApi.get('/public/categories')` et `'/public/banners'`.
//   3. La création d'une demande de devis passe par
//      `publicCatalogueService.createRfq()` (voir services/api).

/* ------------------------------------------------------------------ */
/* Formats                                                             */
/* ------------------------------------------------------------------ */

/** Prix en Ariary formaté, ex. « 320 000 Ar ». */
export const formatAr = (value) => `${Number(value || 0).toLocaleString('fr-MG')} Ar`;

/** Slugifie un nom de catégorie renvoyé par le backend. */
export const slugify = (value = '') =>
  String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

/**
 * Visuel produit généré en SVG (aucun appel réseau) : permet d'avoir des
 * cartes avec photo réelles en attendant les vraies images du backend.
 */
const placeholderImage = (label, colorA, colorB) => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    `<stop offset="0%" stop-color="${colorA}"/><stop offset="100%" stop-color="${colorB}"/>` +
    '</linearGradient></defs>' +
    '<rect width="640" height="480" fill="url(#g)"/>' +
    '<circle cx="540" cy="80" r="130" fill="rgba(255,255,255,0.12)"/>' +
    '<circle cx="80" cy="420" r="150" fill="rgba(0,0,0,0.14)"/>' +
    '<rect x="40" y="40" width="560" height="400" rx="18" fill="rgba(255,255,255,0.10)" stroke="rgba(255,255,255,0.35)" stroke-width="2"/>' +
    `<text x="320" y="235" text-anchor="middle" font-family="Arial, sans-serif" font-size="32" font-weight="700" fill="#ffffff">${label}</text>` +
    '<text x="320" y="285" text-anchor="middle" font-family="Arial, sans-serif" font-size="18" letter-spacing="3" fill="rgba(255,255,255,0.85)">SITE MARKET</text>' +
    '</svg>';
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

/* ------------------------------------------------------------------ */
/* Header : recherche, navigation rapide                               */
/* ------------------------------------------------------------------ */

export const SEARCH_SCOPES = [
  { value: 'produits', label: 'Produits' },
  { value: 'fournisseurs', label: 'Fournisseurs' },
];

export const QUICK_NAV = [
  { id: 'categories', label: 'Toutes les catégories', icon: 'ti ti-layout-grid', target: 'showcase' },
  { id: 'verified', label: 'Grossistes vérifiés', icon: 'ti ti-badge-check', target: 'catalogue' },
  { id: 'ready', label: 'Prêt à expédier', icon: 'ti ti-truck-delivery', target: 'catalogue' },
  { id: 'deals', label: 'Offres en gros', icon: 'ti ti-tag', target: 'catalogue' },
];

/* ------------------------------------------------------------------ */
/* Hero : tags de recherche populaires                                 */
/* ------------------------------------------------------------------ */

export const POPULAR_TAGS = [
  'Électronique',
  'Matériaux & BTP',
  'Agroalimentaire',
  'Textile',
  'Emballages',
  'Énergie solaire',
];

/* ------------------------------------------------------------------ */
/* Bandeau de réassurance B2B                                          */
/* ------------------------------------------------------------------ */

export const TRUST_ITEMS = [
  {
    icon: 'ti ti-shield-lock',
    title: 'Paiement sécurisé',
    desc: 'PAPI / Mvola / Orange Money',
  },
  {
    icon: 'ti ti-rosette-discount-check',
    title: 'Fournisseurs vérifiés',
    desc: 'Grossistes & fabricants contrôlés',
  },
  {
    icon: 'ti ti-truck',
    title: 'Livraison nationale',
    desc: 'Antananarivo, Toamasina, Fianar…',
  },
  {
    icon: 'ti ti-chart-arrows-vertical',
    title: 'Tarifs dégressifs & MOQ',
    desc: 'Prix de gros par palier de quantité',
  },
];

/* ------------------------------------------------------------------ */
/* Catégories (colonne gauche)                                         */
/* ------------------------------------------------------------------ */

export const CATEGORIES = [
  {
    id: 'electronique',
    label: 'Électronique & Télécom',
    icon: 'ti ti-device-mobile',
    subcategories: [
      { label: 'Téléphones & accessoires', count: 412 },
      { label: 'Informatique & réseaux', count: 268 },
      { label: 'Audio & vidéo', count: 143 },
      { label: 'Composants & pièces', count: 97 },
    ],
  },
  {
    id: 'materiaux',
    label: 'Matériaux & BTP',
    icon: 'ti ti-building',
    subcategories: [
      { label: 'Ciment, acier & fers', count: 186 },
      { label: 'Peintures & revêtements', count: 124 },
      { label: 'Quincaillerie', count: 302 },
      { label: 'Plomberie & sanitaire', count: 158 },
    ],
  },
  {
    id: 'agro',
    label: 'Agroalimentaire',
    icon: 'ti ti-wheat',
    subcategories: [
      { label: 'Riz & céréales', count: 89 },
      { label: 'Épices & condiments', count: 112 },
      { label: 'Produits d’export', count: 64 },
      { label: 'Boissons & jus', count: 131 },
    ],
  },
  {
    id: 'textile',
    label: 'Textile & Habillement',
    icon: 'ti ti-shirt',
    subcategories: [
      { label: 'Tissus en blocs', count: 176 },
      { label: 'Uniformes & travail', count: 88 },
      { label: 'Cuir & maroquinerie', count: 54 },
    ],
  },
  {
    id: 'emballage',
    label: 'Emballages & Imprimerie',
    icon: 'ti ti-package',
    subcategories: [
      { label: 'Carton & caisses', count: 143 },
      { label: 'Films & sachets plastiques', count: 121 },
      { label: 'Étiquettes & impression', count: 76 },
    ],
  },
  {
    id: 'solaire',
    label: 'Énergie solaire',
    icon: 'ti ti-solar-panel',
    subcategories: [
      { label: 'Panneaux photovoltaïques', count: 74 },
      { label: 'Batteries & onduleurs', count: 96 },
      { label: 'Kits & accessoires', count: 58 },
    ],
  },
  {
    id: 'maison',
    label: 'Maison & Restauration',
    icon: 'ti ti-tools-kitchen-2',
    subcategories: [
      { label: 'Ustensiles & inox', count: 134 },
      { label: 'Literie & ameublement', count: 92 },
      { label: 'Nettoyage professionnel', count: 67 },
    ],
  },
  {
    id: 'sante',
    label: 'Santé & Beauté',
    icon: 'ti ti-heartbeat',
    subcategories: [
      { label: 'Hygiène & désinfectant', count: 118 },
      { label: 'Cosmétiques', count: 145 },
      { label: 'Produits naturels', count: 49 },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Bannière centrale (carrousel des arrivages)                         */
/* ------------------------------------------------------------------ */

export const PROMO_BANNERS = [
  {
    id: 'solaire',
    category: 'solaire',
    image: '/marketplace/promo-solaire.jpg',
    eyebrow: 'Arrivages de la semaine',
    title: 'Panneaux solaires 550 W',
    subtitle: 'Jusqu’à −12 % dès 50 unités — stock à Antananarivo.',
    cta: 'Voir les offres',
    from: '#0f172a',
    to: '#b45309',
    icon: 'ti ti-solar-panel',
  },
  {
    id: 'agro',
    category: 'agro',
    image: '/marketplace/promo-agro.jpg',
    eyebrow: 'Offres en gros',
    title: 'Riz NG64 & vanille SAVA',
    subtitle: 'Tarifs coopérative, expédition Toamasina & Fianarantsoa.',
    cta: 'Explorer l’agroalimentaire',
    from: '#14532d',
    to: '#ca8a04',
    icon: 'ti ti-wheat',
  },
  {
    id: 'materiaux',
    category: 'materiaux',
    image: '/marketplace/promo-btp.jpg',
    eyebrow: 'BTP — prix dégressifs',
    title: 'Ciment CPJ 42.5 en sacs',
    subtitle: 'À partir de 100 sacs, livraison chantier nationale.',
    cta: 'Voir le BTP',
    from: '#1f2937',
    to: '#d4af37',
    icon: 'ti ti-building',
  },
];

/* ------------------------------------------------------------------ */
/* Carte acheteur rapide (colonne droite)                              */
/* ------------------------------------------------------------------ */

export const BUYER_HIGHLIGHTS = [
  { icon: 'ti ti-store', label: 'Fournisseurs référencés', value: '1 240+' },
  { icon: 'ti ti-file-text', label: 'Demandes de devis / mois', value: '3 100+' },
  { icon: 'ti ti-clock-hour-4', label: 'Délai moyen de réponse', value: '< 4 h' },
];

export const PAYMENT_METHODS = ['PAPI', 'Mvola', 'Orange Money'];

export const RFQ_CITIES = [
  'Antananarivo',
  'Toamasina',
  'Fianarantsoa',
  'Mahajanga',
  'Antsirabe',
  'Toliara',
  'Nosy Be',
  'Ambositra',
];

/* ------------------------------------------------------------------ */
/* Produits B2B (catalogue de démonstration)                           */
/* ------------------------------------------------------------------ */

export const MOCK_PRODUCTS = [
  {
    id: 'mock-sol-550',
    reference: 'SOL-550',
    nom: 'Panneau solaire monocristallin 550 W',
    categorie: 'solaire',
    image_url: placeholderImage('Panneau 550 W', '#0f172a', '#d4af37'),
    badge: 'ready',
    moq: 10,
    unite: 'unités',
    paliers: [
      { min: 10, max: 49, prix: 320000 },
      { min: 50, max: 199, prix: 305000 },
      { min: 200, max: null, prix: 289000 },
    ],
    fournisseur: { nom: 'SunElec Madagascar', verified: true, ville: 'Antananarivo' },
    note: 4.8,
    avis: 126,
    description_courte: 'Module 550 Wc, garantie 25 ans, certifié IEC. Stock disponible à Antananarivo.',
  },
  {
    id: 'mock-bat-425',
    reference: 'CIM-425',
    nom: 'Ciment CPJ 42.5 — sac de 50 kg',
    categorie: 'materiaux',
    image_url: placeholderImage('Ciment 42.5', '#374151', '#9ca3af'),
    badge: 'ready',
    moq: 100,
    unite: 'sacs',
    paliers: [
      { min: 100, max: 499, prix: 52000 },
      { min: 500, max: 1999, prix: 49500 },
      { min: 2000, max: null, prix: 47900 },
    ],
    fournisseur: { nom: 'Cimenterie Itosy', verified: true, ville: 'Toamasina' },
    note: 4.7,
    avis: 312,
    description_courte: 'Ciment Portland composé 42.5 pour chantier. Palettes de 40 sacs, livraison usine.',
  },
  {
    id: 'mock-riz-ng64',
    reference: 'AGRO-NG64',
    nom: 'Riz parfumé NG64 — sac de 25 kg',
    categorie: 'agro',
    image_url: placeholderImage('Riz NG64', '#14532d', '#65a30d'),
    badge: 'ready',
    moq: 50,
    unite: 'sacs',
    paliers: [
      { min: 50, max: 299, prix: 145000 },
      { min: 300, max: null, prix: 137000 },
    ],
    fournisseur: { nom: 'Coopérative Befotaka', verified: true, ville: 'Fianarantsoa' },
    note: 4.9,
    avis: 208,
    description_courte: 'Riz parfumé de montagne, récolte saison courante, calibrage régulier.',
  },
  {
    id: 'mock-phone-4g',
    reference: 'TEL-KIT20',
    nom: 'Kit smartphones 4G — lot de 20 unités',
    categorie: 'electronique',
    image_url: placeholderImage('Kit 4G x20', '#111827', '#2563eb'),
    badge: 'order',
    moq: 20,
    unite: 'unités',
    paliers: [
      { min: 20, max: 99, prix: 465000 },
      { min: 100, max: null, prix: 439000 },
    ],
    fournisseur: { nom: 'Gasy Digital', verified: true, ville: 'Antananarivo' },
    note: 4.5,
    avis: 64,
    description_courte: 'Smartphones 4G dual SIM 64 Go, garantie 12 mois, packaging marchand inclus.',
  },
  {
    id: 'mock-wax',
    reference: 'TEX-WAX',
    nom: 'Tissu wax en blocs de 6 yards',
    categorie: 'textile',
    image_url: placeholderImage('Wax 6 yards', '#7c2d12', '#f59e0b'),
    badge: 'ready',
    moq: 30,
    unite: 'blocs',
    paliers: [
      { min: 30, max: 149, prix: 38000 },
      { min: 150, max: null, prix: 34500 },
    ],
    fournisseur: { nom: 'Tissu Royal', verified: true, ville: 'Antananarivo' },
    note: 4.6,
    avis: 97,
    description_courte: 'Wax hollandais 6 yards, 20 motifs au catalogue, teinture stable.',
  },
  {
    id: 'mock-carton-5ply',
    reference: 'EMP-5PLY',
    nom: 'Carton ondulé 5 plis — lot de 500',
    categorie: 'emballage',
    image_url: placeholderImage('Carton 5 plis', '#44403c', '#a16207'),
    badge: 'order',
    moq: 500,
    unite: 'pièces',
    paliers: [
      { min: 500, max: 1999, prix: 1450 },
      { min: 2000, max: null, prix: 1290 },
    ],
    fournisseur: { nom: 'Emballages Mada', verified: true, ville: 'Toamasina' },
    note: 4.4,
    avis: 51,
    description_courte: 'Caisses 400×300×250 mm, résistance à l’écrasement 8 kg/cm².',
  },
  {
    id: 'mock-battery-100',
    reference: 'BAT-100',
    nom: 'Batterie lithium LiFePO4 12 V — 100 Ah',
    categorie: 'solaire',
    image_url: placeholderImage('Batterie 100 Ah', '#1e293b', '#0ea5e9'),
    badge: 'ready',
    moq: 5,
    unite: 'unités',
    paliers: [
      { min: 5, max: 19, prix: 1150000 },
      { min: 20, max: null, prix: 1080000 },
    ],
    fournisseur: { nom: 'SunElec Madagascar', verified: true, ville: 'Antananarivo' },
    note: 4.8,
    avis: 43,
    description_courte: 'Batterie solaire 6000 cycles, BMS intégré, garantie 5 ans.',
  },
  {
    id: 'mock-vanille',
    reference: 'EXP-VAN',
    nom: 'Huile essentielle de vanille 1 L',
    categorie: 'agro',
    image_url: placeholderImage('Vanille 1 L', '#3b0764', '#a855f7'),
    badge: 'ready',
    moq: 10,
    unite: 'flacons',
    paliers: [
      { min: 10, max: 49, prix: 2450000 },
      { min: 50, max: null, prix: 2290000 },
    ],
    fournisseur: { nom: 'Vanille SAVA', verified: true, ville: 'Toamasina' },
    note: 5,
    avis: 28,
    description_courte: 'HE bourbon de vanille, extraction vapeur, certificat d’origine export.',
  },
  {
    id: 'mock-peinture',
    reference: 'PNT-20L',
    nom: 'Peinture acrylique intérieure — seau de 20 L',
    categorie: 'materiaux',
    image_url: placeholderImage('Peinture 20 L', '#0c4a6e', '#38bdf8'),
    badge: 'ready',
    moq: 20,
    unite: 'seaux',
    paliers: [
      { min: 20, max: 99, prix: 285000 },
      { min: 100, max: null, prix: 262000 },
    ],
    fournisseur: { nom: 'Peintures Mada', verified: false, ville: 'Antsirabe' },
    note: 4.3,
    avis: 76,
    description_courte: 'Base aqueuse, faible COV, couvrance 12 m²/L, 18 teintes au catalogue.',
  },
  {
    id: 'mock-uniformes',
    reference: 'TEX-UNI50',
    nom: 'Uniformes de travail sur mesure — lot de 50',
    categorie: 'textile',
    image_url: placeholderImage('Uniformes x50', '#312e81', '#818cf8'),
    badge: 'order',
    moq: 50,
    unite: 'pièces',
    paliers: [
      { min: 50, max: 199, prix: 42000 },
      { min: 200, max: null, prix: 37500 },
    ],
    fournisseur: { nom: 'Atelier Soafanja', verified: true, ville: 'Antananarivo' },
    note: 4.7,
    avis: 39,
    description_courte: 'Polyester-coton 240 g, broderie logo incluse, délai 3 semaines.',
  },
  {
    id: 'mock-onduleur',
    reference: 'SOL-3KVA',
    nom: 'Onduleur hybride 3 kVA 48 V',
    categorie: 'solaire',
    image_url: placeholderImage('Onduleur 3 kVA', '#111827', '#f59e0b'),
    badge: 'order',
    moq: 2,
    unite: 'unités',
    paliers: [
      { min: 2, max: 9, prix: 2350000 },
      { min: 10, max: null, prix: 2190000 },
    ],
    fournisseur: { nom: 'SunElec Madagascar', verified: true, ville: 'Antananarivo' },
    note: 4.6,
    avis: 22,
    description_courte: 'Onduleur hybride MPPT, pure sinusoïde, gestion PC/mobile.',
  },
  {
    id: 'mock-claviers',
    reference: 'INF-KIT100',
    nom: 'Claviers & souris filaires — lot de 100',
    categorie: 'electronique',
    image_url: placeholderImage('Clavier + souris', '#1e3a8a', '#60a5fa'),
    badge: 'ready',
    moq: 100,
    unite: 'lots',
    paliers: [
      { min: 100, max: 499, prix: 34000 },
      { min: 500, max: null, prix: 31500 },
    ],
    fournisseur: { nom: 'Gasy Digital', verified: true, ville: 'Antananarivo' },
    note: 4.2,
    avis: 58,
    description_courte: 'Combo USB AZERTY, PS/2 disponible, idéal cybercafé et collectivités.',
  },
  {
    id: 'mock-inox',
    reference: 'RES-INOX50',
    nom: 'Ustensiles inox restauration — lot de 50',
    categorie: 'maison',
    image_url: placeholderImage('Inox x50', '#334155', '#94a3b8'),
    badge: 'ready',
    moq: 25,
    unite: 'lots',
    paliers: [
      { min: 25, max: 99, prix: 89000 },
      { min: 100, max: null, prix: 81000 },
    ],
    fournisseur: { nom: 'Comptoir Hosanna', verified: false, ville: 'Mahajanga' },
    note: 4.5,
    avis: 34,
    description_courte: 'Plats gastronomiques, louches et grilles inox 18/10, usage intensif.',
  },
  {
    id: 'mock-hygiene',
    reference: 'SNT-DIS20',
    nom: 'Gel hydroalcoolique 500 ml — lot de 200',
    categorie: 'sante',
    image_url: placeholderImage('Gel 500 ml', '#065f46', '#34d399'),
    badge: 'ready',
    moq: 20,
    unite: 'lots',
    paliers: [
      { min: 20, max: 99, prix: 175000 },
      { min: 100, max: null, prix: 159000 },
    ],
    fournisseur: { nom: 'Pharma Distribution Mada', verified: true, ville: 'Antananarivo' },
    note: 4.6,
    avis: 87,
    description_courte: '70 % alcool, agrément ministère de la Santé, flacon pompe 500 ml.',
  },
];

/* ------------------------------------------------------------------ */
/* Normalisation API → carte marketplace                               */
/* ------------------------------------------------------------------ */

/**
 * Convertit un produit renvoyé par l'API Flask en fiche marketplace.
 * Les champs absents prennent des valeurs sûres pour que la carte reste
 * affichable tant que le backend n'expose pas les champs B2B
 * (MOQ, paliers, fournisseur vérifié, ville).
 *
 * @param {object} raw produit brut (GET /public/produits)
 * @returns {object} produit normalisé pour <ProductCard />
 */
export const normalizeMarketplaceProduct = (raw = {}) => {
  const prix = Number(raw.prix_vente_ht || raw.prix || 0);
  const stock = Number(raw.quantite_stock ?? raw.stock ?? 0);
  const fournisseur = raw.fournisseur || {};
  const ville = raw.ville || fournisseur.ville || null;
  const paliers =
    Array.isArray(raw.paliers) && raw.paliers.length > 0
      ? raw.paliers.map((p) => ({
          min: Number(p.min ?? p.quantite_min ?? 1),
          max: p.max ?? p.quantite_max ?? null,
          prix: Number(p.prix ?? p.prix_unitaire ?? prix),
        }))
      : [{ min: Number(raw.moq || 1), max: null, prix }];

  return {
    ...raw,
    id: raw.id ?? raw.produit_id ?? raw._id ?? `api-${raw.reference || Math.random()}`,
    reference: raw.reference || null,
    nom: raw.nom || raw.name || 'Produit',
    image_url: raw.image_url || raw.image || raw.photo || null,
    categorie: raw.categorie || slugify(raw.categorie_nom || '') || 'general',
    categorie_nom: raw.categorie_nom || raw.categorie || null,
    description_courte: raw.description_courte || raw.description || '',
    badge: raw.badge || (stock > 0 || !raw.quantite_stock ? 'ready' : 'order'),
    moq: Number(raw.moq || raw.quantite_min_commande || 1),
    unite: raw.unite || 'unités',
    prix_unitaire: prix,
    paliers,
    note: raw.note ?? null,
    avis: raw.avis ?? null,
    fournisseur: {
      nom: fournisseur.nom || raw.tenant_nom || raw.vendeur || 'Fournisseur',
      verified: Boolean(fournisseur.verified ?? raw.fournisseur_verifie ?? false),
      ville,
    },
  };
};

export default {
  formatAr,
  slugify,
  SEARCH_SCOPES,
  QUICK_NAV,
  POPULAR_TAGS,
  TRUST_ITEMS,
  CATEGORIES,
  PROMO_BANNERS,
  BUYER_HIGHLIGHTS,
  PAYMENT_METHODS,
  RFQ_CITIES,
  MOCK_PRODUCTS,
  normalizeMarketplaceProduct,
};
