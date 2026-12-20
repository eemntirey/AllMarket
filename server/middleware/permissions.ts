import type { NextFunction, Request, Response } from 'express';
import type { UserRecord } from '../seedData';
import { ALL_PERMISSIONS, hasAnyPermission } from '../../shared/permissions';

export function requireAnyPermission(...permissions: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = (req as Request & { authUser?: UserRecord }).authUser;
    if (!user) return res.status(401).json({ message: 'Authentification requise.' });
    const unknown = permissions.find((permission) => !ALL_PERMISSIONS.includes(permission));
    if (unknown) {
      return res.status(500).json({
        error: 'PERMISSION_NOT_DECLARED',
        message: `Permission non déclarée: ${unknown}`,
      });
    }
    if (!hasAnyPermission(user, permissions)) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'Permission insuffisante.',
      });
    }
    next();
  };
}
