import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

import i18n from '@/i18n';

vi.mock('@/api/dashboard', () => ({ getDashboard: vi.fn() }));
vi.mock('@/api/tenant', () => ({
  getTenant: vi.fn(),
  updateTenant: vi.fn(),
  uploadTenantLogo: vi.fn(),
  fetchTenantLogo: vi.fn(),
  deleteTenantLogo: vi.fn(),
}));

import { getDashboard, type Dashboard } from '@/api/dashboard';
import { getTenant } from '@/api/tenant';
import DashboardPage from './DashboardPage';

const DASHBOARD: Dashboard = {
  tiles: [
    {
      currency: 'EUR',
      outstanding: 1500,
      overdue: 400,
      paidThisMonth: 900,
      outstandingExact: '1500.00',
      overdueExact: '400.00',
    },
  ],
  statusCounts: { DRAFT: 2, SENT: 3, PAID: 5 },
  revenueByMonth: [
    { month: '2026-06', currency: 'EUR', total: '800.00' },
    { month: '2026-07', currency: 'EUR', total: '900.00' },
  ],
  customersByMonth: [
    { month: '2026-06', count: 2 },
    { month: '2026-07', count: 1 },
  ],
  recentInvoices: [
    {
      id: 'inv-1',
      invoiceNumber: 'INV-2026-0007',
      status: 'SENT',
      total: '250.00',
      currency: 'EUR',
      customerName: 'Widget Co',
      updatedAt: '2026-07-10T09:00:00Z',
    },
  ],
};

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
  return render(<DashboardPage />, { wrapper });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getDashboard).mockResolvedValue(DASHBOARD);
  vi.mocked(getTenant).mockResolvedValue({
    id: 'ten-1',
    name: 'Acme',
    slug: 'acme',
    defaultCurrency: 'EUR',
    defaultLocale: 'en',
    logoPath: null,
    address: null,
    taxId: null,
    invoicePrefix: 'INV',
    defaultTemplate: 'classic',
    footerText: null,
    paymentInfo: null,
    brandingColor: null,
    nextInvoiceNumber: 8,
    createdAt: '2026-01-01T00:00:00Z',
  });
});

describe('DashboardPage', () => {
  it('renders the outstanding/overdue/paid tiles from dashboard data', async () => {
    renderPage();
    // "Outstanding" and "Paid this month" are tile-only labels; "Overdue" also
    // appears as a status badge, so it is asserted via the amount below.
    expect(await screen.findByText('Outstanding')).toBeInTheDocument();
    expect(screen.getByText('Paid this month')).toBeInTheDocument();
    // EUR amounts formatted; the outstanding value should appear.
    expect(screen.getByText(/1[.,\s]500[.,]00/)).toBeInTheDocument();
  });

  it('does not link a legacy balance to the default currency', async () => {
    vi.mocked(getDashboard).mockResolvedValue({
      ...DASHBOARD,
      tiles: [...DASHBOARD.tiles, { ...DASHBOARD.tiles[0], currency: '1?!' }],
    });
    renderPage();
    expect(await screen.findByText('1?!')).toBeVisible();
    expect(screen.getByText('400.00 1?!').closest('a')).toBeNull();
  });

  it('lists recent invoices linking to the detail page', async () => {
    renderPage();
    const link = await screen.findByRole('link', { name: 'INV-2026-0007' });
    expect(link).toHaveAttribute('href', '/invoices/inv-1');
    expect(screen.getByText('Widget Co')).toBeInTheDocument();
  });
});

it.each([
  ['en', '$99,999,999,999,999.99'],
  ['de', '99.999.999.999.999,99\u00a0$'],
  ['fr', '99\u202f999\u202f999\u202f999\u202f999,99\u00a0$US'],
])('links exact amounts to their own currency and aging filter in %s', async (locale, expected) => {
  await i18n.changeLanguage(locale);
  try {
    vi.mocked(getDashboard).mockResolvedValue({
      ...DASHBOARD,
      tiles: [
        ...DASHBOARD.tiles,
        {
          currency: 'USD',
          outstanding: 1e14,
          overdue: 1e14,
          paidThisMonth: 0,
          outstandingExact: '100000000000000.01',
          overdueExact: '99999999999999.99',
        },
      ],
    });
    renderPage();
    const value = await screen.findByText(
      (_, node) => node?.textContent === expected && node.childElementCount === 0,
    );
    expect(value.closest('a')).toHaveAttribute('href', '/receivables?currency=USD&bucket=PAST_DUE');
    expect(screen.getByText(/400[.,]00/).closest('a')).toHaveAttribute(
      'href',
      '/receivables?currency=EUR&bucket=PAST_DUE',
    );
    expect(screen.getByText(/1[.,\s]500[.,]00/).closest('a')).toHaveAttribute(
      'href',
      '/receivables?currency=EUR',
    );
  } finally {
    await act(async () => {
      await i18n.changeLanguage('en');
    });
  }
});
