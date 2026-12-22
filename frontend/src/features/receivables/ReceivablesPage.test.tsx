import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { api } from '@/api/client';
import { emptyQueue, queue, row } from '@/test/receivables';
import ReceivablesPage from './ReceivablesPage';

afterEach(() => vi.restoreAllMocks());

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ReceivablesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

it('renders a UTC aging snapshot, stays in the selected currency and links to each invoice', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { data: queue } });
  show();
  expect(screen.getByText('Loading…')).toBeVisible();
  await screen.findByText('INV-101');
  const table = screen.getByRole('table');
  expect(within(table).getByText('Dec 18, 2026')).toBeVisible();
  expect(within(table).getByRole('link', { name: 'INV-101' })).toHaveAttribute(
    'href',
    '/invoices/' + row.id,
  );
  expect(screen.getByRole('combobox', { name: 'Currency' })).toHaveValue('EUR');
  expect(screen.getByText('Open').nextElementSibling).toHaveTextContent('€90.00');
  expect(screen.getByText('Past due', { selector: 'dt' }).nextElementSibling).toHaveTextContent(
    '€50.00',
  );
  expect(screen.getByText('Due today or later').nextElementSibling).toHaveTextContent('€40.00');
  expect(screen.queryByText('$70.00')).toBeNull();
});

it('discloses legacy currency balances separately without losing valid invoices', async () => {
  const legacy = { currency: '1?!', open: '123.45', pastDue: '93.21' };
  const data = { ...queue, summaries: [legacy, ...queue.summaries] };
  vi.spyOn(api, 'get').mockResolvedValue({ data: { data } });
  show();
  await screen.findByText('INV-101');
  expect(screen.getByRole('alert')).toHaveTextContent('1?!');
  expect(screen.getByRole('alert')).toHaveTextContent('123.45');
  expect(screen.getByRole('alert')).toHaveTextContent('93.21');
  expect(screen.queryByRole('option', { name: '1?!' })).toBeNull();
  expect(screen.getByText('Open').nextElementSibling).toHaveTextContent('€90.00');
});

it('offers a retry and recovers to an empty snapshot with zero totals', async () => {
  vi.spyOn(api, 'get')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ data: { data: emptyQueue } });
  const user = show();
  await user.click(await screen.findByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No open invoices match these filters.')).toBeVisible();
  expect(screen.getByText('Open').nextElementSibling).toHaveTextContent('€0.00');
});

it.each([
  ['en', 'Receivables', 'Past due', '$99,999,999,999,999.99'],
  ['de', 'Forderungen', 'Überfällig', '99.999.999.999.999,99\u00a0$'],
  ['fr', 'Créances', 'En retard', '99\u202f999\u202f999\u202f999\u202f999,99\u00a0$US'],
])(
  'renders the dashboard precision fixture, translated controls and heading in %s',
  async (locale, heading, label, expected) => {
    await i18n.changeLanguage(locale);
    try {
      const summary = { currency: 'USD', open: '100000000000000.01', pastDue: '99999999999999.99' };
      vi.spyOn(api, 'get').mockResolvedValue({
        data: {
          data: {
            ...queue,
            currency: 'USD',
            summaries: [summary],
            rows: queue.rows.map((item) => ({ ...item, currency: 'USD' })),
          },
        },
      });
      show();
      expect(screen.getByRole('heading', { name: heading })).toBeVisible();
      expect(screen.getByRole('button', { name: label })).toBeEnabled();
      const dt = await screen.findByText(label, { selector: 'dt' });
      expect(dt.nextElementSibling?.textContent).toBe(expected);
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en');
      });
    }
  },
);
