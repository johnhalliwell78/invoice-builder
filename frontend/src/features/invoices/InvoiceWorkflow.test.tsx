import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { draft } from '@/test/drafts';
import * as api from '@/api/invoices';
import type { Invoice } from '@/types/api';
import InvoiceDetailPage from './InvoiceDetailPage';
import InvoiceFormPage from './InvoiceFormPage';
import InvoiceListPage from './InvoiceListPage';

vi.mock('@/api/invoices', async (original) => ({
  ...await original<typeof api>(),
  getInvoice: vi.fn(),
  listInvoices: vi.fn(),
  getEmailPreview: vi.fn(),
  listPayments: vi.fn(),
  listReversals: vi.fn(),
  listReminders: vi.fn(),
  previewTotals: vi.fn(),
  updateInvoice: vi.fn(),
  recordPayment: vi.fn(),
}));
vi.mock('@/api/audit', () => ({ listEntityAudit: () => Promise.resolve([]) }));
vi.mock('@/api/products', () => ({ suggestProducts: () => Promise.resolve({ content: [] }) }));
vi.mock('@/api/customers', () => ({ getCustomer: (id: string) => Promise.resolve({ name: id.endsWith('002') ? 'Other client' : 'Client' }) }));
vi.mock('@/api/tenant', () => ({ getTenant: () => Promise.resolve({ defaultCurrency: 'EUR', defaultTemplate: 'modern' }) }));

const invoice: Invoice = {
  id: 'i1',
  draftRevision: '0',
  invoiceNumber: 'INV-1',
  customerId: '00000000-0000-4000-8000-000000000001',
  docType: 'INVOICE',
  status: 'SENT',
  convertedInvoiceId: null,
  creditedInvoiceId: null,
  currency: 'EUR',
  subtotal: '100.00',
  taxTotal: '0.00',
  discountAmount: '0.00',
  total: '100.00',
  amountPaid: '5.00',
  creditedAmount: '20.00',
  amountDue: '75.00',
  overpayment: '0.00',
  issueDate: '2026-07-01',
  dueDate: '2026-07-31',
  notes: null,
  terms: null,
  template: 'classic',
  publicToken: null,
  sentAt: null,
  viewedAt: null,
  paidAt: null,
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-01T00:00:00Z',
  lineItems: [{ description: 'Item', quantity: '1', unitPrice: '100.00', taxRate: '0', discountPercent: '0' }],
};
const credit: Invoice = {
  ...invoice, id: 'c1', docType: 'CREDIT_NOTE', invoiceNumber: 'CN-1', creditedInvoiceId: 'i1',
  status: 'DRAFT', creditedAmount: '0.00', amountPaid: '0.00', amountDue: '0.00',
};

function open(path: string, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const router = createMemoryRouter([{
    path: '*',
    element: (
        <Routes>
          <Route path="/invoices" element={<InvoiceListPage />} />
          <Route path="/invoices/:id/edit" element={<InvoiceFormPage />} />
          <Route path="/invoices/new" element={<InvoiceFormPage />} />
          <Route path="/invoices/:id" element={<InvoiceDetailPage />} />
          <Route path="/credit-notes/:id" element={<InvoiceDetailPage />} />
          <Route path="/credit-notes/:id/edit" element={<InvoiceFormPage docType="CREDIT_NOTE" />} />
        </Routes>
    ),
  }], { initialEntries: [path] });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  return userEvent.setup();
}

