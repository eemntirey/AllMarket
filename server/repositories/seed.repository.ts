import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { getDatabasePool } from '../database';
import { initialTenants, initialUsers } from '../seedData';

export async function seedAuthenticationData(): Promise<{ tenants: number; users: number }> {
  const pool = getDatabasePool();
  let tenantsAdded = 0;
  let usersAdded = 0;

  for (const tenant of initialTenants) {
    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tenants
       (id, nom, slug, domaine, ville, telephone, email, adresse, verifie, papi_enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         nom = VALUES(nom),
         slug = VALUES(slug),
         domaine = VALUES(domaine),
         ville = VALUES(ville),
         telephone = VALUES(telephone),
         email = VALUES(email),
         adresse = VALUES(adresse),
         verifie = VALUES(verifie),
         papi_enabled = VALUES(papi_enabled)`,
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
    if (result.affectedRows > 0) tenantsAdded += 1;
  }

  for (const user of initialUsers) {
    const [exists] = await pool.query<RowDataPacket[]>(
      'SELECT id FROM users WHERE id = ? OR email = ? LIMIT 1',
      [user.id, user.email]
    );
    if (exists.length) continue;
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
    usersAdded += 1;
  }

  return { tenants: tenantsAdded, users: usersAdded };
}
