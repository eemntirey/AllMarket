import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { getDatabasePool } from '../database';
import { filterByTenant } from '../helpers';
import type { UserRecord } from '../seedData';
import { initialClients, initialFournisseurs, initialInvoices, initialPayments, initialSales } from '../seedData';
import { state } from '../state';
import { isMysqlPersistenceEnabled } from './product.repository';

// ---------------------------------------------------------------------------
// Phase 2b-3/2b-4 — persistance MySQL des ventes, factures, paiements,
// clients et fournisseurs.
//
// Même motif que product.repository / order.repository : MySQL est la source
// de vérité quand PRODUCTS_STORAGE='mysql' (production), l'état mémoire reste
// le repli (tests hors ligne, dev sans base). Les formes de réponse restent
// identiques dans les deux modes — alias calculés (total, total_ttc, date),
// lignes/paiements embarqués, champs arbitraires conservés dans `extra`.
// ---------------------------------------------------------------------------

// Un enregistrement métier complet porte toujours un id (index signature
// pour le reste) : les résumés et le dashboard consomment { id, montant_ttc… }.
export type CommerceRecord = { id: number; [key: string]: any };

const SALE_COLUMNS = new Set([
  'numero',
  'reference',
  'client_id',
  'client_nom',
  'date',
  'montant_ht',
  'tva',
  'montant_ttc',
  'statut',
  'mode_paiement',
]);
const SALE_ALIASES: Record<string, string> = { total: 'montant_ttc', total_ttc: 'montant_ttc' };
const SALE_DATE_COLUMNS = new Set(['date_sale']);

const INVOICE_COLUMNS = new Set([
  'numero',
  'client_id',
  'client_nom',
  'date_emission',
  'date_echeance',
  'montant_ht',
  'tva',
  'montant_ttc',
  'montant_paye',
  'statut',
]);
const INVOICE_ALIASES: Record<string, string> = { total: 'montant_ttc', total_ttc: 'montant_ttc' };
const INVOICE_DATE_COLUMNS = new Set(['date_emission', 'date_echeance']);

const PAYMENT_COLUMNS = new Set([
  'reference',
  'invoice_id',
  'facture_numero',
  'client_nom',
  'montant',
  'mode_paiement',
  'date_paiement',
  'statut',
  'telephone',
  'order_reference',
]);
const PAYMENT_ALIASES: Record<string, string> = {
  facture_id: 'invoice_id',
  facture_reference: 'order_reference',
  date: 'date_paiement',
  date_paiement: 'date_paiement',
};
const PAYMENT_DATE_COLUMNS = new Set(['date_paiement']);

function nextId(list: Array<{ id?: number }>): number {
  return list.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
}

function pad(numero: number): string {
  return String(numero).padStart(3, '0');
}

function parseExtra(value: unknown): Record<string, any> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as CommerceRecord;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function isoDate(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function dateOnly(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function toNumber(value: unknown): number {
  return Number(value || 0);
}

// Périmètre tenant reproduisant filterByTenant : super_admin voit tout, un
// utilisateur sans tenant voit tout, sinon tenant nul ou correspondant — et
// sans utilisateur, aucune ligne.
function scopeConditions(user?: UserRecord): { conds: string[]; params: unknown[] } {
  if (!user) return { conds: ['1 = 0'], params: [] };
  if ((user.role || '').toLowerCase() === 'super_admin') return { conds: [], params: [] };
  if (user.tenant_id == null) return { conds: [], params: [] };
  return { conds: ['(tenant_id IS NULL OR tenant_id = ?)'], params: [user.tenant_id] };
}

async function maxNumericId(table: 'sales' | 'invoices' | 'payments'): Promise<number> {
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(id), 0) AS max_id FROM ${table}`
  );
  return Number(rows[0]?.max_id || 0);
}

type SplitChanges = { values: Record<string, any>; extra: Record<string, any>; children: Record<string, any> };

// Sépare un payload CRUD en colonnes connues, alias calculés, enfants
// (lignes/paiements) et champ `extra` — un champ inconnu doit être conservé
// et réaffiché, pas perdu (contrat du PATCH générique : { commentaire }).
function splitChanges(
  changes: Record<string, any>,
  columns: Set<string>,
  aliases: Record<string, string>,
  childKeys: string[]
): SplitChanges {
  const values: Record<string, any> = {};
  const extra: Record<string, any> = {};
  const children: Record<string, any> = {};
  for (const [key, value] of Object.entries(changes)) {
    if (key === 'updated_at') continue; // colonne ON UPDATE CURRENT_TIMESTAMP
    if (childKeys.includes(key)) {
      children[key] = value;
      continue;
    }
    const column = columns.has(key) ? key : aliases[key];
    if (column) {
      const isAlias = !columns.has(key);
      if (!isAlias || values[column] === undefined) values[column] = value;
      continue;
    }
    extra[key] = value;
  }
  return { values, extra, children };
}

function normalizeValue(column: string, value: unknown, dateColumns: Set<string>): unknown {
  if (!dateColumns.has(column)) return value;
  return value == null ? null : dateOnly(value);
}

async function buildUpdate(
  table: 'sales' | 'invoices' | 'payments' | 'clients' | 'fournisseurs',
  id: number,
  values: Record<string, any>,
  extra: Record<string, any>,
  dateColumns: Set<string>
): Promise<void> {
  const assignments: string[] = [];
  const params: unknown[] = [];
  for (const [column, value] of Object.entries(values)) {
    assignments.push(`${column} = ?`);
    params.push(normalizeValue(column, value, dateColumns));
  }
  assignments.push('extra = ?');
  params.push(Object.keys(extra).length ? JSON.stringify(extra) : null);
  await getDatabasePool().query<ResultSetHeader>(
    `UPDATE ${table} SET ${assignments.join(', ')} WHERE id = ?`,
    [...params, id]
  );
}

// ---------------------------------------------------------------------------
// Ventes (sales + sale_items)
// ---------------------------------------------------------------------------

async function loadSaleLignes(saleIds: number[]): Promise<Map<number, Array<Record<string, any>>>> {
  const map = new Map<number, Array<Record<string, any>>>();
  if (!saleIds.length) return map;
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM sale_items WHERE sale_id IN (${saleIds.map(() => '?').join(', ')}) ORDER BY id`,
    saleIds
  );
  for (const row of rows) {
    const saleId = toNumber(row.sale_id);
    const list = map.get(saleId) ?? [];
    list.push({
      produit_id: row.product_id == null ? null : toNumber(row.product_id),
      produit_nom: row.produit_nom ?? '',
      quantite: toNumber(row.quantite),
      prix_unitaire: toNumber(row.prix_unitaire),
      montant_total: toNumber(row.montant_total),
    });
    map.set(saleId, list);
  }
  return map;
}

