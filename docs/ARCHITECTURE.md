# Architecture — SITE Market / ERP Pro

Document de référence pour la consolidation du prototype. **Chaque phase se termine
par un dépôt qui compile, teste et build.** Aucune phase n'ajoute de
fonctionnalité : on consolide.

---

## 1. État actuel

| Élément | Statut |
|---|---|
| `tsc --noEmit` | ✅ vert |
| Tests (`npm test`) | ✅ 26/26 |
| Build (`npm run build`) | ✅ vert |
| CI (`.github/workflows/ci.yml`) | ✅ lint + test + build, **avec service MySQL 8** |
| Fallback API inconnue | ✅ `401` si non authentifié, `404` si authentifié |
| MySQL + migrations | ✅ 3 migrations, 22 tables |
| Tests d'intégration avec base | ✅ 6 tests sur `allmarket_test` (schéma, idempotence, contraintes) |
| Persistance des données | ❌ `state` toujours en mémoire |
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
server/repositories/*.ts   → accès données (auth, seed, product, audit)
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

**22 tables** au total.

Commandes :
```
npm run db:migrate   # applique les migrations non appliquées
npm run db:status    # liste migrations + tables
```

### Ordre de bascule recommandé

1. **Auth → MySQL** : tables `users` / `sessions` déjà prêtes. Remplacer le
   `Map` de sessions par la table `sessions` (`token_hash` = hash du jeton).
   Gain immédiat : invalidation, audit, multi-instance.
2. **CRUD générique → repositories** : `mountCrud(basePath, collectionKey, …)`
   accepte un `repository` en paramètre. `createCrudRepository(table)` génère
   les requêtes SQL.
3. **Commerce** : tables `002` déjà créées.
4. **Modules restants** : une migration par module, dans l'ordre
   livraisons → RH → comptabilité → documents.

### Contrat de sérialisation (important)

Les seeds et le frontend utilisent des **alias** qui ne sont pas stockés en base
(divergence de valeurs évitée). Le repository doit les regénérer :

| Table | Colonnes stockées | Alias à regénérer côté API |
|---|---|---|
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
- Tests d'intégration : `server/migrations.test.ts` — tournent contre une base
  dédiée `allmarket_test`, avec deux garde-fous :
  - le nom de base doit se terminer par `_test`, sinon le test échoue
    (jamais de troncature sur la base de dev) ;
  - si MySQL est injoignable, les tests sont `skipped` au lieu d'échouer,
    donc `npm test` reste vert hors ligne.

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
| 2 | Persistance MySQL : auth, repositories, modules | 🔄 en cours — produits (2b-1) livrés ; reste : auth complète, commandes (2b-2), ventes/factures |
| 3 | Paiements réels : webhooks signés, idempotence, conciliation | ⬜ à faire |
| 4 | Permission source unique + audit `audit_logs` | ⬜ à faire |
| 5 | Tests d'intégration avec base + CI complète | 🟡 socle fait (base `_test`, CI MySQL, schéma) + tests métier API (`server/business.test.ts`) ; restent : commande→stock→audit, concurrence sur le dernier stock |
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

**Seul défaut restant (candidat Phase 4)** — `admin.routes.ts` : vues de stock
et agrégats plateforme lus sans `filterByTenant` ni garde de rôle (décision de
design attendue : filtrer par tenant ou réserver au super-admin).

Déjà propres : `stocks.routes.ts`, `delivery.routes.ts`, `crud.routes.ts`,
`dashboard.routes.ts`, `ai.routes.ts`.

**Dette Phase 4 tracée le 20/12** — endpoints desk absents du serveur
(`GET/POST/DELETE /desk/columns/:module`, routes `/desk/filters/…`,
`POST/DELETE /desk/favorites`, `POST /desk/sync/push`) : le client reçoit des
404 mais replie sur `localStorage` (limitation prototype, pas une fuite).
À implémenter avec les tests dans la Phase 4, avec les stubs existants de
`admin.routes.ts`.
