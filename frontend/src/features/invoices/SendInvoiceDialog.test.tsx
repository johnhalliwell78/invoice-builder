import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

import '@/i18n';

vi.mock('@/api/invoices', () => ({
  listInvoices: vi.fn(),
  getInvoice: vi.fn(),
  createInvoice: vi.fn(),
  updateInvoice: vi.fn(),
  deleteInvoice: vi.fn(),
  sendInvoice: vi.fn(),
  resendInvoice: vi.fn(),
  markPaid: vi.fn(),
  cancelInvoice: vi.fn(),
  fetchInvoicePdf: vi.fn(),
  getPublicInvoice: vi.fn(),
  getEmailPreview: vi.fn(),
}));

import { getEmailPreview, resendInvoice, sendInvoice } from '@/api/invoices';
import { SendInvoiceDialog } from './SendInvoiceDialog';

const PREVIEW = {
  draftRevision: '2',
  recipientEmail: 'billing@widget.example',
  subject: 'Invoice INV-1 from Acme',
  body: 'Hi, please find your invoice attached.',
};

function renderDialog(props: Partial<Parameters<typeof SendInvoiceDialog>[0]> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return render(
    <SendInvoiceDialog
      open
      onClose={() => undefined}
      draftRevision="2"
      invoiceId="inv-1"
      invoiceNumber="INV-1"
      defaultRecipient={null}
      {...props}
    />,
    { wrapper },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getEmailPreview).mockResolvedValue(PREVIEW);
  vi.mocked(sendInvoice).mockResolvedValue({} as never);
  vi.mocked(resendInvoice).mockResolvedValue({} as never);
});

