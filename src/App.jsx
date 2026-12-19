// src/App.jsx
import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { useAuth } from './contexts/AuthContext';
import { SyncProvider } from '@shared/contexts/SyncContext';
import { authStorage } from '@shared/storage/authStorage';
import { canAccessRoute } from '@shared/utils/navPermissions';
import { PATH_PERMISSION_MAP, PATH_MODULE_MAP, ADMIN_PATHS, NAV_ITEMS } from '@shared/navConfig';

// Layouts & page d'accueil (chargés immédiatement)
import MainLayout from './components/layout/MainLayout';
import Home from './pages/Home';

// Contextes
import { CartProvider } from './contexts/CartContext';
import { NotificationProvider } from './contexts/NotificationContext';
import { LanguageProvider, useTranslation } from './i18n';

// Authentification (lazy)
const Login = lazy(() => import('./components/auth/Login'));
const Register = lazy(() => import('./components/auth/Register'));
const RegisterUser = lazy(() => import('./components/auth/RegisterUser'));
const RegisterCompany = lazy(() => import('./components/auth/RegisterCompany'));
const ForgotPassword = lazy(() => import('./components/auth/ForgotPassword'));
const ResetPassword = lazy(() => import('./components/auth/ResetPassword'));
const FirstChangePassword = lazy(() => import('./components/auth/FirstChangePassword'));

// Pages ERP & publiques secondaires (lazy)
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Products = lazy(() => import('./pages/Products'));
const Clients = lazy(() => import('./pages/Clients'));
const Sales = lazy(() => import('./pages/Sales'));
const Inventory = lazy(() => import('./pages/Inventory'));
const Suppliers = lazy(() => import('./pages/Suppliers'));
const Invoices = lazy(() => import('./pages/Invoices'));
const Payments = lazy(() => import('./pages/Payments'));
const AI = lazy(() => import('./pages/AI'));
const Documentation = lazy(() => import('./pages/Documentation'));
const Checkout = lazy(() => import('./pages/Checkout'));
const OrderTracking = lazy(() => import('./pages/OrderTracking'));
const SuperAdmin = lazy(() => import('./pages/SuperAdmin'));
const SuperAdminProfile = lazy(() => import('./pages/SuperAdminProfile'));
const Profile = lazy(() => import('./pages/Profile'));
const Cart = lazy(() => import('./pages/Cart'));
const ProductDetail = lazy(() => import('./pages/ProductDetail'));
const PaymentSettings = lazy(() => import('./pages/PaymentSettings'));
const Catalogue = lazy(() => import('./pages/Catalogue'));
const Suivi = lazy(() => import('./pages/Suivi'));
const Contact = lazy(() => import('./pages/Contact'));
const UserOrders = lazy(() => import('./pages/UserOrders'));
const Delivery = lazy(() => import('./pages/Delivery'));
const HR = lazy(() => import('./pages/HR'));
const Accounting = lazy(() => import('./pages/Accounting'));
const Documents = lazy(() => import('./pages/Documents'));
const Purchases = lazy(() => import('./pages/Purchases'));
const Users = lazy(() => import('./pages/Users'));
const Roles = lazy(() => import('./pages/Roles'));
const Permissions = lazy(() => import('./pages/Permissions'));

const RouteFallback = () => (
  <div
    style={{
      minHeight: '45vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '12px',
      color: '#6b7280',
      fontSize: '14px',
    }}
    role="status"
    aria-live="polite"
  >
    <div className="spinner-large" style={{ width: '22px', height: '22px' }} />
    <span>Chargement...</span>
  </div>
);

const roleFallbackForPath = (pathname) => {
  const item = NAV_ITEMS.find((i) => i.path === pathname);
  return Array.isArray(item?.roleFallback) ? item.roleFallback : null;
};

// Écran d'accès refusé explicite : aucune donnée n'est exposée.
const AccessDenied = ({ pathname }) => {
  const { t } = useTranslation();
  const required = PATH_PERMISSION_MAP[pathname] || [];
  const module = PATH_MODULE_MAP[pathname] || null;
  return (
    <div className="page-container">
      <div className="card full-width" role="alert" style={{ textAlign: 'center', padding: '48px' }}>
        <p className="stat-label">403 — Accès refusé</p>
        <h1 style={{ margin: '8px 0 12px' }}>{t('accessDenied.title', undefined, 'Module non accessible')}</h1>
        <p className="text-muted" style={{ maxWidth: '560px', margin: '0 auto 12px' }}>
          {t(
            'accessDenied.body',
            { path: pathname, module: module || '—', permissions: required.join(', ') || '—' },
            `La page ${pathname} nécessite ${
              module ? `le module « ${module} »` : 'une autorisation'
            }${required.length ? ` et la permission (${required.join(', ')})` : ''}. ` +
              `Contactez votre administrateur. Aucune redirection silencieuse n'a eu lieu.`
          )}
        </p>
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap', marginTop: '12px' }}>
          <a className="btn-primary" href="/dashboard">Retour au tableau de bord</a>
        </div>
      </div>
    </div>
  );
};