// React Router builds a Node Request with a jsdom signal. Retain that signal
// on the request, outside undici's realm-specific constructor check.
beforeEach(() => {
  vi.stubGlobal('Request', class extends Request {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(input, { ...init, signal: undefined });
      if (init?.signal) Object.defineProperty(this, 'signal', { value: init.signal });
    }
  });
  vi.clearAllMocks();
  vi.mocked(api.getInvoice).mockResolvedValue(invoice);
  vi.mocked(api.listPayments).mockResolvedValue([]);
  vi.mocked(api.listReversals).mockResolvedValue([]);
  vi.mocked(api.listReminders).mockResolvedValue([]);
  vi.mocked(api.previewTotals).mockResolvedValue(invoice);
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('invoice settlement', () => {
  it('refreshes receipts, audit, dashboard and report data when a payment is recorded', async () => {
    const client = new QueryClient();
    client.setQueryData(['dashboard'], {});
    client.setQueryData(['reports', 'tax-summary'], {});
    vi.mocked(api.recordPayment).mockResolvedValue({
      id: 'p1', amount: '75.00', paidOn: '2026-07-15', method: 'BANK_TRANSFER',
      note: null, createdAt: invoice.createdAt,
    });
    const user = open('/invoices/i1', client);
    await user.click(await screen.findByRole('button', { name: 'Record payment' }));
    const dialog = within(screen.getByRole('dialog'));
    const confirm = dialog.getByRole('button', { name: 'Record payment' });
    const amount = dialog.getByLabelText('Amount');
    await user.clear(amount);
    await user.type(amount, '75.01');
    expect(confirm).toBeDisabled();
    await user.clear(amount);
    await user.type(amount, '75.00');
    const auditBefore = client.getQueryState(['audit', 'Invoice', 'i1'])?.dataUpdateCount;
    await user.click(confirm);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.recordPayment).toHaveBeenCalledWith('i1', expect.objectContaining({ amount: '75.00' }));
    expect(api.listPayments).toHaveBeenCalledTimes(2);
    expect(api.listReversals).toHaveBeenCalledTimes(2);
    expect(client.getQueryState(['dashboard'])?.isInvalidated).toBe(true);
    expect(client.getQueryState(['reports', 'tax-summary'])?.isInvalidated).toBe(true);
    expect(client.getQueryState(['audit', 'Invoice', 'i1'])?.dataUpdateCount).toBeGreaterThan(auditBefore ?? 0);
  });

  it('keeps a typed message and blocks send after a failed detail refresh', async () => {
    const draft = { ...invoice, status: 'DRAFT' as const };
    vi.mocked(api.getInvoice).mockResolvedValue(draft);
    vi.mocked(api.getEmailPreview).mockResolvedValue({
      draftRevision: '0', subject: 'Original', body: 'Body', recipientEmail: 'billing@example.test',
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = open('/invoices/i1', client);
    await user.click(await screen.findByRole('button', { name: 'Send' }));
    await user.type(await screen.findByDisplayValue('Original'), ' custom');
    vi.mocked(api.getInvoice).mockRejectedValueOnce(new Error('Network'));
    const refresh = () => client.refetchQueries({ queryKey: ['invoices', 'detail', 'i1'] });
    await act(async () => { await refresh(); });
    expect(await screen.findByRole('alert')).toHaveTextContent(/review/i);
    vi.mocked(api.getInvoice).mockResolvedValue({ ...draft, draftRevision: '1' });
    await act(async () => { await refresh(); });
    expect(screen.getByDisplayValue('Original custom')).toBeInTheDocument();
    expect(document.querySelector('[form="send-invoice-form"]')).toBeDisabled();
  });

  it('prevents refunds above the unreversed amount', async () => {
    vi.mocked(api.listPayments).mockResolvedValue([{
      id: 'p1', amount: '10.00', paidOn: '2026-07-15', method: 'BANK_TRANSFER',
      note: null, createdAt: invoice.createdAt,
    }]);
    vi.mocked(api.listReversals).mockResolvedValue([{
      id: 'r1', paymentId: 'p1', amount: '5.00', reason: 'REFUND', note: null, createdAt: invoice.createdAt,
    }]);
    const user = open('/invoices/i1');
    await user.click(await screen.findByRole('button', { name: /Refund/ }));
    const dialog = within(screen.getByRole('dialog'));
    const input = dialog.getByLabelText('Amount');
    expect(input).toHaveValue('5.00');
    await user.clear(input);
    await user.type(input, '5.01');
    expect(dialog.getByRole('button', { name: 'Record refund' })).toBeDisabled();
  });

  it('preserves unsaved draft edits after a background refetch', async () => {
    vi.mocked(api.getInvoice).mockResolvedValue(credit);
    const client = new QueryClient();
    const user = open('/credit-notes/c1/edit', client);
    await screen.findByDisplayValue('100.00');
    const price = screen.getByLabelText('Unit price 1');
    await user.clear(price);
    await user.type(price, '28.50');
    await act(async () => {
      client.setQueryData(['invoices', 'detail', 'c1'], { ...credit, draftRevision: '1', notes: 'Remote', updatedAt: '2026-08-05T00:00:00Z' });
      await new Promise(resolve => window.setTimeout(resolve, 1));
    });
    expect(screen.getByLabelText('Unit price 1')).toHaveValue('28.50');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(api.updateInvoice).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Unit price 1')).toHaveValue('28.50');
    expect(await screen.findByRole('alert')).toHaveTextContent(/draft has changed/i);
  });

  it('uses net due in detail and in the payment dialog, and blocks cancellation', async () => {
    const user = open('/invoices/i1');
    await screen.findByText('INV-1');
    expect(screen.getByText('Outstanding balance').parentElement).toHaveTextContent('€75.00');
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Record payment' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByLabelText('Amount')).toHaveValue('75.00');
  });

  it('shows paid, credited, due and excess separately in the list', async () => {
    const excess = { ...invoice, customerName: 'Client', id: 'i2', invoiceNumber: 'INV-2',
      amountPaid: '84.00', amountDue: '0.00', overpayment: '4.00', status: 'PAID' as const };
    vi.mocked(api.listInvoices).mockResolvedValue({
      content: [{ ...invoice, customerName: 'Client' }, excess],
      page: 0, size: 20, first: true, last: true, totalPages: 1, totalElements: 2,
    });
    open('/invoices');
    const first = await screen.findByRole('row', { name: /INV-1/ });
    expect(first).toHaveTextContent('€75.00');
    expect(first).toHaveTextContent('€20.00');
    expect(first).toHaveTextContent('€5.00');
    expect(screen.getByRole('row', { name: /INV-2/ })).toHaveTextContent('€4.00');
  });

  it('restricts a linked draft to Issue and scoped editing', async () => {
    vi.mocked(api.getInvoice).mockResolvedValue(credit);
    vi.mocked(api.updateInvoice).mockResolvedValue({ ...credit, draftRevision: '1' });
    const user = open('/credit-notes/c1');
    await screen.findByRole('button', { name: 'Issue credit note' });
    expect(screen.queryByRole('button', { name: /Send|Duplicate/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await screen.findByDisplayValue('100.00');
    const price = screen.getByLabelText('Unit price 1');
    expect(screen.getByLabelText('Currency')).toHaveValue('EUR');
    expect(screen.getByLabelText('Currency')).toBeDisabled();
    expect(screen.getByLabelText('Customer')).toHaveAttribute('readonly');
    await user.clear(price);
    await user.type(price, '20');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(api.updateInvoice).toHaveBeenCalledWith('c1', '0', expect.objectContaining({
      docType: 'CREDIT_NOTE', customerId: invoice.customerId, currency: 'EUR',
      lineItems: [expect.objectContaining({ unitPrice: '20' })],
    }), expect.any(Function)));
    await screen.findByRole('button', { name: 'Issue credit note' });
  });

  it('offers no collection, resend or cancel actions on an issued note', async () => {
    vi.mocked(api.getInvoice).mockResolvedValue({ ...credit, status: 'SENT' });
    open('/credit-notes/c1');
    await screen.findByText('CN-1');
    expect(screen.queryByRole('button', { name: /Record payment|paid|Resend|Cancel|Duplicate/ })).not.toBeInTheDocument();
  });
});

it('previews the latest server calculation and never displays an obsolete response', async () => {
  let resolve!: (value: Invoice) => void;
  const first = new Promise<Invoice>((done) => { resolve = done; });
  vi.mocked(api.previewTotals).mockReturnValueOnce(first);
  const user = open('/invoices/new');
  await waitFor(() => expect(screen.getByLabelText('Currency')).toHaveValue('EUR'));
  expect(screen.getByLabelText('PDF template')).toHaveValue('modern');
  await user.type(screen.getByLabelText('Description 1'), 'Fee');
  await waitFor(() => expect(api.previewTotals).toHaveBeenCalledTimes(1));
  const signal = vi.mocked(api.previewTotals).mock.calls[0][1];
  const price = screen.getByLabelText('Unit price 1');
  await user.clear(price);
  expect(signal.aborted).toBe(true);
  await user.type(price, '100');
  const total = screen.getByRole('status', { name: 'Total' });
  await waitFor(() => expect(total).toHaveTextContent('€100.00'));
  await act(async () => {
    resolve({ ...invoice, total: '2.00' });
    await first;
  });
  expect(total).toHaveTextContent('€100.00');
  vi.mocked(api.previewTotals).mockRejectedValueOnce(new Error('offline'));
  await user.type(price, '1');
  expect(total).not.toHaveTextContent('€100.00');
  await waitFor(() => expect(total).toHaveTextContent('Could not load the preview.'));
});

it('lets an operator close a free invoice without offering payment or credit', async () => {
  vi.mocked(api.getInvoice).mockResolvedValue({
    ...invoice, total: '0.00', amountDue: '0.00', creditedAmount: '0.00', amountPaid: '0.00',
  });
  open('/invoices/i1');
  await screen.findByText('INV-1');
  expect(screen.queryByRole('button', { name: 'Record payment' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Credit note' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Mark paid' })).toBeEnabled();
});

it('does not replace an explicitly chosen currency when tenant defaults refresh', async () => {
  const client = new QueryClient();
  const user = open('/invoices/new', client);
  await waitFor(() => expect(screen.getByLabelText('Currency')).toHaveValue('EUR'));
  await user.selectOptions(screen.getByLabelText('Currency'), 'GBP');
  await act(async () => {
    client.setQueryData(['tenant'], { defaultCurrency: 'CAD', defaultTemplate: 'classic' });
    await new Promise(resolve => window.setTimeout(resolve, 5));
  });
  expect(screen.getByLabelText('Currency')).toHaveValue('GBP');
});

it('uses refreshed draft prices while the form is still pristine', async () => {
  const client = new QueryClient();
  client.setQueryData(['invoices', 'detail', 'c1'], credit, { updatedAt: 1 });
  vi.mocked(api.getInvoice).mockResolvedValue({
    ...credit, updatedAt: '2026-08-05T00:00:00Z',
    lineItems: [{ ...credit.lineItems[0], unitPrice: '20.00' }],
  });
  open('/credit-notes/c1/edit', client);
  await waitFor(() => expect(screen.getByLabelText('Unit price 1')).toHaveValue('20.00'));
});

it('does not post a unit price with more precision than the draft API allows', async () => {
  vi.mocked(api.getInvoice).mockResolvedValue(credit);
  vi.mocked(api.updateInvoice).mockResolvedValue({ ...credit, draftRevision: '1' });
  const user = open('/credit-notes/c1/edit');
  const price = await screen.findByDisplayValue('100.00');
  await user.clear(price);
  await user.type(price, '1.005');
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(api.updateInvoice).not.toHaveBeenCalled();
  expect(price).toHaveAttribute('aria-invalid', 'true');
});

it('shows late overpayment even after cancellation', async () => {
  vi.mocked(api.getInvoice).mockResolvedValue({
    ...invoice, status: 'CANCELLED', amountPaid: '25.00', creditedAmount: '0.00',
    amountDue: '0.00', overpayment: '25.00',
  });
  open('/invoices/i1');
  await screen.findByText('INV-1');
  expect(screen.getByText('Overpayment').parentElement).toHaveTextContent('€25.00');
});

it('does not offer a full refund when reversal history failed to load', async () => {
  vi.mocked(api.listPayments).mockResolvedValue([{
    id: 'p1', amount: '10.00', paidOn: '2026-07-15', method: 'BANK_TRANSFER',
    note: null, createdAt: invoice.createdAt,
  }]);
  vi.mocked(api.listReversals).mockRejectedValue(new Error('offline'));
  open('/invoices/i1');
  await screen.findByText('€10.00');
  expect(screen.queryByRole('button', { name: /Refund/ })).not.toBeInTheDocument();
});

it('subtracts many reversals from a large receipt without losing cents', async () => {
  vi.mocked(api.listPayments).mockResolvedValue([{
    id: 'p1', amount: '8000000000001.00', paidOn: '2026-07-15', method: 'BANK_TRANSFER',
    note: null, createdAt: invoice.createdAt,
  }]);
  vi.mocked(api.listReversals).mockResolvedValue(Array.from({ length: 26 }, (_, i) => ({
    id: String(i), paymentId: 'p1', amount: i === 0 ? '8000000000000.00' : '0.01',
    reason: 'REFUND', note: null, createdAt: invoice.createdAt,
  })));
  const user = open('/invoices/i1');
  await user.click(await screen.findByRole('button', { name: /Refund/ }));
  expect(within(screen.getByRole('dialog')).getByLabelText('Amount')).toHaveValue('0.75');
});

it('closes a payment dialog when browser history changes the invoice', async () => {
  const client = new QueryClient();
  vi.mocked(api.getInvoice).mockImplementation(id => Promise.resolve({
    ...invoice, id, invoiceNumber: id === 'i1' ? 'INV-1' : 'INV-2',
  }));
  let back!: () => void;
  function Page() {
    const navigate = useNavigate();
    back = () => navigate(-1);
    return <InvoiceDetailPage />;
  }
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/invoices/i2', '/invoices/i1']}>
        <Routes><Route path="/invoices/:id" element={<Page />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Record payment' }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  act(() => back());
  await screen.findByText('INV-2');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('keeps focus when a typed quantity passes through the original value', async () => {
  vi.mocked(api.getInvoice).mockResolvedValue(credit);
  const user = open('/credit-notes/c1/edit');
  await screen.findByDisplayValue('100.00');
  const qty = screen.getByLabelText('Qty 1');
  await user.clear(qty);
  await user.type(qty, '12');
  expect(screen.getByLabelText('Qty 1')).toHaveValue('12');
});

it('preserves signed prices and fractional quantities for the server calculation', async () => {
  vi.mocked(api.getInvoice).mockResolvedValue(credit);
  vi.mocked(api.updateInvoice).mockResolvedValue({ ...credit, draftRevision: '1' });
  const user = open('/credit-notes/c1/edit');
  const price = await screen.findByDisplayValue('100.00');
  await user.clear(price);
  await user.type(price, '-0.50');
  const qty = screen.getByLabelText('Qty 1');
  await user.clear(qty);
  await user.type(qty, '0.001');
  const amounts = { lineItems: [{ unitPrice: '-0.50', quantity: '0.001' }] };
  await waitFor(() => expect(vi.mocked(api.previewTotals).mock.calls.at(-1)?.[0]).toMatchObject(amounts));
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  await waitFor(() => expect(vi.mocked(api.updateInvoice).mock.calls.at(-1)?.[2]).toMatchObject(amounts));
});

it('hides cached balances and refund actions until the newly opened invoice and ledger arrive', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30000 } } });
  const receipt: api.Payment = {
    id: 'p1', amount: '5.00', paidOn: '2026-07-15', method: 'BANK_TRANSFER',
    note: null, createdAt: invoice.createdAt,
  };
  client.setQueryData(['invoices', 'detail', invoice.id], invoice);
  client.setQueryData(['invoices', 'payments', invoice.id], [receipt]);
  client.setQueryData(['invoices', 'reversals', invoice.id], []);
  client.setQueryData(['invoices', 'reminders', invoice.id], []);
  let finish!: () => void;
  vi.mocked(api.getInvoice).mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ ...invoice, amountDue: '65.00', amountPaid: '15.00' });
  }));
  vi.mocked(api.listPayments).mockResolvedValue([receipt, { ...receipt, id: 'p2', amount: '15.00' }]);
  let reverse!: () => void;
  vi.mocked(api.listReversals).mockImplementationOnce(() => new Promise(resolve => {
    reverse = () => resolve([{
      id: 'r1', paymentId: 'p1', amount: '5.00', reason: 'REFUND', note: null, createdAt: invoice.createdAt,
    }]);
  }));
  open('/invoices/i1', client);
  expect(screen.queryByRole('button', { name: 'Record payment' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Refund' })).toBeNull();
  await act(() => Promise.resolve(finish()));
  expect(await screen.findByText('€65.00')).toBeVisible();
  await waitFor(() => expect(api.listReversals).toHaveBeenCalledOnce());
  expect(screen.queryByRole('button', { name: 'Refund' })).toBeNull();
  await act(() => Promise.resolve(reverse()));
  expect(await screen.findByText('−€5.00')).toBeVisible();
  // Only the new receipt can be reversed.
  expect(screen.getAllByRole('button', { name: 'Refund' })).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Refund' }).parentElement).toHaveTextContent('€15.00');
  expect(api.listReminders).toHaveBeenCalledOnce();
  expect(api.listPayments).toHaveBeenCalledOnce();
});

it('shows the customer belonging to the local draft across a remote customer change', async () => {
  const client = new QueryClient();
  const draft = { ...invoice, status: 'DRAFT' as const };
  vi.mocked(api.getInvoice).mockResolvedValue(draft);
  const user = open('/invoices/i1/edit', client);
  await screen.findByDisplayValue('Client');
  await user.type(screen.getByLabelText('Notes'), 'Local note');
  await act(async () => {
    client.setQueryData(['invoices', 'detail', 'i1'], {
      ...draft, draftRevision: '1', customerId: '00000000-0000-4000-8000-000000000002',
    });
    await new Promise(resolve => window.setTimeout(resolve, 10));
  });
  expect(screen.getByLabelText('Customer')).toHaveValue('Client');
});

it('disables further writes on revision exhaustion', async () => {
  vi.mocked(api.getInvoice).mockResolvedValue(credit);
  vi.mocked(api.updateInvoice).mockRejectedValueOnce({
    isAxiosError: true, response: { status: 409, data: { code: 'DRAFT_REVISION_EXHAUSTED' } },
  });
  const user = open('/credit-notes/c1/edit');
  await screen.findByDisplayValue('100.00');
  await user.type(screen.getByLabelText('Notes'), 'Local note');
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/version limit/i);
  expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
});

