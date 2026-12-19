import crypto from 'crypto';
import type { ProductRecord, UserRecord } from './seedData';

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(plain: string, stored: string): boolean {
  if (!plain || !stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(plain, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

const PROTECTED_CRUD_KEYS = new Set([
  'id',
  'tenant_id',
  'role',
  'permissions',
  'password',
  'password_hash',
  'created_at',
  'is_super_admin',
]);

export function sanitizeCrudPayload(body: unknown): Record<string, any> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(body as Record<string, any>)) {
    if (PROTECTED_CRUD_KEYS.has(key) || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    clean[key] = value;
  }
  return clean;
}

export function isSameOriginRequest(params: {
  origin?: string;
  host?: string;
  forwardedHost?: string;
}): boolean {
  const { origin, host, forwardedHost } = params;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const candidates = [host, forwardedHost]
      .filter(Boolean)
      .flatMap((h) => String(h).split(',').map((s) => s.trim().toLowerCase()));
    if (candidates.length === 0) return false;
    return candidates.includes(originHost);
  } catch {
    return false;
  }
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    if (key) result[key] = val;
  }
  return result;
}

export function sanitizeUser(user: UserRecord) {
  const { password: _password, ...safe } = user;
  return safe;
}

export function resolveUnitPrice(product: ProductRecord, quantity: number): number {
  const qty = Math.max(1, Number(quantity) || 1);
  if (Array.isArray(product.paliers) && product.paliers.length > 0) {
    const sorted = [...product.paliers].sort((a, b) => a.min - b.min);
    let selected = sorted[0].prix;
    for (const tier of sorted) {
      if (qty >= tier.min && (tier.max === null || qty <= tier.max)) {
        selected = tier.prix;
      } else if (qty >= tier.min) {
        selected = tier.prix;
      }
    }
    return selected;
  }
  return Number(product.prix_vente_ht) || 0;
}

export function calculateOrderTotals(
  items: Array<{ produit_id?: number | string; id?: number | string; quantite?: number; prix_unitaire?: number; prix_vente_ht?: number; nom?: string }>,
  catalog: ProductRecord[]
) {
  const lines = items.map((item) => {
    const product = catalog.find(
      (p) => String(p.id) === String(item.produit_id ?? item.id)
    );
    const quantite = Math.max(1, Number(item.quantite) || 1);
    const prix_unitaire = product
      ? resolveUnitPrice(product, quantite)
      : Math.max(0, Number(item.prix_unitaire ?? item.prix_vente_ht) || 0);
    return {
      produit_id: product ? product.id : Number(item.produit_id ?? item.id) || 0,
      nom: product ? product.nom : (item.nom || 'Produit'),
      quantite,
      prix_unitaire,
      total: prix_unitaire * quantite,
      tenant_id: product?.tenant_id ?? 1,
      tenant_nom: product?.tenant_nom ?? 'MIHAJA Distribution SARL',
    };
  });
  const total = lines.reduce((sum, l) => sum + l.total, 0);
  return { lines, total };
}

export function computeDashboardMetrics(params: {
  products: ProductRecord[];
  clients: Array<{ id: number; nom: string; total_achats?: number }>;
  sales: Array<{ id: number; date?: string; created_at?: string; montant_ttc?: number; total?: number; statut?: string }>;
  invoices: Array<{ id: number; statut?: string; montant_ttc?: number; montant_paye?: number }>;
}) {
  const { products, clients, sales, invoices } = params;
  const revenue = sales.reduce((sum, s) => sum + Number(s.montant_ttc ?? s.total ?? 0), 0);
  const todayKey = new Date().toISOString().slice(0, 10);
  const todaySalesList = sales.filter((s) => String(s.date || s.created_at || '').startsWith(todayKey));
  const todayRevenue = todaySalesList.reduce((sum, s) => sum + Number(s.montant_ttc ?? s.total ?? 0), 0);
  const lowStock = products.filter((p) => p.quantite_stock <= p.seuil_alerte);
  const criticalStock = products.filter((p) => p.quantite_stock <= Math.floor(p.seuil_alerte / 2));
  const pendingInvoices = invoices.filter((i) => i.statut !== 'payee');
  const receivablesTotal = pendingInvoices.reduce(
    (sum, i) => sum + Math.max(0, Number(i.montant_ttc || 0) - Number(i.montant_paye || 0)),
    0
  );

  return {
    revenue,
    chiffre_affaires: revenue,
    total_ventes: revenue,
    products: products.length,
    total_produits: products.length,
    clients: clients.length,
    total_clients: clients.length,
    salesToday: todaySalesList.length,
    ventes_jour: todaySalesList.length,
    todayRevenue,
    ca_jour: todayRevenue,
    stockAlerts: lowStock.length,
    alertes_stock: lowStock.length,
    criticalStockAlerts: criticalStock.length,
    receivablesCount: pendingInvoices.length,
    factures_impayees: pendingInvoices.length,
    creances_total: receivablesTotal,
  };
}
