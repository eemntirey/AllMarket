import express from 'express';
import { checkDatabaseConnection } from './database';

export const app = express();

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'site-market-erp' });
});

app.get('/ready', async (_req, res) => {
  try {
    await checkDatabaseConnection();
    res.json({ status: 'ready', database: 'mysql' });
  } catch (error) {
    res.status(503).json({
      status: 'not_ready',
      database: 'mysql',
      message: error instanceof Error ? error.message : 'Database unavailable',
    });
  }
});
