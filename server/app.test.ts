import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../server';
import { closeDatabase } from './database';

// La session est désormais persistée en MySQL : le pool ouvre des sockets
// qui, sans fermeture, empêchent le process de se terminer — tous les tests
// passent puis le process reste figé (aucun résumé, run à l'infini).
// migrations.test.ts ferme déjà le pool via ce même hook.
after(async () => {
  await closeDatabase();
});

test('login validates required credentials', async () => {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({});

  assert.equal(response.status, 400);
  assert.equal(response.body.message, 'Email et mot de passe requis.');
});

test('login rejects invalid credentials', async () => {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'admin@mihaja.mg', password: 'not-the-password' });

  assert.equal(response.status, 401);
  assert.equal(response.body.message, 'Identifiants invalides.');
});

test('login accepts a seeded demo account and creates a session', async () => {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'admin@mihaja.mg', password: 'password123' });

  assert.equal(response.status, 200);
  assert.equal(response.body.user.email, 'admin@mihaja.mg');
  assert.equal(typeof response.body.access_token, 'string');
  const setCookie = response.headers['set-cookie'];
  const cookieList = Array.isArray(setCookie) ? setCookie : [String(setCookie ?? '')];
  assert.ok(
    cookieList.some((cookie) => cookie.startsWith('erp_access_token=')),
    'expected an erp_access_token cookie to be set'
  );
});

test('unknown API routes return 401 when unauthenticated', async () => {
  const response = await request(app)
    .get('/api/v1/this-route-does-not-exist');

  assert.equal(response.status, 401);
  assert.equal(response.body.message, 'Authentification requise.');
});

test('unknown API routes return a real 404 JSON response when authenticated', async () => {
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'admin@mihaja.mg', password: 'password123' });
  assert.equal(login.status, 200);

  const cookie = login.headers['set-cookie'];
  const cookieList = Array.isArray(cookie) ? cookie : [String(cookie ?? '')];
  const sessionCookie = cookieList.find((value) => value.startsWith('erp_access_token='));
  assert.ok(sessionCookie, 'expected a session cookie after login');

  const response = await request(app)
    .get('/api/v1/this-route-does-not-exist')
    .set('Cookie', sessionCookie.split(';')[0]);

  assert.equal(response.status, 404);
  assert.equal(response.body.error, 'NOT_FOUND');
  assert.match(response.body.message, /Route API introuvable/);
});

test('protected routes require authentication', async () => {
  const response = await request(app)
    .get('/api/v1/dashboard');

  assert.equal(response.status, 401);
  assert.equal(response.body.message, 'Authentification requise.');
});

test('public catalogue remains reachable through the extracted router', async () => {
  const response = await request(app)
    .get('/api/v1/public/produits');

  assert.equal(response.status, 200);
  assert.ok(Array.isArray(response.body.produits));
  assert.equal(response.body.total, response.body.produits.length);
});

test('public RFQ route rejects incomplete requests', async () => {
  const response = await request(app)
    .post('/api/v1/public/rfq')
    .send({ product: '' });

  assert.equal(response.status, 400);
  assert.equal(response.body.error, 'Le produit et la quantité sont requis.');
});

test('extracted dashboard is reachable with an authenticated session', async () => {
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'admin@mihaja.mg', password: 'password123' });
  const cookie = login.headers['set-cookie'];
  const cookies = Array.isArray(cookie) ? cookie : [String(cookie ?? '')];
  const sessionCookie = cookies.find((value) => value.startsWith('erp_access_token='));
  assert.ok(sessionCookie);

  const response = await request(app)
    .get('/api/v1/dashboard')
    .set('Cookie', sessionCookie!.split(';')[0]);

  assert.equal(response.status, 200);
  assert.ok(Array.isArray(response.body.stats ? Object.keys(response.body.stats) : []));
});

