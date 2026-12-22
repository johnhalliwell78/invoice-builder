import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import '@/i18n';
import { api } from '@/api/client';
import { emptyQueue, queue, row } from '@/test/receivables';
import ReceivablesPage from './ReceivablesPage';

afterEach(() => vi.restoreAllMocks());

const invoice = {
  id: row.id,
  draftRevision: '0',
  invoiceNumber: row.number,
  status: 'VIEWED',
  docType: 'INVOICE',
  dueDate: row.dueDate,
  currency: 'EUR',
  total: 100,
  amountPaid: 30,
  creditedAmount: '20.00',
  amountDue: '50.00',
  overpayment: '0.00',
};

function prepare(history: unknown, detail = invoice, partialPayment = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30000 } },
  });
  client.setQueryData(['invoices', 'detail', row.id], { ...invoice, amountDue: '1.00' });
  const updated = {
    ...queue,
    rows: [{ ...row, amountPaid: '40.00', amountDue: '40.00' }, queue.rows[1]],
    summaries: [{ currency: 'EUR', open: '80.00', pastDue: '40.00' }],
    buckets: queue.buckets.map((item) =>
      item.key === 'D31_60' ? { ...item, amount: '40.00' } : item,
    ),
  };
  const snapshots = [queue, partialPayment ? updated : emptyQueue];
  const details = [detail, { ...invoice, amountPaid: 40, amountDue: '40.00' }];
  vi.spyOn(api, 'get').mockImplementation((url) => {
    if (url === '/api/v1/receivables')
      return Promise.resolve({ data: { data: snapshots.shift() } });
    if (url === '/api/v1/invoices/' + row.id)
      return Promise.resolve({ data: { data: details.shift() } });
    if (url === '/api/v1/invoices/' + row.id + '/reminders') {
      if (history instanceof Error) throw history;
      return Promise.resolve({ data: { data: history } });
    }
    throw new Error('Unexpected URL ' + url);
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ReceivablesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

it('opens fresh ledger and reminder details, delegates actions, restores the keyboard trigger', async () => {
  const user = prepare([
    { id: 'reminder', type: 'AUTO_OVERDUE', sentAt: '2026-12-16T12:00:00Z', recipient: null },
  ]);
  const trigger = await screen.findByRole('button', { name: 'Details for INV-101' });
  trigger.focus();
  await user.keyboard('{Enter}');
  const panel = within(await screen.findByRole('dialog', { name: row.number }));
  expect(await panel.findByText('€50.00')).toBeVisible();
  for (const text of ['€100.00', '€30.00', '€20.00', 'Overdue reminder', 'Dec 16, 2026']) {
    expect(await panel.findByText(text)).toBeVisible();
  }
  expect(panel.getByRole('link', { name: 'Open invoice' })).toHaveAttribute(
    'href',
    '/invoices/' + row.id,
  );
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(trigger).toHaveFocus();
});

it('distinguishes an unavailable history from an empty one', async () => {
  const user = prepare(new Error('Offline'));
  await user.click(await screen.findByRole('button', { name: 'Details for INV-101' }));
  const panel = within(screen.getByRole('dialog'));
  expect(await panel.findByRole('alert')).toHaveTextContent('Could not load reminder history.');
  expect(panel.queryByText('No reminders sent.')).toBeNull();
  expect(panel.getByText('€50.00')).toBeVisible();
});

it('shows a successful empty history without an error', async () => {
  const user = prepare([]);
  await user.click(await screen.findByRole('button', { name: 'Details for INV-101' }));
  expect(await screen.findByText('No reminders sent.')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('invalidates the queue and closes the panel when fresh detail reveals a payment', async () => {
  const user = prepare([], { ...invoice, status: 'PAID', amountPaid: 80, amountDue: '0.00' });
  await user.click(await screen.findByRole('button', { name: 'Details for INV-101' }));
  expect(await screen.findByText('No open invoices match these filters.')).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText(row.number)).toBeNull();
});

it('refreshes an already open ledger when focus reveals a partial payment against the same invoice', async () => {
  const user = prepare([], invoice, true);
  await user.click(await screen.findByRole('button', { name: 'Details for INV-101' }));
  const panel = within(screen.getByRole('dialog'));
  expect(await panel.findByText('€50.00')).toBeVisible();
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  await screen.findByText('€80.00');
  expect(await panel.findAllByText('€40.00')).toHaveLength(2);
  expect(panel.queryByText('€50.00')).toBeNull();
});

it('retires every pending panel read on close so reopening cannot reuse old responses', async () => {
  const reads: AbortSignal[] = [];
  vi.spyOn(api, 'get').mockImplementation((url, config) => {
    if (url === '/api/v1/receivables') return Promise.resolve({ data: { data: queue } });
    reads.push(config?.signal as AbortSignal);
    return new Promise(() => {});
  });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ReceivablesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Details for INV-101' }));
  await user.keyboard('{Escape}');
  expect(reads.map((signal) => signal?.aborted)).toEqual([true, true]);
});

it.each([false, true])(
  'refreshes reminder history on wake when amounts are unchanged (pending %s)',
  async (pending) => {
    let firstRead = true;
    let previous: AbortSignal | undefined;
    vi.spyOn(api, 'get').mockImplementation((url, config) => {
      if (url === '/api/v1/receivables') return Promise.resolve({ data: { data: queue } });
      if (url.endsWith('/reminders')) {
        if (firstRead) {
          firstRead = false;
          previous = config?.signal as AbortSignal;
          return pending ? new Promise(() => {}) : Promise.resolve({ data: { data: [] } });
        }
        const reminder = { id: 'r1', type: 'AUTO_OVERDUE', sentAt: '2026-12-16T12:00:00Z' };
        return Promise.resolve({ data: { data: [reminder] } });
      }
      return Promise.resolve({ data: { data: invoice } });
    });
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: 30000, refetchOnWindowFocus: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ReceivablesPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Details for INV-101' }));
    const panel = within(screen.getByRole('dialog'));
    await panel.findByText('€50.00');
    if (!pending) await panel.findByText('No reminders sent.');
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(await panel.findByText('Overdue reminder')).toBeVisible();
    if (pending) expect(previous?.aborted).toBe(true);
    expect(panel.queryByText('No reminders sent.')).toBeNull();
  },
);