const ProtectedRoute = ({ children }) => {
  const {
    isAuthenticated,
    loading,
    user,
    mustChangePassword,
    getAllowedModules,
    hasAnyPermission,
    hasPermission,
    hasRole,
  } = useAuth();
  const location = useLocation();
  const { t } = useTranslation();

  const hasToken = !!authStorage.getAccessToken();
  const shouldAllow = isAuthenticated || hasToken;

  if (loading) {
    return <div>{t('common.loading')}</div>;
  }

  if (!shouldAllow) {
    return <Navigate to="/login" replace />;
  }

  if (mustChangePassword && location.pathname !== '/first-change-password') {
    return <Navigate to="/first-change-password" replace />;
  }

  const role = (user?.role || '').toLowerCase();
  if (role === 'user' && !user?.tenant_id) {
    return <Navigate to="/" replace />;
  }
  if (location.pathname === '/permissions' && !['admin', 'super_admin'].includes(role)) {
    return <AccessDenied pathname={location.pathname} />;
  }

  const isSuperAdmin = role === 'super_admin';
  if (isSuperAdmin) {
    return children;
  }

  if (user && Array.isArray(user.permissions)) {
    const ctx = {
      isSuperAdmin,
      hasAnyPermission,
      hasPermission,
      hasRole,
      allowedModules: getAllowedModules(),
      roleFallbackFor: roleFallbackForPath,
    };
    const ok = canAccessRoute(location.pathname, PATH_PERMISSION_MAP, ctx, {
      pathModuleMap: PATH_MODULE_MAP,
      skipModuleGatePaths: ADMIN_PATHS,
    });
    if (!ok) {
      return <AccessDenied pathname={location.pathname} />;
    }
  }

  return children;
};

function App() {
  return (
    <LanguageProvider>
      <SyncProvider>
        <NotificationProvider>
          <CartProvider>
            <BrowserRouter>
              <div className="app">
                <Suspense fallback={<RouteFallback />}>
                  <Routes>
                    <Route path="/" element={<Home />} />
                    <Route path="/login" element={<Login />} />
                    <Route path="/register" element={<Register />} />
                    <Route path="/register/simple" element={<RegisterUser />} />
                    <Route path="/register/company" element={<RegisterCompany />} />
                    <Route path="/forgot-password" element={<ForgotPassword />} />
                    <Route path="/reset-password/:token" element={<ResetPassword />} />
                    <Route path="/first-change-password" element={<FirstChangePassword />} />
                    <Route path="/first-login-change" element={<FirstChangePassword />} />

                    <Route
                      element={
                        <ProtectedRoute>
                          <MainLayout />
                        </ProtectedRoute>
                      }
                    >
                      <Route path="dashboard" element={<Dashboard />} />
                      <Route path="products" element={<Products />} />
                      <Route path="clients" element={<Clients />} />
                      <Route path="sales" element={<Sales />} />
                      <Route path="inventory" element={<Inventory />} />
                      <Route path="suppliers" element={<Suppliers />} />
                      <Route path="invoices" element={<Invoices />} />
                      <Route path="payments" element={<Payments />} />
                      <Route path="ai" element={<AI />} />
                      <Route path="documentation" element={<Documentation />} />
                      <Route path="subscription" element={<Navigate to="/dashboard" replace />} />
                      <Route path="payment-settings" element={<PaymentSettings />} />
                      <Route path="delivery" element={<Delivery />} />
                      <Route path="hr" element={<HR />} />
                      <Route path="accounting" element={<Accounting />} />
                      <Route path="documents" element={<Documents />} />
                      <Route path="purchases" element={<Purchases />} />
                      <Route path="super-admin" element={<SuperAdmin />} />
                      <Route path="super-admin/profile" element={<SuperAdminProfile />} />
                      <Route path="profile" element={<Profile />} />
                      <Route path="users" element={<Users />} />
                      <Route path="roles" element={<Roles />} />
                      <Route path="permissions" element={<Permissions />} />
                    </Route>

                    <Route path="/checkout" element={<Checkout />} />
                    <Route path="/order-tracking/:ref" element={<OrderTracking />} />

                    <Route path="/cart" element={<Cart />} />
                    <Route path="/produits/:id" element={<ProductDetail />} />

                    <Route path="/catalogue" element={<Catalogue />} />
                    <Route path="/suivi" element={<Suivi />} />
                    <Route path="/contact" element={<Contact />} />
                    <Route path="/mes-commandes" element={<UserOrders />} />

                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
                <ToastContainer
                  position="top-right"
                  autoClose={5000}
                  hideProgressBar={false}
                  newestOnTop
                  closeOnClick
                  rtl={false}
                  pauseOnFocusLoss
                  draggable
                  pauseOnHover
                  theme="light"
                />
              </div>
            </BrowserRouter>
          </CartProvider>
        </NotificationProvider>
      </SyncProvider>
    </LanguageProvider>
  );
}

export default App;