function serializeSale(row: Record<string, any>, lignes: Array<Record<string, any>>): CommerceRecord {
  const montantTtc = toNumber(row.montant_ttc);
  return {
    id: toNumber(row.id),
    numero: row.numero ?? '',
    reference: row.reference ?? row.numero ?? '',
    client_id: row.client_id == null ? null : toNumber(row.client_id),
    client_nom: row.client_nom ?? '',
    date: dateOnly(row.date_sale ?? row.date),
    montant_ht: toNumber(row.montant_ht),
    tva: toNumber(row.tva),
    montant_ttc: montantTtc,
    total_ttc: montantTtc,
    total: montantTtc,
    statut: row.statut ?? 'en_attente',
    mode_paiement: row.mode_paiement ?? null,
    lignes,
    tenant_id: toNumber(row.tenant_id),
    created_at: isoDate(row.created_at),
    updated_at: isoDate(row.updated_at),
    ...parseExtra(row.extra),
  };
}

async function findSale(id: number): Promise<CommerceRecord | undefined> {
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    'SELECT * FROM sales WHERE id = ?',
    [id]
  );
  if (!rows.length) return undefined;
  const lignes = await loadSaleLignes([id]);
  return serializeSale(rows[0], lignes.get(id) ?? []);
}

async function insertSaleLines(saleId: number, lignes: unknown[]): Promise<void> {
  for (const raw of lignes) {
    const ligne = (raw ?? {}) as Record<string, any>;
    const quantite = toNumber(ligne.quantite);
    const prixUnitaire = toNumber(ligne.prix_unitaire);
    await getDatabasePool().query<ResultSetHeader>(
      `INSERT INTO sale_items (sale_id, product_id, produit_nom, quantite, prix_unitaire, montant_total)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        saleId,
        ligne.produit_id ?? null,
        String(ligne.produit_nom ?? ''),
        quantite,
        prixUnitaire,
        ligne.montant_total ?? quantite * prixUnitaire,
      ]
    );
  }
}

export async function listSalesForUser(user?: UserRecord): Promise<CommerceRecord[]> {
  if (!isMysqlPersistenceEnabled()) {
    return filterByTenant(state.sales as CommerceRecord[], user);
  }
  const { conds, params } = scopeConditions(user);
  const where = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM sales${where} ORDER BY id DESC`,
    params
  );
  const lignes = await loadSaleLignes(rows.map((row) => toNumber(row.id)));
  return rows.map((row) => serializeSale(row, lignes.get(toNumber(row.id)) ?? []));
}

export async function createSale(
  user: UserRecord | undefined,
  body: Record<string, any>
): Promise<CommerceRecord> {
  if (!isMysqlPersistenceEnabled()) {
    const created: CommerceRecord = {
      numero: `VTE-2026-${pad(state.sales.length + 1)}`,
      date: new Date().toISOString(),
      statut: 'payee',
      tenant_id: 1,
      ...body,
      id: nextId(state.sales),
      ...(user?.tenant_id ? { tenant_id: user.tenant_id } : {}),
      created_at: new Date().toISOString(),
    };
    state.sales.unshift(created);
    return created;
  }

  const numero = String(body.numero || `VTE-2026-${pad((await maxNumericId('sales')) + 1)}`);
  const { values, extra, children } = splitChanges(body, SALE_COLUMNS, SALE_ALIASES, ['lignes']);
  const [result] = await getDatabasePool().query<ResultSetHeader>(
    `INSERT INTO sales
      (tenant_id, numero, reference, client_id, client_nom, date_sale,
       montant_ht, tva, montant_ttc, statut, mode_paiement, extra, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      user?.tenant_id ? user.tenant_id : 1,
      numero,
      String(values.reference ?? numero),
      values.client_id ?? null,
      String(values.client_nom ?? ''),
      dateOnly(values.date ?? new Date().toISOString()),
      values.montant_ht ?? 0,
      values.tva ?? 0,
      values.montant_ttc ?? 0,
      String(values.statut ?? 'payee'),
      values.mode_paiement ?? null,
      Object.keys(extra).length ? JSON.stringify(extra) : null,
      new Date(),
    ]
  );
  const saleId = Number(result.insertId);
  const lignes = Array.isArray(children.lignes) ? children.lignes : [];
  if (lignes.length) await insertSaleLines(saleId, lignes);
  const created = await findSale(saleId);
  if (!created) throw new Error('Sale could not be reloaded.');
  return created;
}

export async function updateSale(
  user: UserRecord | undefined,
  id: string | number,
  changes: Record<string, any>
): Promise<CommerceRecord | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    const list = state.sales as CommerceRecord[];
    const scoped = filterByTenant(list, user);
    const item = scoped.find((row) => String(row.id) === String(id));
    if (!item) return undefined;
    const index = list.findIndex((row) => row === item);
    if (index === -1) return undefined;
    list[index] = { ...list[index], ...changes, updated_at: new Date().toISOString() };
    return list[index];
  }

  const numericId = Number(id);
  const { conds, params } = scopeConditions(user);
  const where = ['id = ?', ...conds];
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM sales WHERE ${where.join(' AND ')}`,
    [numericId, ...params]
  );
  if (!rows.length) return undefined;
  const { values, extra, children } = splitChanges(changes, SALE_COLUMNS, SALE_ALIASES, ['lignes']);
  const mergedExtra = { ...parseExtra(rows[0].extra), ...extra };
  await buildUpdate('sales', numericId, values, mergedExtra, SALE_DATE_COLUMNS);
  if (Array.isArray(children.lignes)) {
    await getDatabasePool().query<ResultSetHeader>(
      'DELETE FROM sale_items WHERE sale_id = ?',
      [numericId]
    );
    await insertSaleLines(numericId, children.lignes);
  }
  return findSale(numericId);
}

export async function deleteSale(
  user: UserRecord | undefined,
  id: string | number
): Promise<CommerceRecord | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    const list = state.sales as CommerceRecord[];
    const scoped = filterByTenant(list, user);
    const item = scoped.find((row) => String(row.id) === String(id));
    if (!item) return undefined;
    const index = list.findIndex((row) => row === item);
    if (index === -1) return undefined;
    const [removed] = list.splice(index, 1);
    return removed;
  }

  const numericId = Number(id);
  const { conds, params } = scopeConditions(user);
  const where = ['id = ?', ...conds];
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM sales WHERE ${where.join(' AND ')}`,
    [numericId, ...params]
  );
  if (!rows.length) return undefined;
  const lignes = await loadSaleLignes([numericId]);
  const removed = serializeSale(rows[0], lignes.get(numericId) ?? []);
  await getDatabasePool().query<ResultSetHeader>('DELETE FROM sales WHERE id = ?', [numericId]);
  return removed;
}

// ---------------------------------------------------------------------------
// Factures (invoices + invoice_payments)
// ---------------------------------------------------------------------------

async function loadInvoicePaiements(
  invoiceIds: number[]
): Promise<Map<number, Array<Record<string, any>>>> {
  const map = new Map<number, Array<Record<string, any>>>();
  if (!invoiceIds.length) return map;
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM invoice_payments WHERE invoice_id IN (${invoiceIds
      .map(() => '?')
      .join(', ')}) ORDER BY id`,
    invoiceIds
  );
  for (const row of rows) {
    const invoiceId = toNumber(row.invoice_id);
    const list = map.get(invoiceId) ?? [];
    list.push({
      id: toNumber(row.id),
      montant: toNumber(row.montant),
      mode_paiement: row.mode_paiement ?? '',
      date: dateOnly(row.date_paiement),
    });
    map.set(invoiceId, list);
  }
  return map;
}

