import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { getDatabasePool } from '../database';
import { filterByTenant } from '../helpers';
import { initialProducts, type ProductRecord, type UserRecord } from '../seedData';
import { state } from '../state';

interface ProductRow extends RowDataPacket {
  id: number;
  tenant_id: number;
  reference: string;
  nom: string;
  categorie: string;
  categorie_nom: string | null;
  description_courte: string | null;
  description_longue: string | null;
  prix_vente_ht: number | string;
  prix_achat_ht: number | string;
  prix_gros: number | string;
  tva: number | string;
  quantite_stock: number | string;
  seuil_alerte: number | string;
  moq: number | string;
  unite: string | null;
  image_url: string | null;
  badge: string | null;
  note: number | string | null;
  avis: number;
  tiers_prix: unknown;
  fournisseur: unknown;
  visible_catalogue: number | boolean;
  is_active: number | boolean;
  tenant_nom: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

const PRODUCT_COLUMNS = new Map<string, string>([
  ['reference', 'reference'],
  ['nom', 'nom'],
  ['categorie', 'categorie'],
  ['categorie_nom', 'categorie_nom'],
  ['description_courte', 'description_courte'],
  ['description_longue', 'description_longue'],
  ['prix_vente_ht', 'prix_vente_ht'],
  ['prix_achat_ht', 'prix_achat_ht'],
  ['prix_gros', 'prix_gros'],
  ['tva', 'tva'],
  ['quantite_stock', 'quantite_stock'],
  ['seuil_alerte', 'seuil_alerte'],
  ['moq', 'moq'],
  ['unite', 'unite'],
  ['image_url', 'image_url'],
  ['badge', 'badge'],
  ['note', 'note'],
  ['avis', 'avis'],
  ['fournisseur', 'fournisseur'],
  ['visible_catalogue', 'visible_catalogue'],
  ['is_active', 'is_active'],
]);

export function isMysqlPersistenceEnabled(): boolean {
  const configured = process.env.PRODUCTS_STORAGE?.trim().toLowerCase();
  if (configured === 'mysql') return true;
  if (configured === 'memory') return false;
  if (configured) {
    throw new Error('PRODUCTS_STORAGE must be either "mysql" or "memory".');
  }
  return process.env.NODE_ENV === 'production';
}

function parseJson(value: unknown): any {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function toProduct(row: ProductRow): ProductRecord {
  const supplier = parseJson(row.fournisseur);
  const tiers = parseJson(row.tiers_prix);
  return {
    id: Number(row.id),
    tenant_id: Number(row.tenant_id),
    reference: row.reference,
    nom: row.nom,
    categorie: row.categorie,
    categorie_nom: row.categorie_nom || '',
    description_courte: row.description_courte || '',
    description_longue: row.description_longue || '',
    prix_vente_ht: Number(row.prix_vente_ht),
    prix_achat_ht: Number(row.prix_achat_ht),
    prix_gros: Number(row.prix_gros),
    tva: Number(row.tva),
    quantite_stock: Number(row.quantite_stock),
    seuil_alerte: Number(row.seuil_alerte),
    moq: Number(row.moq),
    unite: row.unite || '',
    image_url: row.image_url || '',
    badge: row.badge || '',
    note: Number(row.note || 0),
    avis: Number(row.avis || 0),
    fournisseur: supplier && typeof supplier === 'object'
      ? supplier
      : { nom: row.tenant_nom || '', verified: false, ville: '' },
    paliers: Array.isArray(tiers) ? tiers : [],
    visible_catalogue: Boolean(row.visible_catalogue),
    is_active: Boolean(row.is_active),
    tenant_nom: row.tenant_nom || '',
    created_at: row.created_at instanceof Date
      ? row.created_at.toISOString()
      : String(row.created_at),
  };
}

function sqlValues(product: Partial<ProductRecord>): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [key, column] of PRODUCT_COLUMNS) {
    const value = (product as Record<string, unknown>)[key];
    if (value !== undefined) values[column] = value;
  }
  if (product.paliers !== undefined) values.tiers_prix = JSON.stringify(product.paliers);
  if (product.fournisseur !== undefined) values.fournisseur = JSON.stringify(product.fournisseur);
  return values;
}

async function queryProducts(tenantId?: number): Promise<ProductRecord[]> {
  const where = tenantId === undefined ? '' : 'WHERE p.tenant_id = ?';
  const [rows] = await getDatabasePool().query<ProductRow[]>(
    `SELECT p.*, t.nom AS tenant_nom
       FROM products p
       LEFT JOIN tenants t ON t.id = p.tenant_id
       ${where}
      ORDER BY p.id`,
    tenantId === undefined ? [] : [tenantId]
  );
  return rows.map(toProduct);
}

export async function listProducts(tenantId?: number): Promise<ProductRecord[]> {
  if (isMysqlPersistenceEnabled()) return queryProducts(tenantId);
  return tenantId === undefined
    ? state.products
    : state.products.filter((product) => Number(product.tenant_id) === tenantId);
}

