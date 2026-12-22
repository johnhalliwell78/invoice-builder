import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';

vi.mock('@/api/invoices', () => ({
  getPublicInvoice: vi.fn(),
  startPublicCheckout: vi.fn(),
}));

import { getPublicInvoice, startPublicCheckout, type PublicInvoiceView } from '@/api/invoices';
import PublicInvoicePage from './PublicInvoicePage';

const invoice = {
  issuer: { name: 'Acme GmbH', address: null, taxId: null },
  recipient: { name: 'Payer Co', address: null },
  invoiceNumber: 'INV-2026-0007',
  docType: 'INVOICE',
  status: 'SENT',
  currency: 'EUR',
  subtotal: '100.00',
  taxTotal: '19.00',
  discountAmount: '0.00',
  total: '119.00',
  amountPaid: '19.00',
  creditedAmount: '0.00',
  amountDue: '100.00',
  overpayment: '0.00',
  issueDate: '2026-07-01',
  dueDate: '2026-07-31',
  notes: null,
  terms: null,
  paymentEnabled: true,
  lineItems: [],
} satisfies PublicInvoiceView;

function renderPage(initialEntry = '/i/tok123') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/i/:token" element={<PublicInvoicePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  vi.mocked(getPublicInvoice).mockResolvedValue(invoice);
  vi.mocked(startPublicCheckout).mockResolvedValue('#checkout');
});

