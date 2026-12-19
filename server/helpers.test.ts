import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateOrderTotals,
  computeDashboardMetrics,
  hashPassword,
  isSameOriginRequest,
  parseCookies,
  resolveUnitPrice,
  sanitizeCrudPayload,
  sanitizeUser,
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