function serializeInvoice(row: Record<string, any>, paiements: Array<Record<string, any>>): CommerceRecord {
  const montantTtc = toNumber(row.montant_ttc);
  return {
    id: toNumber(row.id),
    numero: row.numero ?? '',
    client_id: row.client_id == null ? null : toNumber(row.client_id),
    client_nom: row.client_nom ?? '',
    date_emission: dateOnly(row.date_emission),
    date_echeance: row.date_echeance == null ? null : dateOnly(row.date_echeance),
    montant_ht: toNumber(row.montant_ht),
    tva: toNumber(row.tva),
    montant_ttc: montantTtc,
    total_ttc: montantTtc,
    montant_paye: toNumber(row.montant_paye),
    paiements,
    statut: row.statut ?? 'en_attente',
    tenant_id: toNumber(row.tenant_id),
    created_at: isoDate(row.created_at),
    updated_at: isoDate(row.updated_at),
    ...parseExtra(row.extra),
  };
}

async function findInvoice(id: number): Promise<CommerceRecord | undefined> {
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    'SELECT * FROM invoices WHERE id = ?',
    [id]
  );
  if (!rows.length) return undefined;
  const paiements = await loadInvoicePaiements([id]);
  return serializeInvoice(rows[0], paiements.get(id) ?? []);
}

async function insertInvoicePaiements(invoiceId: number, paiements: unknown[]): Promise<void> {
  for (const raw of paiements) {
    const paiement = (raw ?? {}) as Record<string, any>;
    await getDatabasePool().query<ResultSetHeader>(
      `INSERT INTO invoice_payments (invoice_id, montant, mode_paiement, date_paiement)
       VALUES (?, ?, ?, ?)`,
      [
        invoiceId,
        toNumber(paiement.montant),
        String(paiement.mode_paiement ?? ''),
        dateOnly(paiement.date ?? paiement.date_paiement ?? new Date().toISOString()),
      ]
    );
  }
}

