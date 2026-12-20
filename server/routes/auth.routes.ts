import { Router } from 'express';
import type { TenantRecord, UserRecord } from '../seedData';
import {
  clearSession,
  createSession,
  getSessionUserFromDatabase,
} from '../middleware/auth';
import { state } from '../state';
import { hashPassword, sanitizeUser, verifyPassword } from '../helpers';
import {
  createTenantAndUser,
  findTenantById,
  findUserByIdentifier,
  updateUserPassword,
  updateUserProfile,
} from '../repositories/auth.repository';

export const authRoutes = Router();

function nextId(list: Array<{ id?: number }>): number {
  return list.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
}

authRoutes.get('/plans', (_req, res) => {
  res.json({ plans: state.plans });
});

authRoutes.post('/login', async (req, res) => {
  const { username, email, password } = req.body || {};
  const identifier = String(username || email || '').trim().toLowerCase();
  if (!identifier || !password) {
    return res.status(400).json({ message: 'Email et mot de passe requis.' });
  }

  let user = await findUserByIdentifier(identifier).catch(() => null);
  if (!user) {
    user = state.users.find(
      (candidate) =>
        candidate.email.toLowerCase() === identifier ||
        candidate.username.toLowerCase() === identifier
    ) || null;
  }
  if (!user || !verifyPassword(String(password), user.password)) {
    return res.status(401).json({ message: 'Identifiants invalides.' });
  }

  const accessToken = await createSession(req, res, user.id);
  let tenant = user.tenant_id
    ? await findTenantById(user.tenant_id).catch(() => null)
    : null;
  if (user.tenant_id && !tenant) {
    tenant = state.tenants.find((candidate) => candidate.id === user.tenant_id) || null;
  }

  res.json({
    access_token: accessToken,
    refresh_token: accessToken,
    user: sanitizeUser(user),
    tenant,
    must_change_password: user.must_change_password,
  });
});

authRoutes.post('/register', async (req, res) => {
  const body = req.body || {};
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (!email || password.length < 6) {
    return res.status(400).json({ message: 'Email valide et mot de passe (min 6 caractères) requis.' });
  }
  if (state.users.some((candidate) => candidate.email.toLowerCase() === email)) {
    return res.status(409).json({ message: 'Un compte existe déjà avec cet email.' });
  }

  const isCompany = Boolean(body.nom_entreprise || body.company_name || body.tenant_nom);
  let tenant: TenantRecord | null = null;
  let tenantId: number | null = null;

  if (isCompany) {
    const companyName = String(body.nom_entreprise || body.company_name || body.tenant_nom || 'Nouvelle Entreprise').slice(0, 120);
    tenantId = nextId(state.tenants);
    tenant = {
      id: tenantId,
      nom: companyName,
      slug: companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
      domaine: `${tenantId}.mihaja.mg`,
      ville: String(body.ville || 'Antananarivo').slice(0, 80),
      telephone: String(body.telephone || '').slice(0, 40),
      email,
      adresse: String(body.adresse || 'Antananarivo, Madagascar').slice(0, 200),
      verifie: false,
      papi_enabled: false,
      created_at: new Date().toISOString(),
    };
    state.tenants.push(tenant);
  }

  const newUser: UserRecord = {
    id: nextId(state.users),
    email,
    username: email,
    password: hashPassword(password),
    nom: String(body.nom || 'Utilisateur').slice(0, 80),
    prenom: String(body.prenom || '').slice(0, 80),
    telephone: String(body.telephone || '').slice(0, 40),
    role: isCompany ? 'admin' : 'user',
    tenant_id: tenantId,
    permissions: isCompany ? ['*'] : [],
    must_change_password: false,
    is_active: true,
    created_at: new Date().toISOString(),
  };
  state.users.push(newUser);
  try {
    await createTenantAndUser(tenant, newUser);
  } catch {
    // L'objet mémoire reste disponible si MySQL est momentanément indisponible.
  }

  const accessToken = await createSession(req, res, newUser.id);
  res.status(201).json({
    access_token: accessToken,
    refresh_token: accessToken,
    user: sanitizeUser(newUser),
    tenant,
  });
});

