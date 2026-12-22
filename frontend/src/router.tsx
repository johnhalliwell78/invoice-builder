import { createBrowserRouter, Navigate } from 'react-router-dom';
import { lazy, Suspense } from 'react';

import { ProtectedRoute } from '@/components/ProtectedRoute';
import { AnonymousRoute } from '@/components/AnonymousRoute';
const AppShell = lazy(async () => ({
  default: (await import('@/components/layout/AppShell')).AppShell,
}));

const LoginPage = lazy(() => import('@/features/auth/LoginPage'));
const RegisterPage = lazy(() => import('@/features/auth/RegisterPage'));
const OAuth2CallbackPage = lazy(() => import('@/features/auth/OAuth2CallbackPage'));
const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage'));
const ReceivablesPage = lazy(() => import('@/features/receivables/ReceivablesPage'));
const CustomerListPage = lazy(() => import('@/features/customers/CustomerListPage'));
const CustomerFormPage = lazy(() => import('@/features/customers/CustomerFormPage'));
const ProductListPage = lazy(() => import('@/features/products/ProductListPage'));
const ProductFormPage = lazy(() => import('@/features/products/ProductFormPage'));
const InvoiceListPage = lazy(() => import('@/features/invoices/InvoiceListPage'));
const InvoiceFormPage = lazy(() => import('@/features/invoices/InvoiceFormPage'));
const InvoiceDetailPage = lazy(() => import('@/features/invoices/InvoiceDetailPage'));
const PublicInvoicePage = lazy(() => import('@/features/public/PublicInvoicePage'));
const RecurringPage = lazy(() => import('@/features/recurring/RecurringPage'));
const CashActivityPage = lazy(() => import('@/features/reports/cashActivity/CashActivityPage'));
const ReportsPage = lazy(() => import('@/features/reports/ReportsPage'));
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage'));
const InviteAcceptPage = lazy(() => import('@/features/auth/InviteAcceptPage'));

const fallback = (
  <div className="text-muted-foreground flex min-h-screen items-center justify-center">
    Loading…
  </div>
);

export const router = createBrowserRouter([
  {
    element: <AnonymousRoute />,
    children: [
      {
        path: '/login',
        element: (
          <Suspense fallback={fallback}>
            <LoginPage />
          </Suspense>
        ),
      },
      {
        path: '/register',
        element: (
          <Suspense fallback={fallback}>
            <RegisterPage />
          </Suspense>
        ),
      },
    ],
  },
  {
    path: '/auth/oauth2/callback',
    element: (
      <Suspense fallback={fallback}>
        <OAuth2CallbackPage />
      </Suspense>
    ),
  },
  {
    path: '/i/:token',
    element: (
      <Suspense fallback={fallback}>
        <PublicInvoicePage />
      </Suspense>
    ),
  },
  {
    path: '/invite/:token',
    element: (
      <Suspense fallback={fallback}>
        <InviteAcceptPage />
      </Suspense>
    ),
  },
  {
    element: <ProtectedRoute />,
    children: [
      {
        element: (
          <Suspense fallback={fallback}>
            <AppShell />
          </Suspense>
        ),
        children: [
          {
            index: true,
            element: (
              <Suspense fallback={fallback}>
                <DashboardPage />
              </Suspense>
            ),
          },
          {
            path: 'receivables',
            element: (
              <Suspense fallback={fallback}>
                <ReceivablesPage />
              </Suspense>
            ),
          },
          {
            path: 'invoices',
            element: (
              <Suspense fallback={fallback}>
                <InvoiceListPage />
              </Suspense>
            ),
          },
          {
            path: 'invoices/new',
            element: (
              <Suspense fallback={fallback}>
                <InvoiceFormPage />
              </Suspense>
            ),
          },
          {
            path: 'invoices/:id',
            element: (
              <Suspense fallback={fallback}>
                <InvoiceDetailPage />
              </Suspense>
            ),
          },
          {
            path: 'invoices/:id/edit',
            element: (
              <Suspense fallback={fallback}>
                <InvoiceFormPage />
              </Suspense>
            ),
          },
          {
            path: 'customers',
            element: (
              <Suspense fallback={fallback}>
                <CustomerListPage />
              </Suspense>
            ),
          },
          {
            path: 'customers/new',
            element: (
              <Suspense fallback={fallback}>
                <CustomerFormPage />
              </Suspense>
            ),
          },
          {
            path: 'customers/:id',
            element: (
              <Suspense fallback={fallback}>
                <CustomerFormPage />
              </Suspense>
            ),
          },
          {
            path: 'estimates',
            element: (
              <Suspense fallback={fallback}>
                <InvoiceListPage docType="ESTIMATE" />
              </Suspense>
            ),
          },
          {
            path: 'estimates/new',
            element: (
              <Suspense fallback={fallback}>
                <InvoiceFormPage docType="ESTIMATE" />
              </Suspense>
            ),
          },
          {
            path: 'estimates/:id',
            element: (
              <Suspense fallback={fallback}>
                <InvoiceDetailPage />
              </Suspense>
            ),
          },
          {
            path: 'estimates/:id/edit',
            element: (
              <Suspense fallback={fallback}>
                <InvoiceFormPage docType="ESTIMATE" />
              </Suspense>
            ),
          },
          {
            path: 'products',
            element: (
              <Suspense fallback={fallback}>
                <ProductListPage />
              </Suspense>
            ),
          },
          {
            path: 'products/new',
            element: (
              <Suspense fallback={fallback}>
                <ProductFormPage />
              </Suspense>
            ),
          },
          {
            path: 'products/:id',
            element: (
              <Suspense fallback={fallback}>
                <ProductFormPage />
              </Suspense>
            ),
          },
          {
            path: 'recurring',
            element: (
              <Suspense fallback={fallback}>
                <RecurringPage />
              </Suspense>
            ),
          },
          {
            path: 'credit-notes',
            element: (
              <Suspense fallback={fallback}>
                <InvoiceListPage docType="CREDIT_NOTE" />
              </Suspense>
            ),
          },
          {
            path: 'credit-notes/:id/edit',
            element: (
              <Suspense fallback={fallback}>
                <InvoiceFormPage docType="CREDIT_NOTE" />
              </Suspense>
            ),
          },
          {
            path: 'credit-notes/:id',
            element: (
              <Suspense fallback={fallback}>
                <InvoiceDetailPage />
              </Suspense>
            ),
          },
          {
            path: 'reports/cash-activity',
            element: (
              <Suspense fallback={fallback}>
                <CashActivityPage />
              </Suspense>
            ),
          },
          {
            path: 'reports',
            element: (
              <Suspense fallback={fallback}>
                <ReportsPage />
              </Suspense>
            ),
          },
          {
            path: 'settings',
            element: (
              <Suspense fallback={fallback}>
                <SettingsPage />
              </Suspense>
            ),
          },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
]);
