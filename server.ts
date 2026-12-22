import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { app } from './server/app';
import { checkDatabaseConnection, closeDatabase, runMigrations } from './server/database';
import { requireAuth } from './server/middleware/auth';
import { enforceSameOriginForMutations } from './server/middleware/security';
import { authRoutes } from './server/routes/auth.routes';
import { publicRoutes } from './server/routes/public.routes';
import { dashboardRoutes } from './server/routes/dashboard.routes';
import { crudRoutes } from './server/routes/crud.routes';
import { deliveryRoutes } from './server/routes/delivery.routes';
import { businessRoutes } from './server/routes/business.routes';
import { adminRoutes } from './server/routes/admin.routes';
import { aiRoutes } from './server/routes/ai.routes';
import { stocksRoutes } from './server/routes/stocks.routes';
import { seedAuthenticationData } from './server/repositories/seed.repository';
import { seedProductsIfEmpty } from './server/repositories/product.repository';
import { seedOrdersIfEmpty } from './server/repositories/order.repository';
import { seedCommerceIfEmpty } from './server/repositories/commerce.repository';

export { app };

const api = express.Router();

api.use(enforceSameOriginForMutations);
api.use('/auth', authRoutes);
api.use('/public', publicRoutes);
api.use(requireAuth);
api.use('/dashboard', dashboardRoutes);
// Les routes admin explicites (ex. GET /entrepots/stocks) doivent être montées
// avant le CRUD générique, sinon /entrepots/:id les capture.
api.use(adminRoutes);
api.use(crudRoutes);
api.use(deliveryRoutes);
api.use(businessRoutes);
api.use('/ai', aiRoutes);
api.use('/stocks', stocksRoutes);
api.use((_req, res) => {
  res.status(404).json({
    error: 'NOT_FOUND',
    message: `Route API introuvable: ${_req.method} ${_req.originalUrl}`,
  });
});

app.use('/api/v1', api);

async function startServer(): Promise<void> {
  await runMigrations();
  await checkDatabaseConnection();
  await seedAuthenticationData();
  await seedProductsIfEmpty();
  await seedOrdersIfEmpty();
  // Phase 2b-3 : ventes/factures/paiements — après les produits (FK des
  // lignes de vente) et après les migrations (colonnes extra/telephone).
  await seedCommerceIfEmpty();
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDirectory = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDirectory));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDirectory, 'index.html');
      if (fs.existsSync(indexFile)) res.sendFile(indexFile);
      else res.status(404).send('Build not found');
    });
  }

  app.listen(3000, '0.0.0.0', () => {
    console.log('SITE Market / ERP Pro running at http://0.0.0.0:3000');
  });
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await closeDatabase();
    process.exit(0);
  });
}

const isMainModule =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  startServer().catch((error) => {
    console.error('Failed to start server:', error);
    process.exit(1);
  });
}