describe('SendInvoiceDialog', () => {
  it('keeps typed overrides when the matching preview arrives late', async () => {
    let resolve!: (value: typeof PREVIEW) => void;
    vi.mocked(getEmailPreview).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const user = userEvent.setup();
    renderDialog();
    const submit = screen.getByRole('button', { name: 'Send' });
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText(/Recipient/), 'override@example.test');
    await user.type(screen.getByLabelText('Subject'), 'Custom subject');
    await user.type(screen.getByLabelText('CC'), 'cc@example.test');
    resolve(PREVIEW);
    await screen.findByDisplayValue(PREVIEW.body);
    expect(screen.getByLabelText(/Recipient/)).toHaveValue('override@example.test');
    expect(screen.getByLabelText('Subject')).toHaveValue('Custom subject');
    expect(screen.getByLabelText('CC')).toHaveValue('cc@example.test');
    expect(submit).toBeEnabled();
  });

  it('does not send to a removed address when the fresh preview has no recipient', async () => {
    const user = userEvent.setup();
    vi.mocked(getEmailPreview).mockResolvedValueOnce({ ...PREVIEW, recipientEmail: null });
    renderDialog({ defaultRecipient: 'obsolete@example.test' });
    await screen.findByDisplayValue(PREVIEW.subject);
    expect(document.querySelector('#send-recipient')).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(sendInvoice).not.toHaveBeenCalled();
  });

  it('blocks a mismatched preview and never sends using its newer revision', async () => {
    vi.mocked(getEmailPreview).mockResolvedValueOnce({ ...PREVIEW, draftRevision: '3' });
    renderDialog();
    expect(await screen.findByRole('alert')).toHaveTextContent(/review/i);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(sendInvoice).not.toHaveBeenCalled();
  });

  it('pins the opening revision while the surrounding detail refreshes', async () => {
    const view = renderDialog();
    await screen.findByDisplayValue(PREVIEW.subject);
    view.rerender(
      <SendInvoiceDialog open invoiceId="inv-1" invoiceNumber="INV-1" draftRevision="3"
        onClose={() => undefined} defaultRecipient={null} />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/review/i);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(sendInvoice).not.toHaveBeenCalled();
  });

  it('does not retry after a conflict and keeps the email for review', async () => {
    vi.mocked(sendInvoice).mockRejectedValueOnce({
      isAxiosError: true, response: { status: 409, data: { code: 'DRAFT_REVISION_CONFLICT' } },
    });
    const user = userEvent.setup();
    renderDialog();
    await screen.findByDisplayValue(PREVIEW.subject);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/review/i);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(screen.getByDisplayValue(PREVIEW.subject)).toBeInTheDocument();
    expect(sendInvoice).toHaveBeenCalledTimes(1);
  });

  it('rejects an offline attempt immediately without queuing delivery on reconnect', async () => {
    const user = userEvent.setup();
    renderDialog();
    await screen.findByDisplayValue(PREVIEW.subject);
    try {
      onlineManager.setOnline(false);
      await user.click(screen.getByRole('button', { name: 'Send' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/offline/i);
    } finally {
      onlineManager.setOnline(true);
    }
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(sendInvoice).not.toHaveBeenCalled();
  });

  it('requires a fresh review after an ambiguous delivery failure', async () => {
    vi.mocked(sendInvoice).mockRejectedValueOnce({ isAxiosError: true, response: { status: 502 } });
    const user = userEvent.setup();
    renderDialog();
    await screen.findByDisplayValue(PREVIEW.subject);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/unconfirmed/i);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(sendInvoice).toHaveBeenCalledTimes(1);
  });

  it.each([['send-subject', 255], ['send-message', 4000]] as const)(
    'identifies an overlong %s and sends only after correction',
    async (id, limit) => {
      const user = userEvent.setup();
      renderDialog();
      await screen.findByDisplayValue(PREVIEW.body);
      const field = document.getElementById(id)!;
      fireEvent.change(field, { target: { value: 'x'.repeat(limit + 1) } });
      await user.click(screen.getByRole('button', { name: 'Send' }));
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(field).toHaveAccessibleDescription(new RegExp(String(limit)));
      expect(sendInvoice).not.toHaveBeenCalled();
      fireEvent.change(field, { target: { value: 'Corrected' } });
      await user.click(screen.getByRole('button', { name: 'Send' }));
      expect(sendInvoice).toHaveBeenCalledOnce();
    },
  );

  it('prefills recipient, subject, and message from the email preview', async () => {
    renderDialog();
    expect(await screen.findByDisplayValue('Invoice INV-1 from Acme')).toBeInTheDocument();
    expect(screen.getByDisplayValue('billing@widget.example')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Hi, please find your invoice attached.')).toBeInTheDocument();
  });

  it('rejects an invalid CC address and does not submit', async () => {
    const user = userEvent.setup();
    renderDialog();
    await screen.findByDisplayValue('Invoice INV-1 from Acme');

    await user.type(screen.getByLabelText('CC'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText('One or more email addresses are invalid.')).toBeInTheDocument();
    expect(sendInvoice).not.toHaveBeenCalled();
  });

  it('submits parsed CC/BCC lists with the payload', async () => {
    const user = userEvent.setup();
    renderDialog();
    await screen.findByDisplayValue('Invoice INV-1 from Acme');

    await user.type(screen.getByLabelText('CC'), 'a@x.io, b@x.io');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() =>
      expect(sendInvoice).toHaveBeenCalledWith(
        'inv-1', '2',
        expect.objectContaining({
          recipientEmail: 'billing@widget.example',
          cc: ['a@x.io', 'b@x.io'],
        }),
        expect.any(Function),
      ),
    );
  });

  it('uses the resend mutation and title in resend mode', async () => {
    const user = userEvent.setup();
    renderDialog({ mode: 'resend' });
    await screen.findByDisplayValue('Invoice INV-1 from Acme');

    expect(screen.getByRole('dialog', { name: 'Resend INV-1' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Resend' }));

    await waitFor(() => expect(resendInvoice).toHaveBeenCalled());
    expect(sendInvoice).not.toHaveBeenCalled();
  });
});
