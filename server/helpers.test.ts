import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateOrderTotals,
  computeDashboardMetrics,
  enrichDelivery,
  enrichDriver,
  enrichItinerary,
  enrichVehicle,
  filterByTenant,
  hashPassword,
  isActiveDeliveryStatus,
  isActiveDriverStatus,
  isSameOriginRequest,
  nextDeliveryStatus,
  parseCookies,
  resolveUnitPrice,
  sanitizeCrudPayload,
  sanitizeUser,
  validateItineraryDates,
  verifyPassword,
} from './helpers';
import { initialProducts, initialUsers } from './seedData';

test('parseCookies parses encoded cookie pairs safely', () => {
  const cookies = parseCookies('erp_access_token=abc%20123; theme=dark');
  assert.equal(cookies.erp_access_token, 'abc 123');
  assert.equal(cookies.theme, 'dark');
  assert.deepEqual(parseCookies(undefined), {});
});

test('hashPassword and verifyPassword use salted scrypt hashes', () => {
  const h1 = hashPassword('secret123');
  const h2 = hashPassword('secret123');
  assert.notEqual(h1, h2);
  assert.equal(verifyPassword('secret123', h1), true);
  assert.equal(verifyPassword('wrongpass', h1), false);
  assert.equal(verifyPassword('secret123', 'plaintext'), false);
});

test('sanitizeCrudPayload strips protected keys and prototype pollution attempts', () => {
  const clean = sanitizeCrudPayload({
    nom: 'Nouveau client',
    id: 999,
    tenant_id: 2,
    role: 'super_admin',
    permissions: ['*'],
    password: 'hack',
  });
  assert.deepEqual(clean, { nom: 'Nouveau client' });
});

test('isSameOriginRequest enforces host matching when Origin header is present', () => {
  assert.equal(isSameOriginRequest({ host: 'localhost:3000' }), true);
  assert.equal(isSameOriginRequest({ origin: 'http://localhost:3000', host: 'localhost:3000' }), true);
  assert.equal(isSameOriginRequest({ origin: 'https://evil.example', host: 'localhost:3000' }), false);
  assert.equal(
    isSameOriginRequest({ origin: 'https://app.run.app', host: '127.0.0.1:3000', forwardedHost: 'app.run.app' }),
    true
  );
});

test('sanitizeUser strips password field', () => {
  const safe = sanitizeUser(initialUsers[0]);
  assert.equal('password' in safe, false);
  assert.equal(safe.email, initialUsers[0].email);
});

test('resolveUnitPrice applies wholesale volume tiers', () => {
  const solar = initialProducts[0];
  assert.equal(resolveUnitPrice(solar, 10), 320000);
  assert.equal(resolveUnitPrice(solar, 50), 305000);
  assert.equal(resolveUnitPrice(solar, 250), 289000);
});

test('calculateOrderTotals computes line totals and grand total', () => {
  const { lines, total } = calculateOrderTotals(
    [
      { produit_id: 1, quantite: 50 },
      { produit_id: 3, quantite: 20 },
    ],
    initialProducts
  );
  assert.equal(lines.length, 2);
  assert.equal(lines[0].prix_unitaire, 305000);
  assert.equal(total, 18150000);
});

test('computeDashboardMetrics aggregates revenue, stock alerts, and receivables', () => {
  const metrics = computeDashboardMetrics({
    products: initialProducts,
    clients: [{ id: 1, nom: 'A' }, { id: 2, nom: 'B' }],
    sales: [{ id: 1, date: new Date().toISOString(), montant_ttc: 500000 }],
    invoices: [
      { id: 1, statut: 'payee', montant_ttc: 500000, montant_paye: 500000 },
      { id: 2, statut: 'en_attente', montant_ttc: 300000, montant_paye: 100000 },
    ],
  });
  assert.equal(metrics.revenue, 500000);
  assert.equal(metrics.salesToday, 1);
  assert.equal(metrics.stockAlerts, 2);
  assert.equal(metrics.receivablesCount, 1);
  assert.equal(metrics.creances_total, 200000);
});

test('nextDeliveryStatus advances delivery flow and handles en_cours alias', () => {
  assert.equal(nextDeliveryStatus('en_attente'), 'chargee');
  assert.equal(nextDeliveryStatus('chargee'), 'en_route');
  assert.equal(nextDeliveryStatus('en_route'), 'livree');
  assert.equal(nextDeliveryStatus('en_cours'), 'livree');
  assert.equal(nextDeliveryStatus('livree'), null);
  assert.equal(nextDeliveryStatus('echec'), null);
});

test('isActiveDeliveryStatus and isActiveDriverStatus cover legacy and canonical statuses', () => {
  assert.equal(isActiveDeliveryStatus('en_cours'), true);
  assert.equal(isActiveDeliveryStatus('en_route'), true);
  assert.equal(isActiveDeliveryStatus('livree'), false);
  assert.equal(isActiveDriverStatus('actif'), true);
  assert.equal(isActiveDriverStatus('disponible'), true);
  assert.equal(isActiveDriverStatus('en_mission'), true);
  assert.equal(isActiveDriverStatus('inactif'), false);
});

test('validateItineraryDates rejects return dates earlier than departure', () => {
  assert.equal(validateItineraryDates('2026-05-01T08:00', '2026-05-01T18:00').valid, true);
  assert.equal(validateItineraryDates('2026-05-02T08:00', '2026-05-01T18:00').valid, false);
});

test('delivery enrichment keeps aliases synchronized and resolves driver and vehicle labels', () => {
  const drivers = [enrichDriver({ id: 1, prenom: 'Tojo', nom: 'Rabe', statut: 'actif' })];
  const vehicles = [enrichVehicle({ id: 2, marque: 'Isuzu', modele: 'NPR', immatriculation: '5678 TBA', capacite_kg: 4000 })];
  const routes = [enrichItinerary({ id: 3, nom: 'Tournée Nord', livreur_id: 1, vehicule_id: 2 }, drivers, vehicles)];
  const enriched = enrichDelivery(
    { id: 10, client_nom: 'ACME', adresse: 'Ivandry', date_prevue: '2026-05-01T10:00', livreur_id: 1, vehicule_id: 2, itineraire_id: 3, statut: 'en_cours' },
    drivers,
    vehicles,
    routes
  );
  assert.equal(drivers[0].nom_complet, 'Tojo Rabe');
  assert.equal(vehicles[0].plaque_immatriculation, '5678 TBA');
  assert.equal(routes[0].livreur_nom, 'Tojo Rabe');
  assert.equal(routes[0].vehicule_plaque, '5678 TBA');
  assert.equal(enriched.nom_destinataire, 'ACME');
  assert.equal(enriched.adresse_livraison, 'Ivandry');
  assert.equal(enriched.statut, 'en_route');
});

test('filterByTenant isolates records per tenant except super_admin', () => {
  const rows = [
    { id: 1, tenant_id: 1 },
    { id: 2, tenant_id: 2 },
  ];
  assert.equal(filterByTenant(rows, { role: 'admin', tenant_id: 1 }).length, 1);
  assert.equal(filterByTenant(rows, { role: 'super_admin', tenant_id: null }).length, 2);
});

