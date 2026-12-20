import type { Response } from 'express';

export function respondWithProductError(res: Response, error: unknown): void {
  console.error('Product repository request failed:', error);
  res.status(503).json({
    error: 'PRODUCTS_UNAVAILABLE',
    message: 'Les produits sont temporairement indisponibles.',
  });
}