describe('PublicInvoicePage', () => {
  it('uses the server balance, credits, and localized issuer tax label', async () => {
    vi.mocked(getPublicInvoice).mockResolvedValue({
      ...invoice,
      issuer: { ...invoice.issuer, taxId: 'DE123' },
      creditedAmount: '20.00',
      amountDue: '80.00',
    });
    renderPage();
    expect(await screen.findByRole('button', { name: /Pay.*80\.00/ })).toBeInTheDocument();
    expect(screen.getByText('Credited').parentElement).toHaveTextContent('€20.00');
    expect(screen.getByText('Outstanding balance').parentElement).toHaveTextContent('€80.00');
    expect(screen.getByText('Tax ID')).toBeInTheDocument();
  });

  it('never offers a zero balance for checkout and explains excess cash', async () => {
    vi.mocked(getPublicInvoice).mockResolvedValue({
      ...invoice, amountPaid: '120.00', amountDue: '0.00', overpayment: '1.00',
    });
    renderPage();
    await screen.findByText(/INV-2026-0007/);
    expect(screen.queryByRole('button', { name: /Pay/i })).not.toBeInTheDocument();
    expect(screen.getByText('Overpayment').parentElement).toHaveTextContent('€1.00');
  });

  it('offers to pay the outstanding balance, not the full total', async () => {
    renderPage();

    // 119.00 total minus 19.00 already paid.
    expect(await screen.findByRole('button', { name: /100/ })).toBeInTheDocument();
  });

  it('starts a checkout session for the invoice token when clicked', async () => {
    const user = userEvent.setup();
    renderPage();
    const payButton = await screen.findByRole('button', { name: /100/ });

    await user.click(payButton);

    await waitFor(() => expect(startPublicCheckout).toHaveBeenCalledWith('tok123'));
  });

  it('hides the pay button when online payment is unavailable', async () => {
    vi.mocked(getPublicInvoice).mockResolvedValue({ ...invoice, paymentEnabled: false });
    renderPage();

    await screen.findByText(/INV-2026-0007/);
    expect(screen.queryByRole('button', { name: /Pay/i })).not.toBeInTheDocument();
  });

  it('suppresses the pay button after returning from Stripe so a second click cannot double-charge', async () => {
    // A payment is in flight for this invoice (recorded when Pay was clicked).
    window.sessionStorage.setItem(
      'ib_pay_pending_tok123',
      JSON.stringify({ amountPaidBefore: '19.00' }),
    );
    renderPage('/i/tok123?payment=success');

    // The webhook lands a second or two after the redirect, so the invoice
    // still reads as unpaid. Re-offering "Pay" here is exactly how a shopper
    // gets charged twice — the button must stay hidden while we confirm.
    await screen.findByText(/Confirming your payment/i);
    expect(screen.queryByRole('button', { name: /Pay/i })).not.toBeInTheDocument();
  });

  it('keeps waiting when the invoice already had an earlier partial payment', async () => {
    // The invoice fixture already carries amountPaid 19.00. A guard that only
    // asked "is amountPaid > 0" would call this settled on the first poll and
    // re-arm the button ~1.5s after the shopper got back — a double charge.
    vi.useFakeTimers();
    try {
      window.sessionStorage.setItem(
        'ib_pay_pending_tok123',
        JSON.stringify({ amountPaidBefore: '19.00' }),
      );
      renderPage('/i/tok123?payment=success');
      await act(async () => { await vi.advanceTimersByTimeAsync(6000); });

      expect(screen.queryByRole('button', { name: /Pay/i })).not.toBeInTheDocument();
      expect(window.sessionStorage.getItem('ib_pay_pending_tok123')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('resumes the confirming state after a page reload instead of re-offering Pay', async () => {
    // No ?payment= param: this is a fresh load, as after a refresh. The
    // in-flight marker must still suppress the button.
    window.sessionStorage.setItem(
      'ib_pay_pending_tok123',
      JSON.stringify({ amountPaidBefore: '19.00' }),
    );
    renderPage('/i/tok123');

    await screen.findByText(/Confirming your payment/i);
    expect(screen.queryByRole('button', { name: /Pay/i })).not.toBeInTheDocument();
  });

  it('clears the in-flight marker once the ledger confirms', async () => {
    vi.useFakeTimers();
    try {
      window.sessionStorage.setItem(
        'ib_pay_pending_tok123',
        JSON.stringify({ amountPaidBefore: '19.00' }),
      );
      // The webhook has landed: more is paid than before the redirect.
      vi.mocked(getPublicInvoice).mockResolvedValue({ ...invoice, amountPaid: '119.00', amountDue: '0.00', paymentEnabled: false });
      renderPage('/i/tok123');
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });

      expect(window.sessionStorage.getItem('ib_pay_pending_tok123')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

it('does not display a fractional yen balance as zero', async () => {
  vi.mocked(getPublicInvoice).mockResolvedValue({
    ...invoice, currency: 'JPY', amountPaid: '118.88', amountDue: '0.12', paymentEnabled: false,
  });
  renderPage();
  expect((await screen.findByText('Outstanding balance')).parentElement).toHaveTextContent('¥0.12');
});

it('keeps confirming when another partial payment arrives before checkout is booked', async () => {
  vi.useFakeTimers();
  try {
    window.sessionStorage.setItem('ib_pay_pending_tok123', JSON.stringify({ amountPaidBefore: '19.00' }));
    vi.mocked(getPublicInvoice).mockResolvedValue({
      ...invoice, amountPaid: '20.00', amountDue: '99.00',
    });
    renderPage('/i/tok123?payment=success');
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(screen.queryByRole('button', { name: /Pay/i })).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem('ib_pay_pending_tok123')).not.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('suppresses checkout after a success redirect even if the browser lost its marker', async () => {
  renderPage('/i/tok123?payment=success');
  await screen.findByText(/INV-2026-0007/);
  expect(screen.queryByRole('button', { name: /Pay/i })).not.toBeInTheDocument();
  expect(window.sessionStorage.getItem('ib_pay_pending_tok123')).not.toBeNull();
});

it('does not redirect a recipient who already left the original invoice', async () => {
  let resolve!: (url: string) => void;
  const redirect = new Promise<string>(done => { resolve = done; });
  vi.mocked(startPublicCheckout).mockReturnValueOnce(redirect);
  const user = userEvent.setup();
  const page = renderPage();
  await user.click(await screen.findByRole('button', { name: /100/ }));
  expect(startPublicCheckout).toHaveBeenCalledWith('tok123');
  page.unmount();
  await act(async () => {
    resolve('#stale-checkout');
    await redirect;
  });
  expect(window.location.hash).not.toBe('#stale-checkout');
  expect(window.sessionStorage.getItem('ib_pay_pending_tok123')).toBeNull();
});

it('accepts legacy markers without parsing them and stops polling a cancelled invoice', async () => {
  window.sessionStorage.setItem('ib_pay_pending_tok123', '{truncated');
  vi.mocked(getPublicInvoice).mockResolvedValue({
    ...invoice, status: 'CANCELLED', amountDue: '0.00', overpayment: '19.00', paymentEnabled: false,
  });
  renderPage();
  await screen.findByText('Overpayment');
  await waitFor(() => expect(window.sessionStorage.getItem('ib_pay_pending_tok123')).toBeNull());
  expect(screen.queryByText(/Confirming your payment/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Pay/i })).not.toBeInTheDocument();
});

it('allows a new attempt after a cancelled checkout', async () => {
  window.sessionStorage.setItem('ib_pay_pending_tok123', '1');
  renderPage('/i/tok123?payment=cancelled');
  expect(await screen.findByRole('button', { name: /100/ })).toBeEnabled();
  expect(window.sessionStorage.getItem('ib_pay_pending_tok123')).toBeNull();
});

it('renders a legacy currency code without crashing the recipient page', async () => {
  vi.mocked(getPublicInvoice).mockResolvedValue({ ...invoice, currency: '1?!', paymentEnabled: false });
  renderPage();
  const row = (await screen.findByText('Outstanding balance')).parentElement;
  expect(row).toHaveTextContent('100.00');
  expect(row).toHaveTextContent('1?!');
});

it('keeps confirmation active on success when session storage is blocked', async () => {
  const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Blocked', 'SecurityError');
  });
  try {
    renderPage('/i/tok123?payment=success');
    await screen.findByText(/Confirming your payment/i);
    expect(screen.queryByRole('button', { name: /Pay/i })).not.toBeInTheDocument();
  } finally {
    blocked.mockRestore();
  }
});