export async function listInvoicesForUser(user?: UserRecord): Promise<CommerceRecord[]> {
  if (!isMysqlPersistenceEnabled()) {
    return filterByTenant(state.invoices as CommerceRecord[], user);
  }
  const { conds, params } = scopeConditions(user);
  const where = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM invoices${where} ORDER BY id DESC`,
    params
  );
  const paiements = await loadInvoicePaiements(rows.map((row) => toNumber(row.id)));
  return rows.map((row) => serializeInvoice(row, paiements.get(toNumber(row.id)) ?? []));
}

export async function createInvoice(
  user: UserRecord | undefined,
  body: Record<string, any>
): Promise<CommerceRecord> {
  if (!isMysqlPersistenceEnabled()) {
    const created: CommerceRecord = {
      numero: `FAC-2026-${pad(state.invoices.length + 1)}`,
      date_emission: new Date().toISOString(),
      statut: 'en_attente',
      montant_paye: 0,
      tenant_id: 1,
      ...body,
      id: nextId(state.invoices),
      ...(user?.tenant_id ? { tenant_id: user.tenant_id } : {}),
      created_at: new Date().toISOString(),
    };
    state.invoices.unshift(created);
    return created;
  }

  const numero = String(body.numero || `FAC-2026-${pad((await maxNumericId('invoices')) + 1)}`);
  const { values, extra, children } = splitChanges(
    body,
    INVOICE_COLUMNS,
    INVOICE_ALIASES,
    ['paiements']
  );
  const [result] = await getDatabasePool().query<ResultSetHeader>(
    `INSERT INTO invoices
      (tenant_id, numero, client_id, client_nom, date_emission, date_echeance,
       montant_ht, tva, montant_ttc, montant_paye, statut, extra, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      user?.tenant_id ? user.tenant_id : 1,
      numero,
      values.client_id ?? null,
      String(values.client_nom ?? ''),
      dateOnly(values.date_emission ?? new Date().toISOString()),
      values.date_echeance == null ? null : dateOnly(values.date_echeance),
      values.montant_ht ?? 0,
      values.tva ?? 0,
      values.montant_ttc ?? 0,
      values.montant_paye ?? 0,
      String(values.statut ?? 'en_attente'),
      Object.keys(extra).length ? JSON.stringify(extra) : null,
      new Date(),
    ]
  );
  const invoiceId = Number(result.insertId);
  const paiements = Array.isArray(children.paiements) ? children.paiements : [];
  if (paiements.length) await insertInvoicePaiements(invoiceId, paiements);
  const created = await findInvoice(invoiceId);
  if (!created) throw new Error('Invoice could not be reloaded.');
  return created;
}

export async function updateInvoice(
  user: UserRecord | undefined,
  id: string | number,
  changes: Record<string, any>
): Promise<CommerceRecord | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    const list = state.invoices as CommerceRecord[];
    const scoped = filterByTenant(list, user);
    const item = scoped.find((row) => String(row.id) === String(id));
    if (!item) return undefined;
    const index = list.findIndex((row) => row === item);
    if (index === -1) return undefined;
    list[index] = { ...list[index], ...changes, updated_at: new Date().toISOString() };
    return list[index];
  }

  const numericId = Number(id);
  const { conds, params } = scopeConditions(user);
  const where = ['id = ?', ...conds];
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM invoices WHERE ${where.join(' AND ')}`,
    [numericId, ...params]
  );
  if (!rows.length) return undefined;
  const { values, extra, children } = splitChanges(
    changes,
    INVOICE_COLUMNS,
    INVOICE_ALIASES,
    ['paiements']
  );
  const mergedExtra = { ...parseExtra(rows[0].extra), ...extra };
  await buildUpdate('invoices', numericId, values, mergedExtra, INVOICE_DATE_COLUMNS);
  if (Array.isArray(children.paiements)) {
    await getDatabasePool().query<ResultSetHeader>(
      'DELETE FROM invoice_payments WHERE invoice_id = ?',
      [numericId]
    );
    await insertInvoicePaiements(numericId, children.paiements);
  }
  return findInvoice(numericId);
}

export async function deleteInvoice(
  user: UserRecord | undefined,
  id: string | number
): Promise<CommerceRecord | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    const list = state.invoices as CommerceRecord[];
    const scoped = filterByTenant(list, user);
    const item = scoped.find((row) => String(row.id) === String(id));
    if (!item) return undefined;
    const index = list.findIndex((row) => row === item);
    if (index === -1) return undefined;
    const [removed] = list.splice(index, 1);
    return removed;
  }

  const numericId = Number(id);
  const { conds, params } = scopeConditions(user);
  const where = ['id = ?', ...conds];
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM invoices WHERE ${where.join(' AND ')}`,
    [numericId, ...params]
  );
  if (!rows.length) return undefined;
  const paiements = await loadInvoicePaiements([numericId]);
  const removed = serializeInvoice(rows[0], paiements.get(numericId) ?? []);
  await getDatabasePool().query<ResultSetHeader>('DELETE FROM invoices WHERE id = ?', [
    numericId,
  ]);
  return removed;
}

// ---------------------------------------------------------------------------
// Paiements (payments)
// ---------------------------------------------------------------------------

function serializePayment(row: Record<string, any>): CommerceRecord {
  return {
    id: toNumber(row.id),
    reference: row.reference ?? '',
    facture_id: row.invoice_id == null ? null : toNumber(row.invoice_id),
    facture_numero: row.facture_numero ?? null,
    client_nom: row.client_nom ?? null,
    montant: toNumber(row.montant),
    mode_paiement: row.mode_paiement ?? '',
    date: dateOnly(row.date_paiement),
    date_paiement: isoDate(row.date_paiement),
    statut: row.statut ?? 'en_attente',
    telephone: row.telephone ?? null,
    facture_reference: row.order_reference ?? null,
    tenant_id: toNumber(row.tenant_id),
    created_at: isoDate(row.created_at),
    updated_at: isoDate(row.updated_at),
    ...parseExtra(row.extra),
  };
}

async function findPayment(id: number): Promise<CommerceRecord | undefined> {
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    'SELECT * FROM payments WHERE id = ?',
    [id]
  );
  if (!rows.length) return undefined;
  return serializePayment(rows[0]);
}

