import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../server';
import { closeDatabase, getDatabasePool } from './database';
import { state } from './state';

// Même motif que business.test.ts : le pool MySQL ouvre des sockets qui,
// sans fermeture, empêchent le process de se terminer.
after(async () => {
  await closeDatabase();
});

const API = '/api/v1';

function extractSessionCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : [String(setCookie ?? '')];
  const session = list.find((value) => value.startsWith('erp_access_token='));
  assert.ok(session, 'cookie de session attendu');
  return session.split(';')[0];
}

async function login(email: string, password = 'password123'): Promise<{ cookie: string; body: any }> {
  const response = await request(app).post(`${API}/auth/login`).send({ email, password });
  assert.equal(response.status, 200, `login impossible pour ${email}`);
  return { cookie: extractSessionCookie(response.headers['set-cookie']), body: response.body };
}

async function mysqlReachable(): Promise<boolean> {
  try {
    await getDatabasePool().query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Phase 4 — permission source unique + audit_logs + desk hors-ligne.
//
// 1. Les endpoints de configuration (rôles, permissions) exigent les
//    permissions correspondantes de shared/permissions ;
// 2. la gestion des comptes (GET/PUT/DELETE /users/:id) est complète,
//    scopée tenant et interdite sur soi-même ;
// 3. les mutations significatives sont tracées dans audit_logs ;
// 4. la file de synchronisation hors-ligne du desk est réellement appliquée.
// ---------------------------------------------------------------------------

// --- 1. Gardes de configuration -------------------------------------------

test('role and permission configuration endpoints enforce their guards', async () => {
  const admin = await login('admin@mihaja.mg'); // permissions: ['*']
  const sales = await login('commercial@mihaja.mg'); // ni role.view ni permission.view

  for (const path of ['/roles', '/roles/presets', '/permissions']) {
    const denied = await request(app).get(`${API}${path}`).set('Cookie', sales.cookie);
    assert.equal(denied.status, 403, `${path} doit refuser un commercial (reçu ${denied.status})`);
    const allowed = await request(app).get(`${API}${path}`).set('Cookie', admin.cookie);
    assert.equal(allowed.status, 200, `${path} doit rester accessible à l'admin`);
  }
});

// --- 2. Cycle de vie des comptes -------------------------------------------

test('admin can read, update and delete a user through the API', async () => {
  const admin = await login('admin@mihaja.mg');
  const email = `phase4-${Date.now()}@mihaja.mg`;

  const created = await request(app)
    .post(`${API}/users`)
    .set('Cookie', admin.cookie)
    .send({ email, nom: 'Phase', prenom: 'Quatre', role: 'sales' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.id;
  assert.ok(id, 'un id doit être renvoyé à la création');

  const fetched = await request(app).get(`${API}/users/${id}`).set('Cookie', admin.cookie);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.email, email);
  assert.equal(fetched.body.password, undefined, 'le hash ne doit jamais partir en réponse');

  const updated = await request(app)
    .put(`${API}/users/${id}`)
    .set('Cookie', admin.cookie)
    .send({ nom: 'Phase Modifie', role: 'manager', is_active: false });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.nom, 'Phase Modifie');
  assert.equal(updated.body.role, 'manager');
  assert.equal(updated.body.is_active, false);

  const refetched = await request(app).get(`${API}/users/${id}`).set('Cookie', admin.cookie);
  assert.equal(refetched.body.nom, 'Phase Modifie');

  const removed = await request(app).delete(`${API}/users/${id}`).set('Cookie', admin.cookie);
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.deleted, true);

  const gone = await request(app).get(`${API}/users/${id}`).set('Cookie', admin.cookie);
  assert.equal(gone.status, 404);
});

test('an admin cannot delete their own account', async () => {
  const admin = await login('admin@mihaja.mg');
  const response = await request(app)
    .delete(`${API}/users/${admin.body.user.id}`)
    .set('Cookie', admin.cookie);
  assert.equal(response.status, 400);
  assert.equal(response.body.error, 'CANNOT_DELETE_SELF');
});

test('users of another tenant stay invisible to a tenant admin', async () => {
  const admin = await login('admin@mihaja.mg');
  const foreign = {
    id: 990101,
    email: 'foreign-phase4@mihaja.mg',
    username: 'foreign-phase4@mihaja.mg',
    password: 'x',
    nom: 'Etranger',
    prenom: 'Tenant2',
    telephone: '',
    role: 'sales',
    tenant_id: 2,
    permissions: ['dashboard.view'],
    must_change_password: false,
    is_active: true,
    created_at: new Date().toISOString(),
  };
  state.users.push(foreign);
  try {
    const read = await request(app).get(`${API}/users/990101`).set('Cookie', admin.cookie);
    assert.equal(read.status, 404, 'un admin tenant 1 ne doit pas lire un user tenant 2');
    const update = await request(app)
      .put(`${API}/users/990101`)
      .set('Cookie', admin.cookie)
      .send({ nom: 'X' });
    assert.equal(update.status, 404, 'une mise à jour cross-tenant doit être refusée');
    const remove = await request(app).delete(`${API}/users/990101`).set('Cookie', admin.cookie);
    assert.equal(remove.status, 404, 'une suppression cross-tenant doit être refusée');
  } finally {
    const index = state.users.findIndex((item) => item.id === 990101);
    if (index >= 0) state.users.splice(index, 1);
  }
});

// --- 3. Audit ---------------------------------------------------------------

async function waitForAuditActions(cookie: string, expected: string[]): Promise<string[]> {
  let actions: string[] = [];
  for (let attempt = 0; attempt < 25; attempt++) {
    const logs = await request(app).get(`${API}/super-admin/audit?limit=500`).set('Cookie', cookie);
    if (logs.status === 200) {
      actions = (logs.body.logs as Array<{ action: string }>).map((row) => row.action);
      if (expected.every((action) => actions.includes(action))) return actions;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return actions;
}

test('mutations are recorded in the audit log', async (t) => {
  if (!(await mysqlReachable())) return t.skip('MySQL indisponible');
  const admin = await login('admin@mihaja.mg');
  const superadmin = await login('superadmin@mihaja.mg');

  // user.create (préexistant) + user.update + user.delete
  const email = `audit-${Date.now()}@mihaja.mg`;
  const created = await request(app)
    .post(`${API}/users`)
    .set('Cookie', admin.cookie)
    .send({ email, nom: 'Audit', role: 'sales' });
  assert.equal(created.status, 201);
  const userId = created.body.id;
  const updated = await request(app)
    .put(`${API}/users/${userId}`)
    .set('Cookie', admin.cookie)
    .send({ nom: 'Audit Modifie' });
  assert.equal(updated.status, 200);
  const removed = await request(app).delete(`${API}/users/${userId}`).set('Cookie', admin.cookie);
  assert.equal(removed.status, 200);

  // product.create + product.delete (création puis nettoyage)
  const product = await request(app)
    .post(`${API}/produits`)
    .set('Cookie', admin.cookie)
    .send({ reference: `P4-AUDIT-${Date.now()}`, nom: 'Produit audit Phase 4' });
  assert.equal(product.status, 201, JSON.stringify(product.body));
  const productDeleted = await request(app)
    .delete(`${API}/produits/${product.body.id}`)
    .set('Cookie', admin.cookie);
  assert.equal(productDeleted.status, 200);

  // role.create + role.delete — l'audit des rôles est déclenché dans res.json
  // (asynchrone) : waitForAuditActions patiente jusqu'à ce que les lignes
  // arrivent.
  const role = await request(app)
    .post(`${API}/roles`)
    .set('Cookie', admin.cookie)
    .send({ name: `phase4-audit-${Date.now()}`, label: 'Rôle audit Phase 4' });
  assert.equal(role.status, 201, JSON.stringify(role.body));
  const roleDeleted = await request(app)
    .delete(`${API}/roles/${role.body.id}`)
    .set('Cookie', admin.cookie);
  assert.equal(roleDeleted.status, 200);

  const expected = [
    'user.create',
    'user.update',
    'user.delete',
    'product.create',
    'product.delete',
    'role.create',
    'role.delete',
  ];
  const actions = await waitForAuditActions(superadmin.cookie, expected);
  const missing = expected.filter((action) => !actions.includes(action));
  assert.deepEqual(missing, [], `actions absentes du journal d'audit: ${missing.join(', ')}`);
});

// --- 4. Desk hors-ligne -----------------------------------------------------

test('offline desk mutations are applied and scoped per user', async () => {
  const admin = await login('admin@mihaja.mg');
  const manager = await login('manager@mihaja.mg');

  const push = await request(app)
    .post(`${API}/desk/sync/mutations`)
    .set('Cookie', admin.cookie)
    .send({
      mutations: [
        {
          entity: 'column',
          op: 'upsert',
          payload: {
            module: 'produits',
            config: {
              version: 1,
              updatedAt: '2026-12-22T00:00:00.000Z',
              widths: { nom: 180 },
              hidden: ['id'],
              sort: [{ key: 'nom', dir: 'asc' }],
            },
          },
        },
        {
          entity: 'filter',
          op: 'upsert',
          payload: {
            module: 'produits',
            preset: { id: 'preset-phase4', name: 'Phase 4', filters: [{ key: 'statut', value: 'actif' }] },
          },
        },
        { entity: 'favorite', op: 'upsert', payload: { path: '/products', label: 'Produits' } },
        { entity: 'inconnu', op: 'upsert', payload: {} },
      ],
    });
  assert.equal(push.status, 200);
  assert.equal(push.body.applied, 3, JSON.stringify(push.body));
  assert.equal(push.body.conflicts.length, 1);
  assert.equal(push.body.conflicts[0].entity, 'inconnu');

  const columns = await request(app).get(`${API}/desk/columns/produits`).set('Cookie', admin.cookie);
  assert.equal(columns.status, 200);
  assert.deepEqual(columns.body.config.widths, { nom: 180 });
  assert.deepEqual(columns.body.config.hidden, ['id']);

  const filters = await request(app).get(`${API}/desk/filters/produits`).set('Cookie', admin.cookie);
  assert.ok(
    filters.body.presets.some((preset: { id: string }) => preset.id === 'preset-phase4'),
    'le preset synchronisé doit être lisible'
  );

  const favorites = await request(app).get(`${API}/desk/favorites`).set('Cookie', admin.cookie);
  assert.ok(
    favorites.body.favorites.some((favorite: { path: string }) => favorite.path === '/products')
  );

  // Clé par utilisateur : le manager ne voit pas la config de l'admin.
  const managerColumns = await request(app)
    .get(`${API}/desk/columns/produits`)
    .set('Cookie', manager.cookie);
  assert.deepEqual(managerColumns.body.config, { widths: {}, hidden: [], sort: [] });

  // Les opérations de suppression de la file sont aussi appliquées.
  const pull = await request(app)
    .post(`${API}/desk/sync/mutations`)
    .set('Cookie', admin.cookie)
    .send({
      mutations: [
        { entity: 'column', op: 'delete', payload: { module: 'produits' } },
        { entity: 'filter', op: 'delete', payload: { module: 'produits', id: 'preset-phase4' } },
        { entity: 'favorite', op: 'delete', payload: { key: '/products' } },
      ],
    });
  assert.equal(pull.status, 200);
  assert.equal(pull.body.applied, 3, JSON.stringify(pull.body));

  const columnsAfter = await request(app)
    .get(`${API}/desk/columns/produits`)
    .set('Cookie', admin.cookie);
  assert.deepEqual(columnsAfter.body.config, { widths: {}, hidden: [], sort: [] });
  const filtersAfter = await request(app)
    .get(`${API}/desk/filters/produits`)
    .set('Cookie', admin.cookie);
  assert.ok(
    !filtersAfter.body.presets.some((preset: { id: string }) => preset.id === 'preset-phase4'),
    'le preset supprimé ne doit plus être lisible'
  );
  const favoritesAfter = await request(app)
    .get(`${API}/desk/favorites`)
    .set('Cookie', admin.cookie);
  assert.ok(
    !favoritesAfter.body.favorites.some((favorite: { path: string }) => favorite.path === '/products')
  );
});
