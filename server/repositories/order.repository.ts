import crypto from 'crypto';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { calculateOrderTotals } from '../helpers';
import { getDatabasePool, withDatabaseConnection } from '../database';
import { initialOrders, type ProductRecord, type UserRecord } from '../seedData';
import { state } from '../state';
import {
  isMysqlPersistenceEnabled,
  listProducts,
  lockProductsByIds,
} from './product.repository';

type OrderLineInput = {
  produit_id?: number | string;
  id?: number | string;
  quantite?: number | string;
};

export interface CreateOrderInput {
  idempotencyKey: string | null;
  user: UserRecord | null;
  rawItems: OrderLineInput[];
  client_nom: string;
  client_email: string;
  client_telephone: string;
  adresse_livraison: string;
  ville: string;
  code_postal: string;
  pays: string;
  mode_paiement: string;
  paiement_mode: string;
  paiement_operateur: string | null;
  paiement_telephone: string | null;
}

export class InvalidOrderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidOrderError';
  }
}

export class InsufficientStockError extends Error {
  constructor(readonly productName: string) {
    super(`Stock insuffisant pour ${productName}.`);
    this.name = 'InsufficientStockError';
  }
}

interface OrderRow extends RowDataPacket {
  id: number;
  tenant_id: number | null;
  user_id: number | null;
  reference: string;
  client_nom: string;
  client_email: string | null;
  client_telephone: string | null;
  adresse_livraison: string | null;
  ville: string | null;
  code_postal: string | null;
  pays: string;
  mode_paiement: string;
  paiement_mode: string;
  paiement_operateur: string | null;
  paiement_telephone: string | null;
  paiement_statut: string;
  paiement_reference: string | null;
  statut: string;
  montant_total: number | string;
  total_ht: number | string;
  total_ttc: number | string;
  paid_at: Date | string | null;
  created_at: Date | string;
  tenant_nom: string | null;
}

function toIso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function normalizeOrder(row: OrderRow, items: Record<string, any>[], history: Record<string, any>[]) {
  return {
    id: Number(row.id),
    tenant_id: row.tenant_id === null ? null : Number(row.tenant_id),
    tenant_nom: row.tenant_nom || '',
    user_id: row.user_id === null ? null : Number(row.user_id),
    reference: row.reference,
    client_nom: row.client_nom,
    client_email: row.client_email || '',
    client_telephone: row.client_telephone || '',
    adresse_livraison: row.adresse_livraison || '',
    ville: row.ville || '',
    code_postal: row.code_postal || '',
    pays: row.pays,
    mode_paiement: row.mode_paiement,
    paiement_mode: row.paiement_mode,
    paiement_operateur: row.paiement_operateur,
    paiement_telephone: row.paiement_telephone,
    paiement_statut: row.paiement_statut,
    paiement_reference: row.paiement_reference,
    statut: row.statut,
    montant_total: Number(row.montant_total),
    total_ht: Number(row.total_ht),
    total_ttc: Number(row.total_ttc),
    paid_at: toIso(row.paid_at),
    lignes: items,
    items,
    historique: history,
    created_at: toIso(row.created_at),
  };
}

async function loadOrderById(connection: PoolConnection, id: number): Promise<Record<string, any> | undefined> {
  const [rows] = await connection.query<OrderRow[]>(
    `SELECT o.*, t.nom AS tenant_nom
       FROM orders o
       LEFT JOIN tenants t ON t.id = o.tenant_id
      WHERE o.id = ?
      LIMIT 1`,
    [id]
  );
  const row = rows[0];
  if (!row) return undefined;

  const [itemRows] = await connection.query<Array<RowDataPacket & Record<string, any>>>(
    `SELECT oi.product_id, oi.reference, oi.nom, oi.quantite, oi.prix_unitaire,
            oi.montant_total AS total, p.tenant_id, t.nom AS tenant_nom
       FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id
       LEFT JOIN tenants t ON t.id = p.tenant_id
      WHERE oi.order_id = ?
      ORDER BY oi.id`,
    [id]
  );
  const items = itemRows.map((item) => ({
    produit_id: item.product_id === null ? 0 : Number(item.product_id),
    reference: item.reference || '',
    nom: item.nom,
    quantite: Number(item.quantite),
    prix_unitaire: Number(item.prix_unitaire),
    total: Number(item.total),
    tenant_id: item.tenant_id === null ? null : Number(item.tenant_id),
    tenant_nom: item.tenant_nom || '',
  }));
  const [historyRows] = await connection.query<Array<RowDataPacket & Record<string, any>>>(
    `SELECT statut, commentaire, created_at
       FROM order_status_history
      WHERE order_id = ?
      ORDER BY id`,
    [id]
  );
  const history = historyRows.map((event) => ({
    statut: event.statut,
    commentaire: event.commentaire,
    date: toIso(event.created_at),
  }));
  return normalizeOrder(row, items, history);
}