export async function listPaymentsForUser(user?: UserRecord): Promise<CommerceRecord[]> {
  if (!isMysqlPersistenceEnabled()) {
    return filterByTenant(state.payments as CommerceRecord[], user);
  }
  const { conds, params } = scopeConditions(user);
  const where = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM payments${where} ORDER BY id DESC`,
    params
  );
  return rows.map((row) => serializePayment(row));
}

export async function createPayment(
  user: UserRecord | undefined,
  body: Record<string, any>
): Promise<CommerceRecord> {
  if (!isMysqlPersistenceEnabled()) {
    const created: CommerceRecord = {
      reference: `PAY-2026-${pad(state.payments.length + 1)}`,
      date: new Date().toISOString(),
      statut: 'confirme',
      tenant_id: 1,
      ...body,
      id: nextId(state.payments),
      ...(user?.tenant_id ? { tenant_id: user.tenant_id } : {}),
      created_at: new Date().toISOString(),
    };
    state.payments.unshift(created);
    return created;
  }

  const reference = String(
    body.reference || `PAY-2026-${pad((await maxNumericId('payments')) + 1)}`
  );
  const { values, extra } = splitChanges(body, PAYMENT_COLUMNS, PAYMENT_ALIASES, []);
  const [result] = await getDatabasePool().query<ResultSetHeader>(
    `INSERT INTO payments
      (tenant_id, reference, invoice_id, facture_numero, client_nom, montant,
       mode_paiement, date_paiement, statut, telephone, order_reference, extra, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      user?.tenant_id ? user.tenant_id : 1,
      reference,
      values.invoice_id ?? null,
      values.facture_numero ?? null,
      values.client_nom ?? null,
      values.montant ?? 0,
      String(values.mode_paiement ?? 'virement'),
      dateOnly(values.date_paiement ?? new Date().toISOString()),
      String(values.statut ?? 'confirme'),
      values.telephone ?? null,
      values.order_reference ?? null,
      Object.keys(extra).length ? JSON.stringify(extra) : null,
      new Date(),
    ]
  );
  const created = await findPayment(Number(result.insertId));
  if (!created) throw new Error('Payment could not be reloaded.');
  return created;
}

export async function updatePayment(
  user: UserRecord | undefined,
  id: string | number,
  changes: Record<string, any>
): Promise<CommerceRecord | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    const list = state.payments as CommerceRecord[];
    const scoped = filterByTenant(list, user);
    const item = scoped.find((row) => String(row.id) === String(id));
    if (!item) return undefined;
    const index = list.findIndex((row) => row === item);
    if (index === -1) return undefined;
    list[index] = { ...list[index], ...changes, updated_at: new Date().toISOString() };
    return list[index];
  }

  const numericId = Number(id);
  const { conds, params } = scopeConditions(user);
  const where = ['id = ?', ...conds];
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM payments WHERE ${where.join(' AND ')}`,
    [numericId, ...params]
  );
  if (!rows.length) return undefined;
  const { values, extra } = splitChanges(changes, PAYMENT_COLUMNS, PAYMENT_ALIASES, []);
  const mergedExtra = { ...parseExtra(rows[0].extra), ...extra };
  await buildUpdate('payments', numericId, values, mergedExtra, PAYMENT_DATE_COLUMNS);
  return findPayment(numericId);
}

export async function deletePayment(
  user: UserRecord | undefined,
  id: string | number
): Promise<CommerceRecord | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    const list = state.payments as CommerceRecord[];
    const scoped = filterByTenant(list, user);
    const item = scoped.find((row) => String(row.id) === String(id));
    if (!item) return undefined;
    const index = list.findIndex((row) => row === item);
    if (index === -1) return undefined;
    const [removed] = list.splice(index, 1);
    return removed;
  }

  const numericId = Number(id);
  const { conds, params } = scopeConditions(user);
  const where = ['id = ?', ...conds];
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM payments WHERE ${where.join(' AND ')}`,
    [numericId, ...params]
  );
  if (!rows.length) return undefined;
  const removed = serializePayment(rows[0]);
  await getDatabasePool().query<ResultSetHeader>('DELETE FROM payments WHERE id = ?', [
    numericId,
  ]);
  return removed;
}

// ---------------------------------------------------------------------------
// Paiements de commande (flux PAPI) — publiés par public.routes.
// ---------------------------------------------------------------------------

export type OrderPaymentFields = {
  reference: string;
  orderReference: string;
  clientNom?: string | null;
  montant: number;
  modePaiement: string;
  statut: string;
  telephone?: string | null;
  tenantId?: number | null;
};

// Création si absente (jamais de mise à jour) : même sémantique que le bloc
// mémoire qu'elle remplace dans papi-payment.
export async function upsertOrderPayment(fields: OrderPaymentFields): Promise<void> {
  if (!isMysqlPersistenceEnabled()) {
    const existing = state.payments.find(
      (candidate) => candidate.reference === fields.reference
    );
    if (existing) return;
    state.payments.unshift({
      id: nextId(state.payments),
      reference: fields.reference,
      facture_reference: fields.orderReference,
      client_nom: fields.clientNom ?? null,
      montant: fields.montant,
      mode_paiement: fields.modePaiement,
      statut: fields.statut,
      date_paiement: new Date().toISOString(),
      telephone: fields.telephone ?? null,
      tenant_id: fields.tenantId ?? 1,
    });
    return;
  }

  const [existing] = await getDatabasePool().query<RowDataPacket[]>(
    'SELECT id FROM payments WHERE reference = ?',
    [fields.reference]
  );
  if (existing.length) return;
  await getDatabasePool().query<ResultSetHeader>(
    `INSERT INTO payments
      (tenant_id, reference, invoice_id, facture_numero, client_nom, montant,
       mode_paiement, date_paiement, statut, telephone, order_reference)
     VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)`,
    [
      fields.tenantId ?? 1,
      fields.reference,
      fields.clientNom ?? null,
      fields.montant,
      fields.modePaiement,
      new Date(),
      fields.statut,
      fields.telephone ?? null,
      fields.orderReference,
    ]
  );
}