authRoutes.post('/logout', async (req, res) => {
  await clearSession(req, res);
  res.json({ ok: true });
});

authRoutes.post('/refresh', async (req, res) => {
  const user = await getSessionUserFromDatabase(req);
  if (!user) return res.status(401).json({ message: 'Session expirée.' });
  const accessToken = await createSession(req, res, user.id);
  res.json({ access_token: accessToken, refresh_token: accessToken, user: sanitizeUser(user) });
});

authRoutes.get('/session', async (req, res) => {
  const user = await getSessionUserFromDatabase(req);
  if (!user) return res.json({ authenticated: false, user: null, tenant: null });
  const tenant = user.tenant_id
    ? state.tenants.find((candidate) => candidate.id === user.tenant_id) || null
    : null;
  res.json({ authenticated: true, user: sanitizeUser(user), tenant });
});

authRoutes.get('/me', async (req, res) => {
  const user = await getSessionUserFromDatabase(req);
  if (!user) return res.status(401).json({ message: 'Non authentifié.' });
  const tenant = user.tenant_id
    ? state.tenants.find((candidate) => candidate.id === user.tenant_id) || null
    : null;
  res.json({ user: sanitizeUser(user), tenant, ...sanitizeUser(user) });
});

authRoutes.put('/me', async (req, res) => {
  const user = await getSessionUserFromDatabase(req);
  if (!user) return res.status(401).json({ message: 'Non authentifié.' });
  const { nom, prenom, telephone } = req.body || {};
  if (typeof nom === 'string') user.nom = nom.slice(0, 80);
  if (typeof prenom === 'string') user.prenom = prenom.slice(0, 80);
  if (typeof telephone === 'string') user.telephone = telephone.slice(0, 40);
  await updateUserProfile(user.id, {
    nom: typeof nom === 'string' ? nom.slice(0, 80) : undefined,
    prenom: typeof prenom === 'string' ? prenom.slice(0, 80) : undefined,
    telephone: typeof telephone === 'string' ? telephone.slice(0, 40) : undefined,
  }).catch(() => undefined);
  res.json({ user: sanitizeUser(user), ...sanitizeUser(user) });
});

authRoutes.get('/super-admin/me', async (req, res) => {
  const user = await getSessionUserFromDatabase(req);
  if (!user || user.role !== 'super_admin') {
    return res.status(403).json({ message: 'Accès réservé au Super Admin.' });
  }
  res.json({ user: sanitizeUser(user) });
});

authRoutes.post('/forgot-password', (_req, res) => {
  res.json({ message: 'Si ce compte existe, un lien de réinitialisation a été préparé.' });
});

authRoutes.post('/reset-password', (_req, res) => {
  res.status(501).json({ message: 'La réinitialisation par email nécessite un serveur SMTP configuré.' });
});

authRoutes.post('/change-password', async (req, res) => {
  const user = await getSessionUserFromDatabase(req);
  if (!user) return res.status(401).json({ message: 'Non authentifié.' });
  const { old_password, new_password } = req.body || {};
  if (!verifyPassword(String(old_password || ''), user.password)) {
    return res.status(400).json({ message: 'Ancien mot de passe incorrect.' });
  }
  if (!new_password || String(new_password).length < 6) {
    return res.status(400).json({ message: 'Le nouveau mot de passe doit contenir au moins 6 caractères.' });
  }
  user.password = hashPassword(String(new_password));
  await updateUserPassword(user.id, user.password).catch(() => undefined);
  res.json({ ok: true, user: sanitizeUser(user) });
});

authRoutes.post('/first-change-password', async (req, res) => {
  const user = await getSessionUserFromDatabase(req);
  if (!user) return res.status(401).json({ message: 'Non authentifié.' });
  const newPassword = String(req.body?.new_password || '');
  if (newPassword.length < 6) {
    return res.status(400).json({ message: 'Le nouveau mot de passe doit contenir au moins 6 caractères.' });
  }
  user.password = hashPassword(newPassword);
  user.must_change_password = false;
  await updateUserPassword(user.id, user.password, false).catch(() => undefined);
  res.json({ ok: true, user: sanitizeUser(user) });
});
