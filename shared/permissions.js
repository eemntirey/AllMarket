export const PERMISSION_GROUPS = {
  dashboard: ['profile.view', 'dashboard.view'],
  products: ['product.view', 'product.create', 'product.update', 'product.delete'],
  clients: ['client.view', 'client.create', 'client.update', 'client.delete'],
  sales: ['sale.view', 'sale.create', 'sale.update', 'sale.delete'],
  invoices: ['invoice.view', 'invoice.create', 'invoice.update'],
  payments: ['payment.view', 'payment.create'],
  stocks: ['stock.view', 'stock.update'],
  suppliers: ['supplier.view', 'supplier.create', 'supplier.update'],
  purchases: ['purchase_order.view', 'purchase_order.create'],
  delivery: ['delivery.view', 'delivery.update'],
  hr: [
    'employe.view', 'employe.create', 'employe.update', 'employe.delete',
    'presence.view', 'presence.create', 'presence.update', 'presence.delete',
    'salaire.view', 'salaire.create', 'salaire.update', 'salaire.delete',
    'prime.view', 'prime.create', 'prime.update', 'prime.delete',
    'stagiaire.view', 'stagiaire.create', 'stagiaire.update', 'stagiaire.delete',
  ],
  accounting: [
    'compte.view', 'compte.create', 'compte.update', 'compte.delete',
    'ecriture.view', 'ecriture.create', 'ecriture.update', 'ecriture.delete',
    'tresorerie.view', 'tresorerie.create', 'tresorerie.update', 'tresorerie.delete',
  ],
  documents: ['document.view', 'document.create', 'document.delete'],
  ai: ['ai.view', 'ai.chat'],
  users: ['user.view', 'user.create', 'user.update', 'user.delete'],
  roles: ['role.view', 'role.create', 'role.update', 'role.delete'],
  permissions: ['permission.view', 'permission.manage'],
};

export const ALL_PERMISSIONS = Array.from(
  new Set(['*', 'super_admin.access', ...Object.values(PERMISSION_GROUPS).flat()])
);

export function hasPermission(user, permission) {
  if (!user) return false;
  if (String(user.role || '').toLowerCase() === 'super_admin') return true;
  const permissions = Array.isArray(user.permissions) ? user.permissions : [];
  return permissions.includes('*') || permissions.includes(permission);
}

export function hasAnyPermission(user, permissions) {
  const required = Array.isArray(permissions) ? permissions : [permissions];
  return required.some((permission) => hasPermission(user, permission));
}