// Confirmation : bascule le statut du paiement, sans erreur si la référence
// est inconnue (comportement du bloc mémoire remplacé).
export async function confirmOrderPaymentRecord(
  reference: string,
  paidAt: string
): Promise<void> {
  if (!isMysqlPersistenceEnabled()) {
    const payment = state.payments.find((candidate) => candidate.reference === reference);
    if (payment) {
      payment.statut = 'confirme';
      payment.date_paiement = paidAt;
    }
    return;
  }
  await getDatabasePool().query<ResultSetHeader>(
    `UPDATE payments SET statut = 'confirme', date_paiement = ? WHERE reference = ?`,
    [dateOnly(paidAt), reference]
  );
}

// ---------------------------------------------------------------------------
// Clients (clients) — Phase 2b-4
// ---------------------------------------------------------------------------

const CLIENT_COLUMNS = new Set([
  'nom',
  'email',
  'telephone',
  'adresse',
  'type',
  'nif',
  'stat',
  'total_achats',
  'is_active',
]);

function serializeClient(row: Record<string, any>): CommerceRecord {
  return {
    id: toNumber(row.id),
    nom: row.nom ?? '',
    email: row.email ?? null,
    telephone: row.telephone ?? null,
    adresse: row.adresse ?? null,
    type: row.type ?? 'particulier',
    nif: row.nif ?? null,
    stat: row.stat ?? null,
    total_achats: toNumber(row.total_achats),
    is_active: Boolean(row.is_active),
    tenant_id: toNumber(row.tenant_id),
    created_at: isoDate(row.created_at),
    updated_at: isoDate(row.updated_at),
    ...parseExtra(row.extra),
  };
}

async function findClient(id: number): Promise<CommerceRecord | undefined> {
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    'SELECT * FROM clients WHERE id = ?',
    [id]
  );
  if (!rows.length) return undefined;
  return serializeClient(rows[0]);
}

export async function listClientsForUser(user?: UserRecord): Promise<CommerceRecord[]> {
  if (!isMysqlPersistenceEnabled()) {
    return filterByTenant(state.clients as CommerceRecord[], user);
  }
  const { conds, params } = scopeConditions(user);
  const where = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM clients${where} ORDER BY id DESC`,
    params
  );
  return rows.map((row) => serializeClient(row));
}

export async function createClient(
  user: UserRecord | undefined,
  body: Record<string, any>
): Promise<CommerceRecord> {
  if (!isMysqlPersistenceEnabled()) {
    // Repli mémoire : même ordre que mountCrud (défauts, corps, id, tenant
    // appelant, created_at).
    const created: CommerceRecord = {
      type: 'entreprise',
      total_achats: 0,
      tenant_id: 1,
      ...body,
      id: nextId(state.clients),
      ...(user?.tenant_id ? { tenant_id: user.tenant_id } : {}),
      created_at: new Date().toISOString(),
    };
    state.clients.unshift(created);
    return created;
  }

  const { values, extra } = splitChanges(body, CLIENT_COLUMNS, {}, []);
  const [result] = await getDatabasePool().query<ResultSetHeader>(
    `INSERT INTO clients
      (tenant_id, nom, email, telephone, adresse, type, nif, stat,
       total_achats, is_active, extra, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      user?.tenant_id ? user.tenant_id : 1,
      String(values.nom ?? ''),
      values.email ?? null,
      values.telephone ?? null,
      values.adresse ?? null,
      String(values.type ?? 'entreprise'),
      values.nif ?? null,
      values.stat ?? null,
      values.total_achats ?? 0,
      values.is_active === undefined ? true : Boolean(values.is_active),
      Object.keys(extra).length ? JSON.stringify(extra) : null,
      new Date(),
    ]
  );
  const created = await findClient(Number(result.insertId));
  if (!created) throw new Error('Client could not be reloaded.');
  return created;
}

export async function updateClient(
  user: UserRecord | undefined,
  id: string | number,
  changes: Record<string, any>
): Promise<CommerceRecord | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    const list = state.clients as CommerceRecord[];
    const scoped = filterByTenant(list, user);
    const item = scoped.find((row) => String(row.id) === String(id));
    if (!item) return undefined;
    const index = list.findIndex((row) => row === item);
    if (index === -1) return undefined;
    list[index] = { ...list[index], ...changes, updated_at: new Date().toISOString() };
    return list[index];
  }

  const numericId = Number(id);
  const { conds, params } = scopeConditions(user);
  const where = ['id = ?', ...conds];
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM clients WHERE ${where.join(' AND ')}`,
    [numericId, ...params]
  );
  if (!rows.length) return undefined;
  const { values, extra } = splitChanges(changes, CLIENT_COLUMNS, {}, []);
  const mergedExtra = { ...parseExtra(rows[0].extra), ...extra };
  await buildUpdate('clients', numericId, values, mergedExtra, new Set());
  return findClient(numericId);
}

export async function deleteClient(
  user: UserRecord | undefined,
  id: string | number
): Promise<CommerceRecord | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    const list = state.clients as CommerceRecord[];
    const scoped = filterByTenant(list, user);
    const item = scoped.find((row) => String(row.id) === String(id));
    if (!item) return undefined;
    const index = list.findIndex((row) => row === item);
    if (index === -1) return undefined;
    const [removed] = list.splice(index, 1);
    return removed;
  }

  const numericId = Number(id);
  const { conds, params } = scopeConditions(user);
  const where = ['id = ?', ...conds];
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM clients WHERE ${where.join(' AND ')}`,
    [numericId, ...params]
  );
  if (!rows.length) return undefined;
  const removed = serializeClient(rows[0]);
  await getDatabasePool().query<ResultSetHeader>('DELETE FROM clients WHERE id = ?', [
    numericId,
  ]);
  return removed;
}

