import crypto from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { getDatabasePool } from '../database';
import type { TenantRecord, UserRecord } from '../seedData';

type UserRow = RowDataPacket & {
  id: number;
  tenant_id: number | null;
  email: string;
  username: string;
  password_hash: string;
  nom: string;
  prenom: string;
  telephone: string;
  role: string;
  permissions: unknown;
  must_change_password: number | boolean;
  is_active: number | boolean;
  created_at: Date | string;
};

function parsePermissions(value: unknown): string[] {
  if (Array.isArray(value)) return value as string[];
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function mapUser(row: UserRow): UserRecord {
  return {
    id: Number(row.id),
    email: row.email,
    username: row.username || row.email,
    password: row.password_hash,
    nom: row.nom,
    prenom: row.prenom,
    telephone: row.telephone,
    role: row.role,
    tenant_id: row.tenant_id == null ? null : Number(row.tenant_id),
    permissions: parsePermissions(row.permissions),
    must_change_password: Boolean(row.must_change_password),
    is_active: Boolean(row.is_active),
    created_at: row.created_at instanceof Date
      ? row.created_at.toISOString()
      : String(row.created_at),
  };
}

export async function findUserByIdentifier(identifier: string): Promise<UserRecord | null> {
  const normalized = identifier.trim().toLowerCase();
  if (!normalized) return null;
  const [rows] = await getDatabasePool().query<UserRow[]>(
    `SELECT * FROM users
     WHERE LOWER(email) = ? OR LOWER(username) = ?
     LIMIT 1`,
    [normalized, normalized]
  );
  return rows.length ? mapUser(rows[0]) : null;
}

export async function findUserById(userId: number): Promise<UserRecord | null> {
  const [rows] = await getDatabasePool().query<UserRow[]>(
    'SELECT * FROM users WHERE id = ? LIMIT 1',
    [userId]
  );
  return rows.length ? mapUser(rows[0]) : null;
}

export async function findTenantById(tenantId: number): Promise<TenantRecord | null> {
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    'SELECT * FROM tenants WHERE id = ? LIMIT 1',
    [tenantId]
  );
  if (!rows.length) return null;
  const row = rows[0];
  return {
    id: Number(row.id),
    nom: row.nom,
    slug: row.slug,
    domaine: row.domaine,
    ville: row.ville,
    telephone: row.telephone,
    email: row.email,
    adresse: row.adresse,
    verifie: Boolean(row.verifie),
    papi_enabled: Boolean(row.papi_enabled),
    created_at: row.created_at instanceof Date
      ? row.created_at.toISOString()
      : String(row.created_at),
  };
}

export async function createTenantAndUser(
  tenant: TenantRecord | null,
  user: UserRecord
): Promise<void> {
  const pool = getDatabasePool();
  await pool.query('START TRANSACTION');
  try {
    if (tenant) {
      await pool.query(
        `INSERT INTO tenants
         (id, nom, slug, domaine, ville, telephone, email, adresse, verifie, papi_enabled, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE nom = VALUES(nom), slug = VALUES(slug)`,
        [
          tenant.id,
          tenant.nom,
          tenant.slug,
          tenant.domaine,
          tenant.ville,
          tenant.telephone,
          tenant.email,
          tenant.adresse,
          tenant.verifie,
          tenant.papi_enabled,
          new Date(tenant.created_at),
        ]
      );
    }
    await pool.query(
      `INSERT INTO users
       (id, tenant_id, email, username, password_hash, nom, prenom, telephone, role,
        permissions, must_change_password, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        user.id,
        user.tenant_id,
        user.email,
        user.username,
        user.password,
        user.nom,
        user.prenom,
        user.telephone,
        user.role,
        JSON.stringify(user.permissions),
        user.must_change_password,
        user.is_active,
        new Date(user.created_at),
      ]
    );
    await pool.query('COMMIT');
  } catch (error) {
    await pool.query('ROLLBACK');
    throw error;
  }
}

export async function updateUserProfile(
  userId: number,
  changes: { nom?: string; prenom?: string; telephone?: string }
): Promise<void> {
  await getDatabasePool().query(
    `UPDATE users
     SET nom = COALESCE(?, nom),
         prenom = COALESCE(?, prenom),
         telephone = COALESCE(?, telephone)
     WHERE id = ?`,
    [
      changes.nom ?? null,
      changes.prenom ?? null,
      changes.telephone ?? null,
      userId,
    ]
  );
}

export async function updateUserPassword(
  userId: number,
  passwordHash: string,
  mustChangePassword = false
): Promise<void> {
  await getDatabasePool().query(
    'UPDATE users SET password_hash = ?, must_change_password = ? WHERE id = ?',
    [passwordHash, mustChangePassword, userId]
  );
}

// Mise à jour complète d'un compte par l'administration (Phase 4). Chaque
// champ est optionnel : une valeur absente laisse la colonne inchangée
// (COALESCE). Le hash n'est recalculé que si un mot de passe est fourni.
export async function updateUserAdmin(
  userId: number,
  changes: {
    email?: string;
    nom?: string;
    prenom?: string;
    telephone?: string;
    role?: string;
    permissions?: string[];
    is_active?: boolean;
    passwordHash?: string;
    mustChangePassword?: boolean;
  }
): Promise<void> {
  await getDatabasePool().query(
    `UPDATE users
        SET email = COALESCE(?, email),
            nom = COALESCE(?, nom),
            prenom = COALESCE(?, prenom),
            telephone = COALESCE(?, telephone),
            role = COALESCE(?, role),
            permissions = COALESCE(?, permissions),
            is_active = COALESCE(?, is_active),
            password_hash = COALESCE(?, password_hash),
            must_change_password = COALESCE(?, must_change_password)
      WHERE id = ?`,
    [
      changes.email ?? null,
      changes.nom ?? null,
      changes.prenom ?? null,
      changes.telephone ?? null,
      changes.role ?? null,
      changes.permissions ? JSON.stringify(changes.permissions) : null,
      changes.is_active ?? null,
      changes.passwordHash ?? null,
      changes.mustChangePassword ?? null,
      userId,
    ]
  );
}

// Suppression d'un compte. Les FK font le reste : les sessions sont
// supprimées en cascade et les lignes d'audit conservent la trace avec
// user_id réinitialisé (ON DELETE SET NULL).
export async function deleteUserById(userId: number): Promise<void> {
  await getDatabasePool().query('DELETE FROM users WHERE id = ?', [userId]);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function createDatabaseSession(
  token: string,
  userId: number,
  expiresAt: Date
): Promise<void> {
  await getDatabasePool().query(
    `INSERT INTO sessions (token_hash, user_id, expires_at)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), expires_at = VALUES(expires_at), last_used_at = NULL`,
    [hashSessionToken(token), userId, expiresAt]
  );
}

export async function findUserBySessionToken(token: string): Promise<UserRecord | null> {
  const [rows] = await getDatabasePool().query<UserRow[]>(
    `SELECT u.*
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
       AND s.expires_at > NOW()
       AND u.is_active = 1
     LIMIT 1`,
    [hashSessionToken(token)]
  );
  if (!rows.length) return null;
  await getDatabasePool().query(
    'UPDATE sessions SET last_used_at = NOW() WHERE token_hash = ?',
    [hashSessionToken(token)]
  );
  return mapUser(rows[0]);
}

export async function deleteDatabaseSession(token: string): Promise<void> {
  await getDatabasePool().query(
    'DELETE FROM sessions WHERE token_hash = ?',
    [hashSessionToken(token)]
  );
}
