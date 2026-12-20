import type { NextFunction, Request, Response } from 'express';
import { isSameOriginRequest } from '../helpers';

export function enforceSameOriginForMutations(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const ok = isSameOriginRequest({
      origin: req.headers.origin,
      host: req.headers.host,
      forwardedHost: String(req.headers['x-forwarded-host'] || ''),
    });
    if (!ok) {
      return res.status(403).json({ message: 'Requête cross-origin refusée.' });
    }
  }
  next();
}