// ---------------------------------------------------------------------------
// Fournisseurs (fournisseurs) — Phase 2b-4
// ---------------------------------------------------------------------------

const FOURNISSEUR_COLUMNS = new Set([
  'nom',
  'contact',
  'email',
  'telephone',
  'ville',
  'adresse',
  'categorie',
  'is_active',
]);

function serializeFournisseur(row: Record<string, any>): CommerceRecord {
  return {
    id: toNumber(row.id),
    nom: row.nom ?? '',
    contact: row.contact ?? null,
    email: row.email ?? null,
    telephone: row.telephone ?? null,
    ville: row.ville ?? null,
    adresse: row.adresse ?? null,
    categorie: row.categorie ?? null,
    is_active: Boolean(row.is_active),
    tenant_id: toNumber(row.tenant_id),
    created_at: isoDate(row.created_at),
    updated_at: isoDate(row.updated_at),
    ...parseExtra(row.extra),
  };
}

async function findFournisseur(id: number): Promise<CommerceRecord | undefined> {
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    'SELECT * FROM fournisseurs WHERE id = ?',
    [id]
  );
  if (!rows.length) return undefined;
  return serializeFournisseur(rows[0]);
}

export async function listFournisseursForUser(user?: UserRecord): Promise<CommerceRecord[]> {
  if (!isMysqlPersistenceEnabled()) {
    return filterByTenant(state.fournisseurs as CommerceRecord[], user);
  }
  const { conds, params } = scopeConditions(user);
  const where = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM fournisseurs${where} ORDER BY id DESC`,
    params
  );
  return rows.map((row) => serializeFournisseur(row));
}

export async function createFournisseur(
  user: UserRecord | undefined,
  body: Record<string, any>
): Promise<CommerceRecord> {
  if (!isMysqlPersistenceEnabled()) {
    const created: CommerceRecord = {
      tenant_id: 1,
      ...body,
      id: nextId(state.fournisseurs),
      ...(user?.tenant_id ? { tenant_id: user.tenant_id } : {}),
      created_at: new Date().toISOString(),
    };
    state.fournisseurs.unshift(created);
    return created;
  }

  const { values, extra } = splitChanges(body, FOURNISSEUR_COLUMNS, {}, []);
  const [result] = await getDatabasePool().query<ResultSetHeader>(
    `INSERT INTO fournisseurs
      (tenant_id, nom, contact, email, telephone, ville, adresse, categorie,
       is_active, extra, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      user?.tenant_id ? user.tenant_id : 1,
      String(values.nom ?? ''),
      values.contact ?? null,
      values.email ?? null,
      values.telephone ?? null,
      values.ville ?? null,
      values.adresse ?? null,
      values.categorie ?? null,
      values.is_active === undefined ? true : Boolean(values.is_active),
      Object.keys(extra).length ? JSON.stringify(extra) : null,
      new Date(),
    ]
  );
  const created = await findFournisseur(Number(result.insertId));
  if (!created) throw new Error('Fournisseur could not be reloaded.');
  return created;
}

export async function updateFournisseur(
  user: UserRecord | undefined,
  id: string | number,
  changes: Record<string, any>
): Promise<CommerceRecord | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    const list = state.fournisseurs as CommerceRecord[];
    const scoped = filterByTenant(list, user);
    const item = scoped.find((row) => String(row.id) === String(id));
    if (!item) return undefined;
    const index = list.findIndex((row) => row === item);
    if (index === -1) return undefined;
    list[index] = { ...list[index], ...changes, updated_at: new Date().toISOString() };
    return list[index];
  }

  const numericId = Number(id);
  const { conds, params } = scopeConditions(user);
  const where = ['id = ?', ...conds];
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM fournisseurs WHERE ${where.join(' AND ')}`,
    [numericId, ...params]
  );
  if (!rows.length) return undefined;
  const { values, extra } = splitChanges(changes, FOURNISSEUR_COLUMNS, {}, []);
  const mergedExtra = { ...parseExtra(rows[0].extra), ...extra };
  await buildUpdate('fournisseurs', numericId, values, mergedExtra, new Set());
  return findFournisseur(numericId);
}

export async function deleteFournisseur(
  user: UserRecord | undefined,
  id: string | number
): Promise<CommerceRecord | undefined> {
  if (!isMysqlPersistenceEnabled()) {
    const list = state.fournisseurs as CommerceRecord[];
    const scoped = filterByTenant(list, user);
    const item = scoped.find((row) => String(row.id) === String(id));
    if (!item) return undefined;
    const index = list.findIndex((row) => row === item);
    if (index === -1) return undefined;
    const [removed] = list.splice(index, 1);
    return removed;
  }

  const numericId = Number(id);
  const { conds, params } = scopeConditions(user);
  const where = ['id = ?', ...conds];
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT * FROM fournisseurs WHERE ${where.join(' AND ')}`,
    [numericId, ...params]
  );
  if (!rows.length) return undefined;
  const removed = serializeFournisseur(rows[0]);
  await getDatabasePool().query<ResultSetHeader>('DELETE FROM fournisseurs WHERE id = ?', [
    numericId,
  ]);
  return removed;
}