export async function listProductsForUser(user?: UserRecord): Promise<ProductRecord[]> {
  if (isMysqlPersistenceEnabled()) {
    if (user && user.role.toLowerCase() !== 'super_admin' && user.tenant_id != null) {
      return queryProducts(user.tenant_id);
    }
    return queryProducts();
  }
  return filterByTenant(state.products, user) as ProductRecord[];
}

export async function findProduct(id: string | number, tenantId?: number): Promise<ProductRecord | undefined> {
  const products = await listProducts(tenantId);
  return products.find((product) => String(product.id) === String(id));
}

export async function createProduct(
  product: Omit<Partial<ProductRecord>, 'id'> & { tenant_id: number }
): Promise<ProductRecord> {
  if (!isMysqlPersistenceEnabled()) {
    const id = state.products.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
    const created = { ...product, id } as ProductRecord;
    state.products.unshift(created);
    return created;
  }

  const values = sqlValues(product);
  const columns = ['tenant_id', ...Object.keys(values)];
  const params = [product.tenant_id, ...Object.values(values)];
  const placeholders = columns.map(() => '?').join(', ');
  const [result] = await getDatabasePool().query<ResultSetHeader>(
    `INSERT INTO products (${columns.join(', ')}) VALUES (${placeholders})`,
    params
  );
  const created = await findProduct(result.insertId);
  if (!created) throw new Error('Created product could not be reloaded.');
  return created;
}

export async function updateProduct(
  id: string | number,
  tenantId: number | undefined,
  changes: Partial<ProductRecord>
): Promise<ProductRecord | undefined> {
  const existing = await findProduct(id, tenantId);
  if (!existing) return undefined;
  const values = sqlValues(changes);

  if (!isMysqlPersistenceEnabled()) {
    const index = state.products.findIndex((product) => product.id === existing.id);
    state.products[index] = {
      ...existing,
      ...changes,
      updated_at: new Date().toISOString(),
    } as ProductRecord;
    return state.products[index];
  }

  if (Object.keys(values).length > 0) {
    const assignments = Object.keys(values).map((column) => `${column} = ?`).join(', ');
    const tenantClause = tenantId === undefined ? '' : ' AND tenant_id = ?';
    await getDatabasePool().query<ResultSetHeader>(
      `UPDATE products SET ${assignments} WHERE id = ?${tenantClause}`,
      [...Object.values(values), existing.id, ...(tenantId === undefined ? [] : [tenantId])]
    );
  }
  return findProduct(id, tenantId);
}

export async function deleteProduct(
  id: string | number,
  tenantId?: number
): Promise<ProductRecord | undefined> {
  const existing = await findProduct(id, tenantId);
  if (!existing) return undefined;
  if (!isMysqlPersistenceEnabled()) {
    const index = state.products.findIndex((product) => product.id === existing.id);
    state.products.splice(index, 1);
    return existing;
  }
  const tenantClause = tenantId === undefined ? '' : ' AND tenant_id = ?';
  await getDatabasePool().query<ResultSetHeader>(
    `DELETE FROM products WHERE id = ?${tenantClause}`,
    [existing.id, ...(tenantId === undefined ? [] : [tenantId])]
  );
  return existing;
}

export async function lockProductsByIds(
  connection: PoolConnection,
  productIds: number[]
): Promise<ProductRecord[]> {
  if (productIds.length === 0) return [];
  const placeholders = productIds.map(() => '?').join(', ');
  const [rows] = await connection.query<ProductRow[]>(
    `SELECT p.*, t.nom AS tenant_nom
       FROM products p
       LEFT JOIN tenants t ON t.id = p.tenant_id
      WHERE p.id IN (${placeholders})
      ORDER BY p.id
      FOR UPDATE`,
    productIds
  );
  return rows.map(toProduct);
}

export async function seedProductsIfEmpty(): Promise<number> {
  const pool = getDatabasePool();
  const [rows] = await pool.query<Array<RowDataPacket & { total: number }>>(
    'SELECT COUNT(*) AS total FROM products'
  );
  if (Number(rows[0]?.total || 0) > 0) return 0;

  let inserted = 0;
  for (const product of initialProducts) {
    const [result] = await pool.query<ResultSetHeader>(
      `INSERT IGNORE INTO products
       (id, tenant_id, reference, nom, categorie, categorie_nom, description_courte,
        description_longue, prix_vente_ht, prix_achat_ht, prix_gros, tva, quantite_stock,
        seuil_alerte, moq, unite, image_url, badge, note, avis, tiers_prix, fournisseur,
        visible_catalogue, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        product.id,
        product.tenant_id,
        product.reference,
        product.nom,
        product.categorie,
        product.categorie_nom,
        product.description_courte,
        product.description_longue,
        product.prix_vente_ht,
        product.prix_achat_ht,
        product.prix_gros,
        product.tva,
        product.quantite_stock,
        product.seuil_alerte,
        product.moq,
        product.unite,
        product.image_url,
        product.badge,
        product.note,
        product.avis,
        JSON.stringify(product.paliers),
        JSON.stringify(product.fournisseur),
        product.visible_catalogue,
        product.is_active,
        new Date(product.created_at),
      ]
    );
    inserted += result.affectedRows;
  }
  return inserted;
}
