import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import '@/i18n';
import { api } from '@/api/client';
import { queue, row } from '@/test/receivables';
import ReceivablesPage from './ReceivablesPage';

afterEach(() => vi.restoreAllMocks());

const customer = { id: '00000000-0000-4000-8000-000000000801', name: 'First customer' };
const invoices = Array.from({ length: 26 }, (_, index) => ({
  ...row,
  number: 'TEST-' + (index + 1),
  id: row.id.slice(0, -2) + String(index).padStart(2, '0'),
}));

function Harness() {
  const { search } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output aria-label="URL">{search}</output>
      <button onClick={() => navigate(-1)}>Back</button>
      <ReceivablesPage />
    </>
  );
}

function show(url = '/receivables?currency=EUR&page=1') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30000 } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Harness />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { search: () => screen.getByLabelText('URL').textContent, user: userEvent.setup() };
}

function twoPages(holdFirst = false) {
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url === '/api/v1/customers') return { data: { data: { content: [customer], last: true } } };
    if (url === '/api/v1/customers/' + customer.id) return { data: { data: customer } };
    const page = (config?.params as { page: number }).page;
    if (holdFirst && page === 0) return new Promise(() => {});
    return {
      data: {
        data: {
          ...queue,
          page,
          totalElements: 26,
          rows: invoices.slice(page * 25, page * 25 + 25),
        },
      },
    };
  });
}

it.each(['currency', 'customer', 'bucket', 'sort'])(
  'resets page, retires rows and restores the URL on Back after changing %s',
  async (change) => {
    twoPages(true);
    const { search, user } = show();
    await screen.findByText('TEST-26');
    if (change === 'currency') {
      await user.selectOptions(screen.getByRole('combobox', { name: 'Currency' }), 'USD');
    } else if (change === 'customer') {
      await user.click(screen.getByRole('combobox', { name: 'Customer' }));
      await user.click(await screen.findByRole('option', { name: customer.name }));
    } else if (change === 'bucket') {
      await user.click(screen.getByRole('button', { name: '31–60' }));
    } else {
      screen.getByRole('button', { name: 'Due date' }).focus();
      await user.keyboard('{Enter}');
      expect(screen.getByRole('columnheader', { name: 'Due date' })).toHaveAttribute(
        'aria-sort',
        'descending',
      );
    }
    const expected = {
      currency: '?currency=USD',
      customer: '?currency=EUR&customerId=' + customer.id,
      bucket: '?currency=EUR&bucket=D31_60',
      sort: '?currency=EUR&sort=NEWEST',
    };
    expect(search()).toBe(expected[change as keyof typeof expected]);
    expect(screen.queryByText('TEST-26')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('TEST-26')).toBeVisible();
    expect(search()).toBe('?currency=EUR&page=1');
  },
);

it('preserves all 26 IDs in server order without repaging or skipping the last page', async () => {
  twoPages();
  const { user } = show('/receivables?currency=EUR');
  await screen.findByText('TEST-1');
  const links = () =>
    within(screen.getByRole('table'))
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
  const first = links();
  expect(first).toHaveLength(25);
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByText('TEST-26');
  expect([...first, ...links()]).toEqual(invoices.map((item) => '/invoices/' + item.id));
  expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
});

it('replaces an invalid bookmark before it enters new history', async () => {
  twoPages();
  const { search } = show('/receivables?page=-1&sort=X&currency=EUR&email=private');
  await waitFor(() => expect(search()).toBe('?currency=EUR'));
  expect(await screen.findByText('TEST-1')).toBeVisible();
});

it('moves directly to the last valid page after settlement, with no invalid history entry', async () => {
  const pages: number[] = [];
  vi.spyOn(api, 'get').mockImplementation((_url, config) => {
    const page = (config?.params as { page: number }).page;
    pages.push(page);
    return Promise.resolve({
      data: { data: { ...queue, page, totalElements: 26, rows: page === 1 ? [invoices[25]] : [] } },
    });
  });
  const { search } = show('/receivables?currency=EUR&page=4');
  await screen.findByText('TEST-26');
  expect(search()).toEqual('?currency=EUR&page=1');
  expect(pages).toEqual([4, 1]);
  expect(screen.getByText('Page 2 of 2')).toBeVisible();
});