// ---------------------------------------------------------------------------
// Seed — alimente les tables si elles sont vides (clients inclus : FK des
// ventes). À appeler après seedProductsIfEmpty (FK des lignes de vente).
// ---------------------------------------------------------------------------

async function countRows(
  table: 'clients' | 'fournisseurs' | 'sales' | 'invoices' | 'payments'
): Promise<number> {
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM ${table}`
  );
  return Number(rows[0]?.total || 0);
}

async function seedClientsIfEmpty(): Promise<number> {
  if ((await countRows('clients')) > 0) return 0;
  let inserted = 0;
  for (const client of initialClients) {
    const [result] = await getDatabasePool().query<ResultSetHeader>(
      `INSERT IGNORE INTO clients
        (id, tenant_id, nom, email, telephone, adresse, type, nif, stat, total_achats, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        client.id,
        client.tenant_id,
        client.nom,
        client.email ?? null,
        client.telephone ?? null,
        client.adresse ?? null,
        client.type ?? 'particulier',
        client.nif ?? null,
        client.stat ?? null,
        client.total_achats ?? 0,
        new Date(client.created_at),
      ]
    );
    inserted += result.affectedRows;
  }
  return inserted;
}

async function seedFournisseursIfEmpty(): Promise<number> {
  if ((await countRows('fournisseurs')) > 0) return 0;
  let inserted = 0;
  for (const supplier of initialFournisseurs) {
    const [result] = await getDatabasePool().query<ResultSetHeader>(
      `INSERT IGNORE INTO fournisseurs
        (id, tenant_id, nom, contact, email, telephone, ville, adresse, categorie, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        supplier.id,
        supplier.tenant_id,
        supplier.nom,
        supplier.contact ?? null,
        supplier.email ?? null,
        supplier.telephone ?? null,
        supplier.ville ?? null,
        supplier.adresse ?? null,
        supplier.categorie ?? null,
        new Date(supplier.created_at),
      ]
    );
    inserted += result.affectedRows;
  }
  return inserted;
}

export async function seedSalesIfEmpty(): Promise<number> {
  if ((await countRows('sales')) > 0) return 0;
  let inserted = 0;
  for (const sale of initialSales) {
    const [result] = await getDatabasePool().query<ResultSetHeader>(
      `INSERT IGNORE INTO sales
        (id, tenant_id, numero, reference, client_id, client_nom, date_sale,
         montant_ht, tva, montant_ttc, statut, mode_paiement, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        sale.id,
        sale.tenant_id,
        sale.numero,
        sale.reference ?? sale.numero,
        sale.client_id ?? null,
        sale.client_nom,
        dateOnly(sale.date),
        sale.montant_ht,
        sale.tva,
        sale.montant_ttc,
        sale.statut,
        sale.mode_paiement ?? null,
        new Date(sale.created_at),
      ]
    );
    inserted += result.affectedRows;
    if (result.affectedRows && Array.isArray(sale.lignes) && sale.lignes.length) {
      await insertSaleLines(sale.id, sale.lignes);
    }
  }
  return inserted;
}

export async function seedInvoicesIfEmpty(): Promise<number> {
  if ((await countRows('invoices')) > 0) return 0;
  let inserted = 0;
  for (const invoice of initialInvoices) {
    const [result] = await getDatabasePool().query<ResultSetHeader>(
      `INSERT IGNORE INTO invoices
        (id, tenant_id, numero, client_id, client_nom, date_emission, date_echeance,
         montant_ht, tva, montant_ttc, montant_paye, statut, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        invoice.id,
        invoice.tenant_id,
        invoice.numero,
        invoice.client_id ?? null,
        invoice.client_nom,
        dateOnly(invoice.date_emission),
        invoice.date_echeance == null ? null : dateOnly(invoice.date_echeance),
        invoice.montant_ht,
        invoice.tva,
        invoice.montant_ttc,
        invoice.montant_paye,
        invoice.statut,
        new Date(invoice.created_at),
      ]
    );
    inserted += result.affectedRows;
    if (result.affectedRows && Array.isArray(invoice.paiements) && invoice.paiements.length) {
      await insertInvoicePaiements(invoice.id, invoice.paiements);
    }
  }
  return inserted;
}

export async function seedPaymentsIfEmpty(): Promise<number> {
  if ((await countRows('payments')) > 0) return 0;
  let inserted = 0;
  for (const payment of initialPayments) {
    const [result] = await getDatabasePool().query<ResultSetHeader>(
      `INSERT IGNORE INTO payments
        (id, tenant_id, reference, invoice_id, facture_numero, client_nom, montant,
         mode_paiement, date_paiement, statut, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        payment.id,
        payment.tenant_id,
        payment.reference,
        payment.facture_id ?? null,
        payment.facture_numero ?? null,
        payment.client_nom ?? null,
        payment.montant,
        payment.mode_paiement,
        dateOnly(payment.date),
        payment.statut,
        new Date(payment.date),
      ]
    );
    inserted += result.affectedRows;
  }
  return inserted;
}

// Ordonné pour les FK : clients (ventes), puis produits requis déjà seedés
// par seedProductsIfEmpty avant cet appel.
export async function seedCommerceIfEmpty(): Promise<{
  clients: number;
  fournisseurs: number;
  sales: number;
  invoices: number;
  payments: number;
}> {
  if (!isMysqlPersistenceEnabled()) {
    return { clients: 0, fournisseurs: 0, sales: 0, invoices: 0, payments: 0 };
  }
  const clients = await seedClientsIfEmpty();
  const fournisseurs = await seedFournisseursIfEmpty();
  const sales = await seedSalesIfEmpty();
  const invoices = await seedInvoicesIfEmpty();
  const payments = await seedPaymentsIfEmpty();
  return { clients, fournisseurs, sales, invoices, payments };
}
