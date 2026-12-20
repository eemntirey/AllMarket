import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Request } from 'express';
import request from 'supertest';
import {
  ALL_PERMISSIONS,
  PERMISSION_GROUPS,
  hasAnyPermission,
  hasPermission,
} from '../shared/permissions';
import { requireAnyPermission } from './middleware/permissions';

// ---------------------------------------------------------------------------
// Phase 4 — permission source unique
//
// shared/permissions.js est la source unique (groupes, dérivation
// d'ALL_PERMISSIONS, hasPermission) et middleware/permissions.ts le seul
// point d'entrée Express. Ces tests verrouillent le contrat : dérivation
// sans doublon, convention de nommage, bypass super_admin, wildcard '*',
// et les quatre réponses du middleware (401 / 403 / 500 / 200).
// Aucun accès base : la suite tourne hors ligne.
// ---------------------------------------------------------------------------

test('ALL_PERMISSIONS contains every grouped permission exactly once', () => {
  const grouped = Object.values(PERMISSION_GROUPS).flat();
  for (const permission of grouped) {
    assert.ok(ALL_PERMISSIONS.includes(permission), `permission absente: ${permission}`);
  }
  assert.equal(
    new Set(ALL_PERMISSIONS).size,
    ALL_PERMISSIONS.length,
    'doublons dans ALL_PERMISSIONS'
  );
  assert.ok(ALL_PERMISSIONS.includes('*'));
  assert.ok(ALL_PERMISSIONS.includes('super_admin.access'));
});

test('permission codes follow the module.verb convention', () => {
  for (const permission of ALL_PERMISSIONS) {
    if (permission === '*') continue;
    assert.match(
      permission,
      /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/,
      `code hors convention: ${permission}`
    );
  }
});

test('hasPermission grants super_admin and wildcard, denies the rest', () => {
  assert.equal(hasPermission(null, 'user.view'), false);
  assert.equal(hasPermission(undefined, 'user.view'), false);
  // Bypass super_admin, insensible à la casse du rôle.
  assert.equal(hasPermission({ role: 'super_admin', permissions: [] }, 'user.view'), true);
  assert.equal(hasPermission({ role: 'Super_Admin', permissions: [] }, 'user.delete'), true);
  // Wildcard explicite.
  assert.equal(hasPermission({ role: 'gerant', permissions: ['*'] }, 'user.view'), true);
  // Liste de permissions : exact ou refus.
  assert.equal(hasPermission({ role: 'gerant', permissions: ['user.view'] }, 'user.view'), true);
  assert.equal(hasPermission({ role: 'gerant', permissions: ['user.view'] }, 'user.delete'), false);
  // Permissions malformées (non-tableau) : refus, pas de crash.
  assert.equal(hasPermission({ role: 'gerant', permissions: 'user.view' }, 'user.view'), false);
});

test('hasAnyPermission is an OR over the required permissions', () => {
  const user = { role: 'gerant', permissions: ['product.view'] };
  assert.equal(hasAnyPermission(user, ['user.view', 'product.view']), true);
  assert.equal(hasAnyPermission(user, ['user.view', 'user.delete']), false);
  assert.equal(hasAnyPermission(user, []), false);
  // La forme simple (chaîne) est acceptée.
  assert.equal(hasAnyPermission(user, 'product.view'), true);
  // super_admin satisfait n'importe quelle exigence.
  assert.equal(hasAnyPermission({ role: 'super_admin' }, ['user.delete']), true);
});

// --- Middleware -------------------------------------------------------------

type AuthUser = Record<string, unknown> | undefined;

function buildApp(authUser: AuthUser, ...required: string[]) {
  const app = express();
  app.use((req, _res, next) => {
    if (authUser !== undefined) {
      (req as Request & { authUser?: AuthUser }).authUser = authUser;
    }
    next();
  });
  app.get('/guarded', requireAnyPermission(...required), (_req, res) => {
    res.json({ ok: true });
  });
  return app;
}

test('requireAnyPermission answers 401 to anonymous callers', async () => {
  const response = await request(buildApp(undefined, 'user.view')).get('/guarded');
  assert.equal(response.status, 401);
  assert.equal(response.body.message, 'Authentification requise.');
});

test('requireAnyPermission answers 403 when no required permission matches', async () => {
  const app = buildApp({ role: 'gerant', permissions: ['product.view'] }, 'user.view', 'user.create');
  const response = await request(app).get('/guarded');
  assert.equal(response.status, 403);
  assert.equal(response.body.error, 'FORBIDDEN');
});

test('requireAnyPermission lets through a user holding any required permission', async () => {
  const app = buildApp({ role: 'gerant', permissions: ['user.create'] }, 'user.view', 'user.create');
  const response = await request(app).get('/guarded');
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { ok: true });
});

test('requireAnyPermission lets super_admin and wildcard through without explicit grants', async () => {
  const superAdmin = await request(
    buildApp({ role: 'super_admin', permissions: [] }, 'user.view')
  ).get('/guarded');
  assert.equal(superAdmin.status, 200);

  const wildcard = await request(
    buildApp({ role: 'gerant', permissions: ['*'] }, 'user.view')
  ).get('/guarded');
  assert.equal(wildcard.status, 200);
});

test('requireAnyPermission answers 500 when a permission is not declared', async () => {
  // Garde défensive : une permission oubliée dans PERMISSION_GROUPS ne doit
  // pas se comporter comme un refus silencieux — l'erreur est explicite.
  const app = buildApp({ role: 'super_admin', permissions: [] }, 'ghost.permission');
  const response = await request(app).get('/guarded');
  assert.equal(response.status, 500);
  assert.equal(response.body.error, 'PERMISSION_NOT_DECLARED');
  assert.ok(String(response.body.message).includes('ghost.permission'));
});