test('extracted delivery stats are reachable with an authenticated session', async () => {
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'admin@mihaja.mg', password: 'password123' });
  const cookie = login.headers['set-cookie'];
  const cookies = Array.isArray(cookie) ? cookie : [String(cookie ?? '')];
  const sessionCookie = cookies.find((value) => value.startsWith('erp_access_token='));
  assert.ok(sessionCookie);

  const response = await request(app)
    .get('/api/v1/livraisons/stats')
    .set('Cookie', sessionCookie!.split(';')[0]);

  assert.equal(response.status, 200);
  assert.equal(typeof response.body.total, 'number');
});

test('stock alerts are exposed by the protected stocks router', async () => {
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'admin@mihaja.mg', password: 'password123' });
  const cookie = login.headers['set-cookie'];
  const cookies = Array.isArray(cookie) ? cookie : [String(cookie ?? '')];
  const sessionCookie = cookies.find((value) => value.startsWith('erp_access_token='));
  assert.ok(sessionCookie);

  const response = await request(app)
    .get('/api/v1/stocks/alerts')
    .set('Cookie', sessionCookie!.split(';')[0]);

  assert.equal(response.status, 200);
  assert.ok(Array.isArray(response.body.alerts));
  assert.ok(Array.isArray(response.body.items));
});

test('desktop column preferences can be saved, read and reset', async () => {
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'admin@mihaja.mg', password: 'password123' });
  const cookie = login.headers['set-cookie'];
  const cookies = Array.isArray(cookie) ? cookie : [String(cookie ?? '')];
  const sessionCookie = cookies.find((value) => value.startsWith('erp_access_token='));
  assert.ok(sessionCookie);
  const session = sessionCookie!.split(';')[0];

  const saved = await request(app)
    .post('/api/v1/desk/columns/produits')
    .set('Cookie', session)
    .send({ widths: { nom: 240 }, hidden: ['avis'], sort: ['nom'] });
  assert.equal(saved.status, 200);

  const loaded = await request(app)
    .get('/api/v1/desk/columns/produits')
    .set('Cookie', session);
  assert.equal(loaded.status, 200);
  assert.deepEqual(loaded.body.config.hidden, ['avis']);

  const reset = await request(app)
    .delete('/api/v1/desk/columns/produits')
    .set('Cookie', session);
  assert.equal(reset.status, 200);
  assert.deepEqual(reset.body.config.hidden, []);
});

// Regression guard: every protected route family must stay reachable for an
// authenticated user. A hand-maintained route allowlist silently 404'd whole
// modules (RH, comptabilité, documents...), so the Express router itself is
// now the single source of truth for which routes exist.
const PROTECTED_FAMILIES = [
  '/produits',
  '/clients',
  '/fournisseurs',
  '/ventes',
  '/factures',
  '/paiements',
  '/entrepots',
  '/employes',
  '/presences',
  '/conges',
  '/salaires',
  '/primes',
  '/stagiaires',
  '/comptes',
  '/ecritures',
  '/tresorerie',
  '/commandes-achat',
  '/receptions',
  '/devis',
  '/bons-livraison',
  '/avoirs',
  '/documents',
  '/modeles-documents',
  '/roles',
  '/notifications',
  '/livreurs',
  '/vehicules',
  '/livraisons',
  '/itineraires',
  '/users',
  '/permissions',
  '/dashboard',
  '/desk/events',
  '/ai/health',
];

test('every protected route family stays reachable when authenticated', async () => {
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'admin@mihaja.mg', password: 'password123' });
  assert.equal(login.status, 200);

  const setCookie = login.headers['set-cookie'];
  const cookieList = Array.isArray(setCookie) ? setCookie : [String(setCookie ?? '')];
  const sessionCookie = cookieList.find((value) => value.startsWith('erp_access_token='));
  assert.ok(sessionCookie, 'expected a session cookie after login');
  const cookieHeader = sessionCookie.split(';')[0];

  const broken: string[] = [];
  for (const family of PROTECTED_FAMILIES) {
    const response = await request(app)
      .get(`/api/v1${family}`)
      .set('Cookie', cookieHeader);
    if (response.status === 404) broken.push(`${family} -> 404`);
  }

  assert.deepEqual(broken, [], `route families unexpectedly missing:\n${broken.join('\n')}`);
});