async function loadOrderByIdempotencyKey(
  connection: PoolConnection,
  key: string,
  lock = false
): Promise<Record<string, any> | undefined> {
  const [rows] = await connection.query<Array<RowDataPacket & { id: number }>>(
    `SELECT id FROM orders WHERE idempotency_key = ? LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [key]
  );
  return rows[0] ? loadOrderById(connection, Number(rows[0].id)) : undefined;
}

function orderPayload(order: Record<string, any>) {
  return { ...order, commande: order };
}

function idempotencyLockName(key: string): string {
  return crypto.createHash('sha256').update(key).digest('hex');
}

function validatedProductIds(items: OrderLineInput[]): number[] {
  const ids = new Set<number>();
  for (const item of items) {
    if (!item || typeof item !== 'object') {
      throw new InvalidOrderError('Un produit ou une quantité est invalide.');
    }
    const rawId = item.produit_id ?? item.id;
    const id = Number(rawId);
    const quantity = item.quantite === undefined ? 1 : Number(item.quantite);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(quantity) || quantity <= 0) {
      throw new InvalidOrderError('Un produit ou une quantité est invalide.');
    }
    ids.add(id);
  }
  return [...ids].sort((a, b) => a - b);
}

function aggregateQuantities(items: OrderLineInput[]): Map<number, number> {
  const quantities = new Map<number, number>();
  for (const item of items) {
    const id = Number(item.produit_id ?? item.id);
    quantities.set(id, (quantities.get(id) || 0) + (item.quantite === undefined ? 1 : Number(item.quantite)));
  }
  return quantities;
}

function calculateTotals(items: OrderLineInput[], catalog: ProductRecord[]) {
  return calculateOrderTotals(
    items.map((item) => ({
      ...item,
      quantite: item.quantite === undefined ? undefined : Number(item.quantite),
    })),
    catalog
  );
}

function buildHistory(status: string, comment: string, date = new Date().toISOString()) {
  return [{ statut: status, date, commentaire: comment }];
}

async function createMemoryOrder(input: CreateOrderInput): Promise<{ payload: Record<string, any>; replayed: boolean }> {
  if (input.idempotencyKey) {
    const cached = state.idempotencyOrders.get(input.idempotencyKey);
    if (cached && Date.now() - cached.createdAt <= 60 * 60 * 1000) {
      return { payload: cached.payload, replayed: true };
    }
    if (cached) state.idempotencyOrders.delete(input.idempotencyKey);
  }

  const ids = validatedProductIds(input.rawItems);
  const catalog = state.products.filter((product) => ids.includes(Number(product.id)));
  if (
    catalog.length !== ids.length ||
    catalog.some((product) => !product.is_active || !product.visible_catalogue)
  ) {
    throw new InvalidOrderError('Un produit du panier est indisponible.');
  }
  const { lines, total } = calculateTotals(input.rawItems, catalog);
  const quantities = aggregateQuantities(input.rawItems);
  for (const [id, quantity] of quantities) {
    const product = catalog.find((item) => Number(item.id) === id)!;
    if (Number(product.quantite_stock) < quantity) throw new InsufficientStockError(product.nom);
  }

  const now = new Date().toISOString();
  for (const [id, quantity] of quantities) {
    const product = catalog.find((item) => Number(item.id) === id)!;
    product.quantite_stock = Number(product.quantite_stock) - quantity;
  }
  const id = state.orders.reduce((max, order) => Math.max(max, Number(order.id) || 0), 0) + 1;
  const reference = `CMD-${new Date().getFullYear()}-${String(id).padStart(6, '0')}`;
  const order = {
    id,
    reference,
    client_nom: input.client_nom,
    client_email: input.client_email,
    client_telephone: input.client_telephone,
    adresse_livraison: input.adresse_livraison,
    ville: input.ville,
    code_postal: input.code_postal,
    pays: input.pays,
    mode_paiement: input.mode_paiement,
    paiement_mode: input.paiement_mode,
    paiement_operateur: input.paiement_operateur,
    paiement_telephone: input.paiement_telephone,
    paiement_statut: input.paiement_mode === 'online' ? 'en_attente' : 'a_la_livraison',
    paiement_reference: null,
    tenant_id: lines[0]?.tenant_id ?? 1,
    tenant_nom: lines[0]?.tenant_nom ?? 'MIHAJA Distribution SARL',
    user_id: input.user?.id ?? null,
    statut: 'en_attente',
    montant_total: total,
    total_ht: total,
    total_ttc: total,
    lignes: lines,
    items: lines,
    historique: buildHistory(
      'en_attente',
      input.paiement_mode === 'online'
        ? `Commande enregistrée — paiement en ligne (${input.paiement_operateur}) en attente.`
        : 'Commande enregistrée — paiement à la livraison.',
      now
    ),
    created_at: now,
  };
  state.orders.unshift(order);
  const payload = orderPayload(order);
  if (input.idempotencyKey) {
    state.idempotencyOrders.set(input.idempotencyKey, { payload, createdAt: Date.now() });
  }
  return { payload, replayed: false };
}

export async function createOrder(
  input: CreateOrderInput
): Promise<{ payload: Record<string, any>; replayed: boolean }> {
  if (!isMysqlPersistenceEnabled()) return createMemoryOrder(input);

  const productIds = validatedProductIds(input.rawItems);
  try {
    return await withDatabaseConnection(async (connection) => {
      const lockName = input.idempotencyKey
        ? idempotencyLockName(input.idempotencyKey)
        : null;
      let lockAcquired = false;
      let transactionStarted = false;
      try {
        if (lockName) {
          const [locks] = await connection.query<Array<RowDataPacket & { acquired: number | null }>>(
            'SELECT GET_LOCK(?, 10) AS acquired',
            [lockName]
          );
          if (Number(locks[0]?.acquired) !== 1) {
            throw new Error('Could not acquire the order idempotency lock.');
          }
          lockAcquired = true;
        }

        await connection.beginTransaction();
        transactionStarted = true;
        if (input.idempotencyKey) {
          const previous = await loadOrderByIdempotencyKey(connection, input.idempotencyKey);
          if (previous) {
            await connection.commit();
            transactionStarted = false;
            return { payload: orderPayload(previous), replayed: true };
          }
        }

        const catalog = await lockProductsByIds(connection, productIds);
        if (input.idempotencyKey) {
          const previous = await loadOrderByIdempotencyKey(connection, input.idempotencyKey, true);
          if (previous) {
            await connection.commit();
            transactionStarted = false;
            return { payload: orderPayload(previous), replayed: true };
          }
        }
        if (
          catalog.length !== productIds.length ||
          catalog.some((product) => !product.is_active || !product.visible_catalogue)
        ) {
          throw new InvalidOrderError('Un produit du panier est indisponible.');
        }
        const { lines, total } = calculateTotals(input.rawItems, catalog);
        const quantities = aggregateQuantities(input.rawItems);
        for (const [id, quantity] of quantities) {
          const product = catalog.find((item) => Number(item.id) === id)!;
          const [result] = await connection.query<ResultSetHeader>(
            `UPDATE products
                SET quantite_stock = quantite_stock - ?
              WHERE id = ? AND quantite_stock >= ?`,
            [quantity, id, quantity]
          );
          if (result.affectedRows !== 1) throw new InsufficientStockError(product.nom);
        }

        const firstLine = lines[0];
        const now = new Date();
        const placeholderReference = `TMP-${crypto.randomUUID()}`;
        const [inserted] = await connection.query<ResultSetHeader>(
          `INSERT INTO orders
           (tenant_id, user_id, reference, client_nom, client_email, client_telephone,
            adresse_livraison, ville, code_postal, pays, mode_paiement, paiement_mode,
            paiement_operateur, paiement_telephone, paiement_statut, statut,
            montant_total, total_ht, total_ttc, idempotency_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            firstLine?.tenant_id ?? 1,
            input.user?.id ?? null,
            placeholderReference,
            input.client_nom.slice(0, 190),
            input.client_email.slice(0, 190) || null,
            input.client_telephone.slice(0, 50) || null,
            input.adresse_livraison.slice(0, 255) || null,
            input.ville.slice(0, 190) || null,
            input.code_postal.slice(0, 20) || null,
            input.pays.slice(0, 100),
            input.mode_paiement.slice(0, 30),
            input.paiement_mode.slice(0, 30),
            input.paiement_operateur?.slice(0, 50) || null,
            input.paiement_telephone?.slice(0, 50) || null,
            input.paiement_mode === 'online' ? 'en_attente' : 'a_la_livraison',
            'en_attente',
            total,
            total,
            total,
            input.idempotencyKey,
          ]
        );
        const orderId = Number(inserted.insertId);
        const reference = `CMD-${now.getFullYear()}-${String(orderId).padStart(6, '0')}`;
        await connection.query('UPDATE orders SET reference = ? WHERE id = ?', [reference, orderId]);

        for (const line of lines) {
          const product = catalog.find((item) => item.id === line.produit_id)!;
          await connection.query(
            `INSERT INTO order_items
             (order_id, product_id, reference, nom, quantite, prix_unitaire, montant_total)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [orderId, product.id, product.reference, line.nom, line.quantite, line.prix_unitaire, line.total]
          );
        }
        const initialComment = input.paiement_mode === 'online'
          ? `Commande enregistrée — paiement en ligne (${input.paiement_operateur}) en attente.`
          : 'Commande enregistrée — paiement à la livraison.';
        await connection.query(
          `INSERT INTO order_status_history (order_id, statut, commentaire)
           VALUES (?, ?, ?)`,
          [orderId, 'en_attente', initialComment]
        );

        const order = await loadOrderById(connection, orderId);
        if (!order) throw new Error('Created order could not be reloaded.');
        await connection.commit();
        transactionStarted = false;
        return { payload: orderPayload(order), replayed: false };
      } catch (error) {
        if (transactionStarted) await connection.rollback();
        throw error;
      } finally {
        if (lockAcquired && lockName) {
          await connection.query('SELECT RELEASE_LOCK(?)', [lockName]);
        }
      }
    });
  } catch (error) {
    const databaseError = error as { code?: string; errno?: number };
    const idempotencyRace = databaseError.code === 'ER_DUP_ENTRY' ||
      databaseError.code === 'ER_LOCK_DEADLOCK' ||
      databaseError.code === 'ER_LOCK_WAIT_TIMEOUT' ||
      databaseError.errno === 1213 ||
      databaseError.errno === 1205;
    if (idempotencyRace && input.idempotencyKey) {
      const previous = await getOrderByIdempotencyKey(input.idempotencyKey);
      if (previous) return { payload: orderPayload(previous), replayed: true };
    }
    throw error;
  }
}

export async function getOrderByIdempotencyKey(key: string): Promise<Record<string, any> | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    const entry = state.idempotencyOrders.get(key);
    return entry && Date.now() - entry.createdAt <= 60 * 60 * 1000
      ? entry.payload.commande
      : undefined;
  }
  return withDatabaseConnection((connection) => loadOrderByIdempotencyKey(connection, key));
}

export async function getOrderByReference(reference: string): Promise<Record<string, any> | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    return state.orders.find(
      (order) => String(order.reference).toUpperCase() === reference.toUpperCase()
    );
  }
  return withDatabaseConnection(async (connection) => {
    const [rows] = await connection.query<Array<RowDataPacket & { id: number }>>(
      'SELECT id FROM orders WHERE UPPER(reference) = ? LIMIT 1',
      [reference.toUpperCase()]
    );
    return rows[0] ? loadOrderById(connection, Number(rows[0].id)) : undefined;
  });
}

export async function listOrdersForUser(user: UserRecord): Promise<Record<string, any>[]> {
  if (!isMysqlPersistenceEnabled()) {
    return state.orders.filter(
      (order) => Number(order.user_id) === user.id || order.client_email === user.email
    );
  }
  return withDatabaseConnection(async (connection) => {
    const [rows] = await connection.query<Array<RowDataPacket & { id: number }>>(
      'SELECT id FROM orders WHERE user_id = ? OR client_email = ? ORDER BY created_at DESC',
      [user.id, user.email]
    );
    const orders = await Promise.all(rows.map((row) => loadOrderById(connection, Number(row.id))));
    return orders.filter((order): order is Record<string, any> => Boolean(order));
  });
}

export async function countOrders(): Promise<number> {
  if (!isMysqlPersistenceEnabled()) return state.orders.length;
  const [rows] = await getDatabasePool().query<Array<RowDataPacket & { total: number }>>(
    'SELECT COUNT(*) AS total FROM orders'
  );
  return Number(rows[0]?.total || 0);
}

export async function updateOrderPaymentDetails(
  reference: string,
  details: {
    mode_paiement: string;
    paiement_mode: string;
    paiement_operateur: string;
    paiement_telephone: string | null;
    paiement_reference: string;
  }
): Promise<Record<string, any> | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    const order = await getOrderByReference(reference);
    if (!order) return undefined;
    Object.assign(order, details);
    if (order.paiement_statut !== 'paye') order.paiement_statut = 'en_attente';
    return order;
  }
  return withDatabaseConnection(async (connection) => {
    await connection.beginTransaction();
    try {
      const [rows] = await connection.query<Array<RowDataPacket & { id: number }>>(
        'SELECT id FROM orders WHERE UPPER(reference) = ? LIMIT 1 FOR UPDATE',
        [reference.toUpperCase()]
      );
      if (!rows[0]) {
        await connection.commit();
        return undefined;
      }
      await connection.query(
        `UPDATE orders
            SET mode_paiement = ?, paiement_mode = ?, paiement_operateur = ?,
                paiement_telephone = ?, paiement_reference = ?,
                paiement_statut = IF(paiement_statut = 'paye', paiement_statut, 'en_attente')
          WHERE id = ?`,
        [
          details.mode_paiement,
          details.paiement_mode,
          details.paiement_operateur,
          details.paiement_telephone,
          details.paiement_reference,
          rows[0].id,
        ]
      );
      const order = await loadOrderById(connection, Number(rows[0].id));
      await connection.commit();
      return order;
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  });
}

export async function confirmOrderPayment(
  reference: string
): Promise<{ order: Record<string, any>; newlyConfirmed: boolean } | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    const order = await getOrderByReference(reference);
    if (!order) return undefined;
    if (order.paiement_statut === 'paye' || order.statut === 'confirmee' || order.statut === 'payee') {
      return { order, newlyConfirmed: false };
    }
    const now = new Date().toISOString();
    order.paiement_statut = 'paye';
    order.statut = 'confirmee';
    order.paid_at = now;
    order.historique ||= [];
    order.historique.push({
      statut: 'confirmee',
      date: now,
      commentaire: `Paiement confirmé (${order.paiement_operateur || order.mode_paiement || 'EN LIGNE'}) — réf. ${order.paiement_reference || order.reference}.`,
    });
    return { order, newlyConfirmed: true };
  }

  return withDatabaseConnection(async (connection) => {
    await connection.beginTransaction();
    try {
      const [rows] = await connection.query<Array<RowDataPacket & { id: number; paiement_statut: string; statut: string }>>(
        'SELECT id, paiement_statut, statut FROM orders WHERE UPPER(reference) = ? LIMIT 1 FOR UPDATE',
        [reference.toUpperCase()]
      );
      if (!rows[0]) {
        await connection.commit();
        return undefined;
      }
      const orderId = Number(rows[0].id);
      const alreadyPaid = rows[0].paiement_statut === 'paye' ||
        rows[0].statut === 'confirmee' || rows[0].statut === 'payee';
      if (!alreadyPaid) {
        const [updated] = await connection.query<ResultSetHeader>(
          `UPDATE orders
              SET paiement_statut = 'paye', statut = 'confirmee', paid_at = CURRENT_TIMESTAMP
            WHERE id = ?`,
          [orderId]
        );
        if (updated.affectedRows) {
          const [current] = await connection.query<Array<RowDataPacket & {
            paiement_operateur: string | null;
            mode_paiement: string;
            paiement_reference: string | null;
            reference: string;
          }>>(
            'SELECT paiement_operateur, mode_paiement, paiement_reference, reference FROM orders WHERE id = ?',
            [orderId]
          );
          await connection.query(
            `INSERT INTO order_status_history (order_id, statut, commentaire)
             VALUES (?, ?, ?)`,
            [
              orderId,
              'confirmee',
              `Paiement confirmé (${current[0].paiement_operateur || current[0].mode_paiement || 'EN LIGNE'}) — réf. ${current[0].paiement_reference || current[0].reference}.`,
            ]
          );
        }
      }
      const order = await loadOrderById(connection, orderId);
      await connection.commit();
      return order ? { order, newlyConfirmed: !alreadyPaid } : undefined;
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  });
}

export async function seedOrdersIfEmpty(): Promise<number> {
  const pool = getDatabasePool();
  const [rows] = await pool.query<Array<RowDataPacket & { total: number }>>(
    'SELECT COUNT(*) AS total FROM orders'
  );
  if (Number(rows[0]?.total || 0) > 0) return 0;
  const catalog = await listProducts();

  return withDatabaseConnection(async (connection) => {
    let inserted = 0;
    for (const order of initialOrders) {
      await connection.beginTransaction();
      try {
        await connection.query(
          `INSERT IGNORE INTO orders
           (id, tenant_id, user_id, reference, client_nom, client_email, client_telephone,
            adresse_livraison, ville, pays, mode_paiement, paiement_mode, paiement_statut,
            statut, montant_total, total_ht, total_ttc, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            order.id,
            order.tenant_id,
            order.user_id,
            order.reference,
            order.client_nom,
            order.client_email,
            order.client_telephone,
            order.adresse_livraison,
            order.ville,
            'Madagascar',
            order.mode_paiement,
            order.mode_paiement === 'livraison' ? 'delivery' : 'online',
            order.statut === 'confirmee' || order.statut === 'payee' ? 'paye' : 'en_attente',
            order.statut,
            order.montant_total,
            order.montant_total,
            order.montant_total,
            new Date(order.created_at),
          ]
        );
        for (const line of order.lignes || []) {
          const product = catalog.find((item) => item.id === Number(line.produit_id));
          await connection.query(
            `INSERT INTO order_items
             (order_id, product_id, reference, nom, quantite, prix_unitaire, montant_total)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              order.id,
              product?.id ?? null,
              product?.reference ?? null,
              line.nom,
              line.quantite,
              line.prix_unitaire,
              line.total ?? Number(line.quantite) * Number(line.prix_unitaire),
            ]
          );
        }
        for (const event of order.historique || []) {
          await connection.query(
            `INSERT INTO order_status_history (order_id, statut, commentaire, created_at)
             VALUES (?, ?, ?, ?)`,
            [order.id, event.statut, event.commentaire, new Date(event.date)]
          );
        }
        await connection.commit();
        inserted += 1;
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    }
    return inserted;
  });
}