describe('draft editing', () => {
  const save = () => screen.getByRole('button', { name: 'Save draft' });
  const notes = () => screen.getByLabelText('Notes');
  const key = ['invoices', 'detail', 'i1'];
  async function edit(client?: QueryClient) {
    vi.mocked(api.getInvoice).mockResolvedValue(draft());
    const user = open('/invoices/i1/edit', client);
    await screen.findByDisplayValue('Design');
    await user.type(notes(), 'First');
    return user;
  }

  it('keeps edits made while saving and submits the next immutable body only once', async () => {
    const user = await edit();
    let done!: (saved: Invoice) => void;
    vi.mocked(api.updateInvoice).mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
    await user.dblClick(save());
    await waitFor(() => expect(api.updateInvoice).toHaveBeenCalledTimes(1));
    await user.type(notes(), ' plus new typing');
    expect(api.updateInvoice).toHaveBeenCalledWith('i1', '0', expect.objectContaining({ notes: 'First' }), expect.any(Function));
    act(() => { done(draft('1', { notes: 'First' })); });
    await waitFor(() => expect(save()).toBeEnabled());
    expect(notes()).toHaveValue('First plus new typing');
    vi.mocked(api.updateInvoice).mockResolvedValueOnce(draft('2', { notes: 'First plus new typing' }));
    await user.click(save());
    await waitFor(() => expect(api.updateInvoice).toHaveBeenLastCalledWith(
      'i1', '1', expect.objectContaining({ notes: 'First plus new typing' }), expect.any(Function),
    ));
    expect(api.updateInvoice).toHaveBeenCalledTimes(2);
  });

  it('rejects an edit that changes during asynchronous validation', async () => {
    await edit();
    const form = save().closest('form')!;
    await act(async () => {
      fireEvent.submit(form);
      fireEvent.change(notes(), { target: { value: 'Later' } });
      await Promise.resolve();
    });
    expect(api.updateInvoice).not.toHaveBeenCalled();
    expect(notes()).toHaveValue('Later');
    expect(save()).toBeEnabled();
  });

  it('remembers the original revision until fresh data is explicitly accepted after a lost response', async () => {
    const user = await edit();
    vi.mocked(api.updateInvoice).mockRejectedValueOnce(new Error('Network'));
    vi.mocked(api.getInvoice).mockRejectedValueOnce(new Error('No network'));
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(/unconfirmed/i);
    expect(save()).toBeDisabled();
    expect(notes()).toHaveValue('First');
    vi.mocked(api.getInvoice).mockResolvedValue(draft('1', { notes: 'First' }));
    await user.click(await screen.findByRole('button', { name: 'Retry read' }));
    await user.click(await screen.findByRole('button', { name: 'Discard my edits and reload' }));
    expect(notes()).toHaveValue('First');
    expect(api.updateInvoice).toHaveBeenCalledTimes(1);
    await user.type(notes(), ' now');
    vi.mocked(api.updateInvoice).mockResolvedValueOnce(draft('2', { notes: 'First now' }));
    await user.click(save());
    await waitFor(() => expect(api.updateInvoice).toHaveBeenLastCalledWith(
      'i1', '1', expect.objectContaining({ notes: 'First now' }), expect.any(Function),
    ));
  });

  it('refuses a repeated invalid request until the operator actually edits the form', async () => {
    const user = await edit();
    vi.mocked(api.updateInvoice).mockRejectedValueOnce({ isAxiosError: true, response: { status: 400 } });
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(/check/i);
    expect(save()).toBeDisabled();
    await user.type(notes(), ' change');
    expect(save()).toBeEnabled();
  });

  it('applies only a newer, clean snapshot and never resurrects a closed draft', async () => {
    const client = new QueryClient();
    vi.mocked(api.getInvoice).mockResolvedValue(draft('2'));
    const user = open('/invoices/i1/edit', client);
    await screen.findByDisplayValue('Design');
    async function observe(doc: Invoice) {
      await act(async () => {
        client.setQueryData(key, doc);
        await new Promise(resolve => setTimeout(resolve, 5));
      });
    }
    await observe(draft('3', { notes: 'New' }));
    await observe(draft('2', { notes: 'Old' }));
    expect(notes()).toHaveValue('New');
    await user.type(notes(), ' and mine');
    await observe(draft('3', { status: 'SENT' }));
    await observe(draft('3', { notes: 'New' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/no longer editable/i);
    expect(notes()).toHaveValue('New and mine');
    expect(save()).toBeDisabled();
  });

  it('requires confirmation to leave via a route and clears the unload guard after discard', async () => {
    const user = await edit();
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(/leave/i);
    await user.keyboard('{Escape}');
    expect(notes()).toHaveValue('First');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    vi.mocked(api.listInvoices).mockResolvedValue({ content: [] } as never);
    await user.click(await screen.findByRole('button', { name: 'Leave without saving' }));
    await waitFor(() => expect(screen.queryByLabelText('Notes')).toBeNull());
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
    expect(api.updateInvoice).not.toHaveBeenCalled();
  });
});

it('keeps unsaved text and offers a safe reload if the version header is rejected', async () => {
  vi.mocked(api.getInvoice).mockResolvedValue(draft());
  vi.mocked(api.updateInvoice).mockRejectedValueOnce({
    isAxiosError: true, response: { status: 400, data: { code: 'INVALID_DRAFT_REVISION' } },
  });
  const user = open('/invoices/i1/edit');
  await user.type(await screen.findByLabelText('Notes'), 'Still mine');
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/copy.*before reloading/i);
  expect(screen.getByLabelText('Notes')).toHaveValue('Still mine');
  expect(screen.getByRole('button', { name: 'Reload page' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  expect(api.updateInvoice).toHaveBeenCalledOnce();
});

it('keeps the local text but blocks a background read with a malformed revision', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(api.getInvoice).mockResolvedValue(draft());
  const user = open('/invoices/i1/edit', client);
  await user.type(await screen.findByLabelText('Notes'), 'Mine');
  const { revision } = await import('@/lib/draftRevision');
  vi.mocked(api.getInvoice).mockRejectedValueOnce(revision.safeParse('01').error);
  await act(async () => { await client.refetchQueries({ queryKey: ['invoices', 'detail', 'i1'] }); });
  expect(await screen.findByRole('alert')).toHaveTextContent(/could not be verified/i);
  expect(screen.getByLabelText('Notes')).toHaveValue('Mine');
  expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  expect(api.updateInvoice).not.toHaveBeenCalled();
});

it('explains a closed document when arriving directly at its edit URL', async () => {
  open('/invoices/i1/edit');
  expect(await screen.findByRole('alert')).toHaveTextContent(/no longer editable/i);
  expect(api.updateInvoice).not.toHaveBeenCalled();
});

it.each(['Notes', 'Payment terms'])('identifies the 4000-character limit in %s', async label => {
  vi.mocked(api.getInvoice).mockResolvedValue(draft());
  const user = open('/invoices/i1/edit');
  const field = await screen.findByLabelText(label);
  fireEvent.change(field, { target: { value: 'x'.repeat(4001) } });
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(field).toHaveAccessibleDescription(/4000/);
  expect(api.updateInvoice).not.toHaveBeenCalled();
});

it('invalidates an otherwise fresh invoice list after explicitly accepting a remote version', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
  const list = ['invoices', 'list', { docType: 'INVOICE' }];
  client.setQueryData(list, { content: [draft()] });
  vi.mocked(api.getInvoice).mockResolvedValueOnce(draft()).mockResolvedValue(draft('1', { notes: 'Remote' }));
  vi.mocked(api.updateInvoice).mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } });
  const user = open('/invoices/i1/edit', client);
  await user.type(await screen.findByLabelText('Notes'), 'Local');
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  await user.click(await screen.findByRole('button', { name: 'Discard my edits and reload' }));
  expect(screen.getByLabelText('Notes')).toHaveValue('Remote');
  expect(client.getQueryState(list)?.isInvalidated).toBe(true);
  expect(api.updateInvoice).toHaveBeenCalledTimes(1);
});

