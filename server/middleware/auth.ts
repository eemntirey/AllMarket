import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type { UserRecord } from '../seedData';
import { parseCookies } from '../helpers';
import { state } from '../state';
import {
  createDatabaseSession,
  deleteDatabaseSession,
  findUserBySessionToken,
} from '../repositories/auth.repository';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const IDEMPOTENCY_MAX_ENTRIES = 500;
export const IDEMPOTENCY_TTL_MS = 60 * 60 * 1000;

export function pruneCaches(): void {
  const now = Date.now();
  for (const [token, entry] of state.sessions) {
    if (entry.expiresAt <= now) state.sessions.delete(token);
  }
  for (const [key, entry] of state.idempotencyOrders) {
    if (now - entry.createdAt > IDEMPOTENCY_TTL_MS) state.idempotencyOrders.delete(key);
  }
  while (state.idempotencyOrders.size > IDEMPOTENCY_MAX_ENTRIES) {
    const oldestKey = state.idempotencyOrders.keys().next().value;
    if (!oldestKey) break;
    state.idempotencyOrders.delete(oldestKey);
  }
}

setInterval(pruneCaches, 15 * 60 * 1000).unref();

function isSecureRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || proto === 'https';
}

export function getSessionUser(req: Request): UserRecord | null {
  const cookies = parseCookies(req.headers.cookie);
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const token = bearerToken || cookies.erp_access_token;
  if (!token) return null;
  const entry = state.sessions.get(token);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    state.sessions.delete(token);
    return null;
  }
  return state.users.find((user) => user.id === entry.userId && user.is_active) || null;
}

export async function getSessionUserFromDatabase(req: Request): Promise<UserRecord | null> {
  const cookies = parseCookies(req.headers.cookie);
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const token = bearerToken || cookies.erp_access_token;
  if (!token) return null;
  try {
    const databaseUser = await findUserBySessionToken(token);
    if (databaseUser) return databaseUser;
  } catch {
    // Cache mémoire conservé comme fallback.
  }
  return getSessionUser(req);
}

export async function createSession(req: Request, res: Response, userId: number): Promise<string> {
  pruneCaches();
  const token = crypto.randomBytes(32).toString('hex');
  state.sessions.set(token, { userId, expiresAt: Date.now() + SESSION_TTL_MS });
  try {
    await createDatabaseSession(token, userId, new Date(Date.now() + SESSION_TTL_MS));
  } catch {
    // Cache mémoire conservé comme fallback pendant une indisponibilité MySQL.
  }
  const cookieAttrs = isSecureRequest(req)
    ? 'Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=604800'
    : 'Path=/; HttpOnly; SameSite=Lax; Max-Age=604800';
  res.setHeader('Set-Cookie', [
    `erp_access_token=${encodeURIComponent(token)}; ${cookieAttrs}`,
  ]);
  return token;
}

export async function clearSession(req: Request, res: Response): Promise<void> {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.erp_access_token) {
    state.sessions.delete(cookies.erp_access_token);
    await deleteDatabaseSession(cookies.erp_access_token);
  }
  const cookieAttrs = isSecureRequest(req)
    ? 'Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0'
    : 'Path=/; HttpOnly; SameSite=Lax; Max-Age=0';
  res.setHeader('Set-Cookie', [`erp_access_token=; ${cookieAttrs}`]);
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const user = await getSessionUserFromDatabase(req);
  if (!user) return res.status(401).json({ message: 'Authentification requise.' });
  (req as Request & { authUser?: UserRecord }).authUser = user;
  next();
}

export async function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  const user = await getSessionUserFromDatabase(req);
  if (!user) return res.status(401).json({ message: 'Authentification requise.' });
  if ((user.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ message: 'Accès réservé au Super Admin.' });
  }
  (req as Request & { authUser?: UserRecord }).authUser = user;
  next();
}
