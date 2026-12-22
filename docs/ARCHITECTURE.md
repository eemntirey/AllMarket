# Architecture — SITE Market / ERP Pro

Document de référence pour la consolidation du prototype. **Chaque phase se termine
par un dépôt qui compile, teste et build.** Aucune phase n'ajoute de
fonctionnalité : on consolide.

---

## 1. État actuel

| Élément | Statut |
|---|---|
| `tsc --noEmit` | ✅ vert |
| Tests (`npm test`) | ✅ 118 tests (dont l'intégration MySQL) |
| Build (`npm run build`) | ✅ vert |
| CI (`.github/workflows/ci.yml`) | ✅ lint + test + build, **avec service MySQL 8** |
| Fallback API inconnue | ✅ `401` si non authentifié, `404` si authentifié |
| MySQL + migrations | ✅ 7 migrations, 23 tables |
| Tests d'intégration avec base | ✅ schéma, repositories, idempotence et concurrence sur le stock |
| Persistance des données | ✅ sessions, produits, commandes, ventes/factures/paiements, clients/fournisseurs persistés; autres modules encore en mémoire |
| Paiements réels (webhooks) | ❌ simulation |

### Phase 0 — terminée
- Fallback API honnête (fin de `server.ts`) : plus de `{ items: [], data: [] }`.
- Tests de routes : login, `401`, `404`, et **test de non-régression sur 34
  familles de routes protégées** (`server/app.test.ts`).
- CI et scripts (`npm test`, `npm run lint`, `npm run build`, `npm run db:*`).

> ⚠️ **Leçon apprise** : un middleware « allowlist » de routes avait été inséré
> avant `requireAuth`. Résultat : 15 familles de routes réelles (`/fournisseurs`,
> `/employes`, `/comptes`, `/documents`, `/devis`…) renvoyaient `404` alors
> qu'elles existaient. **Le routeur Express est la seule source de vérité pour
> savoir quelles routes existent.** Ne jamais recréer de liste manuelle — le test
> `every protected route family stays reachable when authenticated` l'interdit.

### Phase 1 — ✅ livrée (`94f0f7c`)
Découpage de `server.ts` (1765 → 1468 lignes) :

```
server.ts                  → montage des routes uniquement
server/app.ts              → construction de l'app Express
server/state.ts            → état en mémoire (sera remplacé Phase 2)
server/middleware/auth.ts  → sessions, requireAuth, requireSuperAdmin
server/middleware/security.ts → same-origin
server/database.ts         → pool MySQL + runner de migrations
server/helpers.ts          → fonctions pures (+ tests)
server/seedData.ts         → données de démarrage
server/routes/*.ts         → 10 routeurs extraits (crud, dashboard, ai, …)
server/repositories/*.ts   → accès données (auth, seed, product, order, audit)
```

Livré en même temps : la persistance MySQL des produits (Phase 2b-1,
`PRODUCTS_STORAGE`, migration `004`, `product.repository.ts`).

---

## 2. Persistance — Phase 2

### Ce qui existe déjà

`migrations/` appliquées au démarrage (`runMigrations()` dans `startServer`).

- `001_core.sql` — `tenants`, `users`, `sessions`, `products`, `orders`,
  `order_items`, `rfqs`, `audit_logs`
- `002_commerce.sql` — `clients`, `fournisseurs`, `sales`, `sale_items`,
  `invoices`, `invoice_payments`, `payments`
- `003_logistics.sql` — `entrepots`, `livreurs`, `vehicules`, `itineraires`,
  `livraisons`, `livraison_suivis`
- `004_products_auto_increment.sql` — IDs produits auto-incrémentés
- `005_order_history.sql` — `paid_at` et `order_status_history`
- `006_commerce_persistence.sql` — colonnes `extra JSON` sur
  `sales`/`invoices`/`payments`, `telephone` et `order_reference` sur
  `payments` (flux PAPI)
- `007_clients_fournisseurs_extra.sql` — colonnes `extra JSON` sur
  `clients` et `fournisseurs`

**23 tables** au total.

### Commandes (Phase 2b-2)

Le repository `order.repository.ts` écrit les commandes et leurs lignes dans une
transaction MySQL. Il verrouille les produits, valide et décrémente le stock
dans la même transaction, recalcule les prix depuis le catalogue serveur et
annule toute la transaction si le stock est insuffisant. La clé
`idempotency_key` reste unique en base et le rejeu retourne la commande existante.
Les références `CMD-*` dérivent de l'ID auto-incrémenté; l'historique et les
changements de statut de paiement sont persistés.

Commandes :
```
npm run db:migrate   # applique les migrations non appliquées
npm run db:status    # liste migrations + tables
```

### Ventes, factures et paiements (Phase 2b-3)

`commerce.repository.ts` remplace les `mountCrud` de `/ventes`, `/factures`
et `/paiements` : mêmes formes de réponse, mais écritures MySQL en production
(mémoire en dev/test, repli identique). Les colonnes inconnues du payload
(génériques, ex. `commentaire`) sont conservées dans la colonne `extra JSON`
et réexposées à la lecture. Les aliases `total`/`total_ttc`/`date` et les
enfants `lignes[]`/`paiements[]` sont regénérés depuis `sale_items` /
`invoice_payments`. Le flux PAPI (`papi-payment`/`papi-confirm`) persiste ses
paiements via `upsertOrderPayment`/`confirmOrderPaymentRecord`. Les résumés
(`/ventes/summary`, `/factures/summary`) et les consommateurs (dashboard,
IA, chiffre d'affaires super-admin) lisent la même source que les listes.
`seedCommerceIfEmpty()` seed clients (FK), ventes, factures et paiements.

### Clients et fournisseurs (Phase 2b-4)

Même motif que 2b-3 : `/clients` et `/fournisseurs` quittent le `mountCrud`
générique de `crud.routes` pour `commerce.routes` + `commerce.repository`.
Défauts de création (`type: 'entreprise'`, `total_achats: 0`) et ordre des
clés reproduits à l'identique dans les deux modes ; `total_achats` (DECIMAL)
relu en nombre, `is_active` en booléen ; champs arbitraires dans `extra JSON`
(migration 007). `seedFournisseursIfEmpty()` complète le seed (les clients
étaient déjà seedés en 2b-3 pour la FK des ventes). Consommateurs migrés :
`/dashboard/metrics`, `/dashboard/top-clients` et les métriques du chat IA.

### État de la migration

1. **Auth et sessions** — persistées en MySQL (`token_hash` SHA-256).
2. **Produits** — CRUD tenant-scopé, catalogue public et vues de stock persistés.
3. **Commandes** — transaction MySQL, idempotence persistante et stock atomique.
4. **Ventes/factures/paiements** — CRUD persisté, résumés et consommateurs
   (dashboard, IA, super-admin) sur la même source, flux PAPI persisté.
5. **Clients/fournisseurs** — CRUD persisté, défauts de création et champs
   arbitraires (`extra`) conservés, classement top-clients sur la source
   persistée.
6. **À poursuivre** — modules RH, comptabilité, livraisons et documents.

### Contrat de sérialisation (important)

Les seeds et le frontend utilisent des **alias** qui ne sont pas stockés en base
(divergence de valeurs évitée). Le repository doit les regénérer :

| Table | Colonnes stockées | Alias à regénérer côté API |
|---|---|---|
| `orders` | `total_ht`, `total_ttc`, `paid_at` | `lignes[]`/`items[]` et `historique[]` = jointures `order_items`/`order_status_history` |
| `order_items` | `product_id`, `montant_total` | `produit_id`, `total`, tenant du produit joint |
| `sales` | `montant_ht`, `tva`, `montant_ttc` | `total`, `total_ttc` = `montant_ttc` ; `lignes` = joints `sale_items` |
| `invoices` | `montant_ht`, `tva`, `montant_ttc`, `montant_paye` | `total_ttc` = `montant_ttc` ; `paiements` = joints `invoice_payments` |
| `payments` | `invoice_id` | `facture_numero` (joint `invoices.numero`) |
| `sales` | `date_sale` | `date` (l'API historique utilise `date`) |
| `vehicules` | `immatriculation`, `capacite_kg` | `plaque_immatriculation`, `capacite_charge` |
| `livraisons` | `adresse`, `date_prevue` | `adresse_livraison`, `date_livraison_prevue` |
| `livraisons` | (table `livraison_suivis`) | `suivis[]` = jointure |
| `itineraires` | `points_intermediaires` (TEXT) | chaîne JSON telle quelle |

Toute nouvelle colonne canonique doit être ajoutée ici.

---

## 3. Erreurs API

| Cas | Code |
|---|---|
| Non authentifié | `401` `{ message }` |
| Non autorisé / tenant | `403` `{ message }` |
| Route inconnue | `404` `{ error: 'NOT_FOUND', message }` |
| Payload invalide | `400` `{ message }` |
| Conflit (doublon) | `409` `{ message }` |
| Erreur serveur | `500` |

**Jamais** de `200` avec un tableau vide pour signaler une erreur.

---

## 4. Tests & CI

```
npm test        # tsx --test server/*.test.ts
npm run lint    # tsc --noEmit
npm run build   # vite build
```

- Tests unitaires : `server/helpers.test.ts` (fonctions pures).
- Tests de routes : `server/app.test.ts` (supertest, sur l'app réelle) —
  ne nécessitent pas MySQL.
- Tests de modules : `server/modules.test.ts` (cycles complets par module),
  `server/business.test.ts` (scope inter-tenants), `server/permissions.test.ts`
  (contrat des gardes) et `server/phase4.test.ts` (gardes de configuration,
  comptes, audit, desk hors-ligne) — le fallback mémoire permet de tourner
  hors MySQL ; les assertions qui interrogent `audit_logs` sont `skipped`
  si la base est injoignable.
- Tests d'intégration : `server/migrations.test.ts`,
  `server/products.repository.test.ts` (produits **et** commandes MySQL) et
  `server/commerce.repository.test.ts` (ventes/factures/paiements et
  clients/fournisseurs MySQL, isolation cross-tenant, flux PAPI) —
  tournent contre une base
  dédiée `allmarket_test`, avec deux garde-fous :
  - le nom de base doit se terminer par `_test`, sinon le test échoue
    (jamais de troncature sur la base de dev) ;
  - si MySQL est injoignable, les tests sont `skipped` au lieu d'échouer,
    donc `npm test` reste vert hors ligne.
  - les tests couvrent le rejeu après reconnexion, les statuts persistants et
    deux commandes concurrentes essayant de réserver le même stock.

### CI

```yaml
services:
  mysql:            # MySQL 8.0 fourni à chaque run
    image: mysql:8.0
    env: { MYSQL_DATABASE: allmarket_test, MYSQL_ROOT_PASSWORD: root }
```

Étapes : `npm ci` → `npm run db:migrate` → lint → test → build.
`package-lock.json` doit être commité pour que `npm ci` fonctionne.

---

## 5. Roadmap

| # | Phase | Statut |
|---|---|---|
| 0 | Filet de sécurité : fallback `404`, tests de routes, CI | ✅ terminée |
| 1 | Découpage de `server.ts` en routes/middleware/services | ✅ terminée (`94f0f7c`) |
| 2 | Persistance MySQL : auth, repositories, modules | 🔄 en cours — sessions, produits (2b-1), commandes (2b-2), ventes/factures/paiements (2b-3) et clients/fournisseurs (2b-4) livrés ; restent les modules RH, comptabilité, livraisons et documents |
| 3 | Paiements réels : webhooks signés, idempotence, conciliation | ⬜ à faire |
| 4 | Permission source unique + audit `audit_logs` | ✅ terminée — gardes `role.*`/`user.*`/`permission.*`, comptes `GET/PUT/DELETE /users/:id`, audit `user/product/role`, desk sync appliquée (`phase4.test.ts`) |
| 5 | Tests d'intégration avec base + CI complète | 🟡 socle fait (base `_test`, CI MySQL, schéma, commande→stock et concurrence) ; restent les scénarios d'intégration des modules suivants |
| 6 | Production : SSL, logs, sauvegardes, secrets | ⬜ à faire |

**Phase 3 dépend de la 2** : un paiement sans base persistante ne peut pas être
concilié.

## 6. Défauts connus

### Fuite inter-tenants — ✅ corrigée et livrée sur `main` (`94f0f7c`)

`mountCrud` (`server/routes/crud.routes.ts`) filtre via `filterByTenant` sur la
liste, le détail, `PUT`/`PATCH` et `DELETE` (l'index est retrouvé par identité
de référence dans le tableau réel, `filterByTenant` renvoyant une copie).
`dashboard.routes.ts` et `ai.routes.ts` scopent toutes leurs lectures d'état
(métriques, top-5, alertes, vues rapides, chat). Les 4 tests `…are scoped…`
de `server/business.test.ts` sont **actifs** (plus de marquage `todo`) et
tournent à chaque CI.

**Vues de stock et agrégats plateforme — ✅ traités** : `/entrepots/stocks` et
`/entrepots/:id/stocks` passent par `listProductsForUser` (scopé tenant depuis
2b-1) et les agrégats plateforme (`/super-admin/*`) sont sous `requireSuperAdmin`.

Déjà propres : `stocks.routes.ts`, `delivery.routes.ts`, `crud.routes.ts`,
`dashboard.routes.ts`, `ai.routes.ts`.

### Phase 4 — ✅ terminée (garde, comptes, audit, desk)

- **Gardes de configuration** : `/roles`, `/roles/presets` (GET/POST/PUT/DELETE)
  et `/permissions` exigent les codes de `shared/permissions` via
  `requireAnyPermission` ; sans cette couche, `mountCrud` laissait tout
  utilisateur authentifié modifier les rôles (auto-attribution de droits).
- **Gestion des comptes** : `GET/PUT/DELETE /users/:id` — le frontend
  (`Users.jsx`) les appelait déjà mais ils renvoyaient 404. Périmètre
  `filterByTenant` (404 cross-tenant, pas 403), `CANNOT_DELETE_SELF` en 400,
  email dupliqué en 409 (`ER_DUP_ENTRY`), DB puis fallback mémoire.
- **Audit** : `writeAuditEvent` branché sur `user.create/update/delete`,
  `product.create/update/delete`, `role.create/update/delete` —
  fire-and-forget (une panne d'`audit_logs` ne fait jamais échouer la mutation),
  lecture via `/super-admin/audit` (déjà sous `requireSuperAdmin`).
- **Desk hors-ligne** : `POST /desk/sync/mutations` applique réellement la file
  (colonnes/filtres/favoris, opérations `upsert`/`delete`, clés
  `tenant:user:kind`) au lieu du stub `{ applied: true }` qui jetait les
  mutations ; conflits renvoyés pour entités/ops inconnues.

**Frontière de vocabulaire permissions** : les codes sont **singuliers** et
viennent de `shared/permissions.js` (`PERMISSION_GROUPS` → `ALL_PERMISSIONS`,
`'*'` et `super_admin.access` exclus) — c'est la source unique, dérivée aussi
par `seedData.ALL_PERMISSIONS`. Les **noms de groupe affichés** dans la matrice
des rôles restent pluriels (`users`, `roles`, `permissions` : noms d'affichage
uniquement, jamais de codes mixtes).
