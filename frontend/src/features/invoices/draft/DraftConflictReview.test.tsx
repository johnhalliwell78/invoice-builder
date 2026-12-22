import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import '@/i18n';
import { previewTotals } from '@/api/invoices';
import { draft } from '@/test/drafts';
import { fromInvoice } from './values';
import DraftConflictReview from './DraftConflictReview';

vi.mock('@/hooks/useCustomers', () => ({ useCustomer: () => ({ data: { name: 'Client' } }) }));
vi.mock('@/api/invoices', () => ({ previewTotals: vi.fn() }));

const latest = draft('1', {
  total: '142.80', lineItems: [{ ...draft().lineItems[0], unitPrice: '60' }],
});
const review = {
  base: draft(), sequence: 2, mine: { ...fromInvoice(draft()), notes: 'Keep the note' }, latest,
};
const totals = { subtotal: '120.00', taxTotal: '22.80', discountAmount: '0.00', total: '142.80' };
const apply = vi.fn();
const back = vi.fn();
const subject = { review, onApply: apply, onBack: back, stale: false };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(previewTotals).mockResolvedValue(totals);
});

it('suggests independent changes, previews the selected result and requires explicit Apply', async () => {
  const user = userEvent.setup();
  render(<DraftConflictReview {...subject} />);
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent('Original');
  expect(dialog).toHaveTextContent('Keep the note');
  const group = within(dialog).getByRole('group', { name: 'Customer, dates and line items' });
  expect(within(group).getByRole('radio', { name: 'Latest' })).toBeChecked();
  const notes = within(dialog).getByRole('group', { name: 'Notes' });
  expect(within(notes).getByRole('radio', { name: 'Mine' })).toBeChecked();
  const button = screen.getByRole('button', { name: 'Apply to form' });
  expect(button).toBeDisabled();
  await waitFor(() => expect(button).toBeEnabled());
  expect(screen.getByRole('status', { name: 'Selected result' })).toHaveTextContent('€142.80 EUR');
  expect(apply).not.toHaveBeenCalled();
  await user.click(button);
  expect(apply).toHaveBeenCalledWith({ ...fromInvoice(latest), notes: 'Keep the note' });
});

it('requires a decision for different descriptions even when totals match, then permits accepting latest', async () => {
  const user = userEvent.setup();
  const mine = { ...review.mine, notes: '', lineItems: [{ ...draft().lineItems[0], description: 'New terms' }] };
  const remote = draft('1', { lineItems: [{ ...draft().lineItems[0], description: 'New delivery' }] });
  render(<DraftConflictReview {...subject} review={{ ...review, mine, latest: remote }} />);
  expect(screen.getAllByRole('radio').every(radio => !(radio as HTMLInputElement).checked)).toBe(true);
  expect(screen.getByRole('button', { name: 'Apply to form' })).toBeDisabled();
  await user.tab();
  await user.keyboard('{ArrowRight}');
  const latestRadio = screen.getByRole('radio', { name: 'Latest' });
  expect(latestRadio).toBeChecked();
  const accept = screen.getByRole('button', { name: 'Accept latest version' });
  await waitFor(() => expect(accept).toBeEnabled());
  await user.click(accept);
  expect(apply).toHaveBeenCalledWith(fromInvoice(remote));
});

it('rejects an obsolete preview, blocks Apply after failure and cancels reads on Back', async () => {
  const user = userEvent.setup();
  let finish!: (result: typeof totals) => void;
  let previous!: AbortSignal;
  vi.mocked(previewTotals).mockImplementation((body, signal) => {
    if (body.lineItems[0].unitPrice === '60') {
      previous = signal;
      return new Promise(resolve => { finish = resolve; });
    }
    return Promise.reject(new Error('Unavailable'));
  });
  const view = render(<DraftConflictReview {...subject} />);
  await waitFor(() => expect(finish).toBeDefined());
  const group = screen.getByRole('group', { name: 'Customer, dates and line items' });
  await user.click(within(group).getByRole('radio', { name: 'Mine' }));
  expect(previous.aborted).toBe(true);
  await act(async () => { finish(totals); await Promise.resolve(); });
  expect(await screen.findByRole('button', { name: 'Retry preview' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Apply to form' })).toBeDisabled();
  await user.keyboard('{Escape}');
  expect(back).toHaveBeenCalledOnce();
  view.unmount();
  expect(apply).not.toHaveBeenCalled();
});

it('blocks an older resolution if the detail changes during review', async () => {
  const view = render(<DraftConflictReview {...subject} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Apply to form' })).toBeEnabled());
  view.rerender(<DraftConflictReview {...subject} stale />);
  expect(screen.getByRole('alert')).toHaveTextContent(/changed again/i);
  expect(screen.getByRole('button', { name: 'Apply to form' })).toBeDisabled();
  expect(apply).not.toHaveBeenCalled();
});

it('distinguishes customers with identical names before any choice is made', () => {
  const customerId = '00000000-0000-4000-8000-000000000002';
  render(<DraftConflictReview {...subject} review={{ ...review, latest: { ...latest, customerId } }} />);
  const group = screen.getByRole('group', { name: 'Customer, dates and line items' });
  expect(group).toHaveTextContent(review.base.customerId);
  expect(group).toHaveTextContent(customerId);
});

it('requires the local total too and recovers both previews without changing choices', async () => {
  const user = userEvent.setup();
  vi.mocked(previewTotals).mockRejectedValueOnce(new Error('No local result'));
  render(<DraftConflictReview {...subject} />);
  const retry = await screen.findByRole('button', { name: 'Retry preview' });
  const applyChoice = screen.getByRole('button', { name: 'Apply to form' });
  expect(applyChoice).toBeDisabled();
  await user.click(retry);
  await waitFor(() => expect(applyChoice).toBeEnabled());
  expect(apply).not.toHaveBeenCalled();
  expect(within(screen.getByRole('group', { name: 'Notes' })).getByRole('radio', { name: 'Mine' })).toBeChecked();
});
