import type { Response } from 'express';
import { InsufficientStockError, InvalidOrderError } from '../repositories/order.repository';

export function respondWithOrderError(res: Response, error: unknown): void {
  if (error instanceof InvalidOrderError) {
    res.status(400).json({ error: 'INVALID_ORDER', message: error.message });
    return;
  }
  if (error instanceof InsufficientStockError) {
    res.status(409).json({ error: 'INSUFFICIENT_STOCK', message: error.message });
    return;
  }
  console.error('Order repository request failed:', error);
  res.status(503).json({
    error: 'ORDERS_UNAVAILABLE',
    message: 'Les commandes sont temporairement indisponibles.',
  });
}
