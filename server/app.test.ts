import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../server';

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
