import type { Response } from 'express';

// Erreurs des routes ventes/factures/paiements (Phase 2b-3). Une référence
// dupliquée est un conflit métier (409) ; tout le reste — MySQL indisponible
// inclus — répond 503 sans jamais exposer le détail interne.
export function respondWithCommerceError(res: Response, error: unknown): void {
  const databaseError = error as { code?: string };
  if (databaseError?.code === 'ER_DUP_ENTRY') {
    res.status(409).json({
      error: 'DUPLICATE_REFERENCE',
      message: 'Une référence existe déjà pour cet élément.',
    });
    return;
  }
  console.error('Commerce repository request failed:', error);
  res.status(503).json({
    error: 'COMMERCE_UNAVAILABLE',
    message: 'Les données commerciales sont temporairement indisponibles.',
  });
}