it('announces Apply exactly until the next real edit and never invents a change on discard', async () => {
  vi.mocked(api.getInvoice).mockResolvedValueOnce(draft()).mockResolvedValue(draft('1', {
    lineItems: [{ ...draft().lineItems[0], description: 'Changed' }],
  }));
  vi.mocked(api.updateInvoice).mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } });
  const user = open('/invoices/i1/edit');
  const note = await screen.findByLabelText('Notes');
  await user.type(note, 'Local');
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  await user.click(await screen.findByRole('button', { name: 'Review changes' }));
  const apply = await screen.findByRole('button', { name: 'Apply to form' });
  await waitFor(() => expect(apply).toBeEnabled());
  await user.click(apply);
  expect(await screen.findByText(/Choices applied/)).toHaveFocus();
  expect(note).toHaveValue('Local');
  await user.type(note, ' edit');
  expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  expect(api.updateInvoice).toHaveBeenCalledTimes(1);
});

describe('invoice autosave', () => {
  const toggle = () => screen.getByRole('checkbox', { name: 'Autosave this draft' });
  const notes = () => screen.getByLabelText('Notes');
  const changeNote = (value: string) => fireEvent.change(notes(), { target: { value } });
  const advance = async (ms: number) => {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  };
  async function start() {
    vi.mocked(api.getInvoice).mockResolvedValue(draft());
    open('/invoices/i1/edit');
    await screen.findByDisplayValue('Design');
    expect(toggle()).not.toBeChecked();
    fireEvent.click(toggle());
    await screen.findByText(/Autosave is on/);
    expect(api.getInvoice).toHaveBeenCalledTimes(2);
    vi.useFakeTimers();
  }

  afterEach(() => { vi.useRealTimers(); });

  it('waits two quiet seconds, sends the final values, and keeps focus on the form', async () => {
    await start();
    vi.mocked(api.updateInvoice).mockResolvedValueOnce(draft('1', { notes: '9' }));
    notes().focus();
    for (let i = 0; i < 10; i++) {
      await advance(100);
      changeNote(String(i));
    }
    await advance(1999);
    expect(api.updateInvoice).not.toHaveBeenCalled();
    await advance(1);
    expect(api.updateInvoice).toHaveBeenCalledTimes(1);
    expect(api.updateInvoice).toHaveBeenCalledWith('i1', '0', expect.objectContaining({ notes: '9' }), expect.any(Function));
    expect(notes()).toHaveFocus();
    expect(screen.getByText('All changes saved')).toBeInTheDocument();
    await advance(5000);
    expect(api.updateInvoice).toHaveBeenCalledTimes(1);
  });

  it('coalesces typing during a delayed PUT, carrying the acknowledged revision', async () => {
    await start();
    let done!: (doc: Invoice) => void;
    vi.mocked(api.updateInvoice)
      .mockImplementationOnce(() => new Promise(resolve => { done = resolve; }))
      .mockResolvedValueOnce(draft('2', { notes: 'Final' }));
    changeNote('First');
    await advance(2000);
    for (const value of ['New', 'Typing', 'Final']) {
      changeNote(value);
      await advance(2300);
    }
    expect(api.updateInvoice).toHaveBeenCalledTimes(1);
    expect(api.updateInvoice).toHaveBeenCalledWith('i1', '0', expect.objectContaining({ notes: 'First' }), expect.any(Function));
    await act(async () => {
      done(draft('1', { notes: 'First' }));
      await Promise.resolve();
    });
    expect(notes()).toHaveValue('Final');
    await advance(1999);
    expect(api.updateInvoice).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(api.updateInvoice).toHaveBeenLastCalledWith('i1', '1', expect.objectContaining({ notes: 'Final' }), expect.any(Function));
    await advance(5000);
    expect(api.updateInvoice).toHaveBeenCalledTimes(2);
    expect(notes()).toHaveValue('Final');
  });

  it('ignores normalized no-ops and stops after invalid input without stealing focus', async () => {
    await start();
    const price = screen.getByLabelText('Unit price 1');
    fireEvent.change(price, { target: { value: '050.0' } });
    await advance(2300);
    expect(api.updateInvoice).not.toHaveBeenCalled();
    fireEvent.change(price, { target: { value: '' } });
    notes().focus();
    await advance(2300);
    expect(notes()).toHaveFocus();
    expect(toggle()).not.toBeChecked();
    expect(screen.getByText(/Autosave paused/)).toBeVisible();
    fireEvent.change(price, { target: { value: '60' } });
    await advance(2300);
    expect(api.updateInvoice).not.toHaveBeenCalled();
  });

  it('cancels a pending timer when disabled or submitted manually', async () => {
    await start();
    changeNote('First');
    await advance(1900);
    fireEvent.click(toggle());
    await advance(2000);
    expect(api.updateInvoice).not.toHaveBeenCalled();
    fireEvent.click(toggle());
    await advance(0);
    await advance(1999);
    vi.mocked(api.updateInvoice).mockRejectedValueOnce({ isAxiosError: true, response: { status: 400 } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await advance(5000);
    expect(api.updateInvoice).toHaveBeenCalledTimes(1);
    expect(toggle()).not.toBeChecked();
    expect(notes()).toHaveValue('First');
  });

  it('finishes a clean, autosaved draft without a redundant manual write', async () => {
    await start();
    const result = draft('1', { notes: 'Complete' });
    vi.mocked(api.updateInvoice).mockResolvedValue(result);
    vi.mocked(api.getInvoice).mockResolvedValue(result);
    changeNote('Complete');
    await advance(2000);
    expect(screen.getByText('All changes saved')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await advance(3000);
    expect(api.updateInvoice).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Notes')).toBeNull();
  });

  it('cancels on hide and checks the saved version before resuming', async () => {
    await start();
    changeNote('Mine');
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    try {
      visibility.mockReturnValue('hidden');
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(toggle()).not.toBeChecked();
      visibility.mockReturnValue('visible');
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await advance(3000);
      expect(api.updateInvoice).not.toHaveBeenCalled();
      vi.mocked(api.getInvoice).mockRejectedValueOnce(new Error('Failed check'));
      fireEvent.click(toggle());
      await advance(3100);
      expect(screen.getByText(/Could not verify the draft/)).toBeVisible();
      expect(toggle()).not.toBeChecked();
      vi.mocked(api.getInvoice).mockResolvedValueOnce(draft('1', { notes: 'Competing save' }));
      fireEvent.click(toggle());
      await advance(3100);
      expect(notes()).toHaveValue('Mine');
      expect(toggle()).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Review changes' })).toBeEnabled();
      expect(api.updateInvoice).not.toHaveBeenCalled();
    } finally {
      visibility.mockRestore();
    }
  });

  it('does not resume a timer if the user cancels leaving the draft', async () => {
    await start();
    changeNote('Mine');
    await advance(1890);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await advance(2500);
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await advance(2500);
    expect(toggle()).not.toBeChecked();
    expect(notes()).toHaveValue('Mine');
    expect(api.updateInvoice).not.toHaveBeenCalled();
  });

  it('can switch off while a PUT is pending without losing later edits or resuming', async () => {
    await start();
    let done!: (doc: Invoice) => void;
    vi.mocked(api.updateInvoice).mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
    changeNote('Sent');
    await advance(2000);
    changeNote('Newer');
    fireEvent.click(toggle());
    expect(screen.getByText(/last save may still finish/)).toBeVisible();
    await act(async () => {
      done(draft('1', { notes: 'Sent' }));
      await Promise.resolve();
    });
    await advance(5000);
    expect(api.updateInvoice).toHaveBeenCalledTimes(1);
    expect(notes()).toHaveValue('Newer');
    expect(toggle()).not.toBeChecked();
    vi.mocked(api.getInvoice).mockResolvedValueOnce(draft('1', { notes: 'Sent' }));
    vi.mocked(api.updateInvoice).mockResolvedValueOnce(draft('2', { notes: 'Newer' }));
    fireEvent.click(toggle());
    await advance(2000);
    expect(api.updateInvoice).toHaveBeenLastCalledWith('i1', '1', expect.objectContaining({ notes: 'Newer' }), expect.any(Function));
  });

  it('keeps the acknowledged version when the follow-up refresh fails', async () => {
    await start();
    vi.mocked(api.updateInvoice)
      .mockResolvedValueOnce(draft('1', { notes: 'First' }))
      .mockResolvedValueOnce(draft('2', { notes: 'Next' }));
    vi.mocked(api.getInvoice).mockRejectedValueOnce(new Error('Failed refresh'));
    changeNote('First');
    await advance(2000);
    await advance(100);
    expect(screen.getByText('All changes saved')).toBeVisible();
    expect(notes()).toHaveValue('First');
    expect(api.getInvoice).toHaveBeenCalledTimes(3);
    changeNote('Next');
    await advance(2000);
    expect(api.updateInvoice).toHaveBeenCalledTimes(2);
    expect(api.updateInvoice).toHaveBeenLastCalledWith('i1', '1', expect.objectContaining({ notes: 'Next' }), expect.any(Function));
  });

  it('never permits a delayed opt-in response to undo a later pause', async () => {
    await start();
    fireEvent.click(toggle());
    let complete!: (doc: Invoice) => void;
    vi.mocked(api.getInvoice).mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    fireEvent.click(toggle());
    changeNote('New');
    const check = vi.mocked(api.getInvoice).mock.calls.at(-1)?.[1];
    expect(check?.aborted).toBe(false);
    fireEvent.click(toggle());
    expect(check?.aborted).toBe(true);
    await act(async () => {
      complete(draft());
      await Promise.resolve();
    });
    await advance(2500);
    expect(toggle()).not.toBeChecked();
    expect(api.updateInvoice).not.toHaveBeenCalled();
  });
});
