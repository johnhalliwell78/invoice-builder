import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { useAuthStore } from '@/store/authStore';
import {
  candidate,
  counts,
  file,
  owner,
  range,
  receipt,
  reportFixture,
  workers,
} from './reviewTestUtils';
import { StatementReview } from './StatementReview';

function mount() {
  const fixture = reportFixture();
  function Page({ from = range.from }: { from?: string }) {
    const period = { ...range, from };
    return <StatementReview range={period} report={fixture.useReport(period)} />;
  }
  const app = render(<Page />, { wrapper: fixture.wrapper });
  const user = userEvent.setup();
  const input = () => screen.getByLabelText('Statement CSV');
  const button = (name: string) => screen.getByRole('button', { name });
  async function compare() {
    const before = workers.length;
    await user.upload(input(), file);
    await user.click(button('Compare'));
    await waitFor(() => expect(workers.length).toBe(before + 1));
    return workers[before];
  }
  return {
    ...fixture,
    ...app,
    user,
    input,
    button,
    compare,
    changeRange: () => app.rerender(<Page from="2026-02-02" />),
  };
}

it('renders source facts as text, explains the result and links only the booked invoice', async () => {
  const { compare, button, user, input } = mount();
  expect(button('Compare')).toBeDisabled();
  const worker = await compare();
  worker.ready([{ ...candidate, transactionId: '<mark>T1</mark>' }]);
  const table = screen.getByRole('table', { name: 'Statement rows' });
  expect(table).toHaveTextContent('<mark>T1</mark>');
  expect(table.querySelector('mark')).toBeNull();
  expect(table).toHaveTextContent('€100.00');
  expect(table).toHaveTextContent('Feb 2, 2026');
  expect(table).toHaveTextContent('Candidate');
  expect(screen.getByRole('link', { name: 'INV-01' })).toHaveAttribute(
    'href',
    '/invoices/' + receipt.invoiceId,
  );
  expect(screen.getByRole('status')).toHaveTextContent('12:34:56 UTC');
  await user.click(button('Clear'));
  expect(input()).toHaveValue('');
  expect(input()).toHaveFocus();
  expect(screen.queryByRole('table')).toBeNull();
  expect(worker.terminated).toBe(true);
});

it('requests pages and reason filters locally and resets pagination when filtering', async () => {
  const { compare, button, user, fetchReport } = mount();
  const worker = await compare();
  worker.ready([candidate], {
    ...counts,
    statement: { ...counts.statement, CANDIDATE: 25, AMBIGUOUS: 1 },
  });
  await user.click(button('Next page'));
  const next = worker.messages[1];
  if (next.type !== 'page') throw new Error('Expected page request');
  expect(next).toMatchObject({ view: 'statement', filter: 'ALL', page: 1 });
  const rows = [
    {
      ...candidate,
      transactionId: 'T2',
      status: 'AMBIGUOUS' as const,
      receipt: undefined,
      receiptCount: 2,
    },
  ];
  worker.send({
    type: 'page',
    runId: worker.runId,
    requestId: next.requestId,
    slice: { view: 'statement', filter: 'ALL', page: 1, rows },
  });
  expect(screen.getByRole('table')).toHaveTextContent('Ambiguous');
  expect(screen.queryByRole('link')).toBeNull();
  expect(button('Next page')).toBeDisabled();
  await user.selectOptions(screen.getByLabelText('Review status'), 'AMBIGUOUS');
  expect(worker.messages[2]).toMatchObject({ view: 'statement', filter: 'AMBIGUOUS', page: 0 });
  expect(fetchReport).toHaveBeenCalledTimes(1);
});

it('discards a selection returned by the old picker after a tenant change', () => {
  const { input, button, fetchReport } = mount();
  const old = input();
  act(() => useAuthStore.getState().setAuth('second', { ...owner, tenantId: 'B' }));
  fireEvent.change(old, { target: { files: [file] } });
  expect(input()).not.toBe(old);
  expect(button('Compare')).toBeDisabled();
  expect(fetchReport).not.toHaveBeenCalled();
});

it.each(['cancel', 'replace', 'period', 'logout', 'pagehide', 'unmount'])(
  'clears the run on %s before any late result can paint',
  async (action) => {
    const { input, compare, button, user, changeRange, unmount } = mount();
    const worker = await compare();
    if (action === 'cancel') await user.click(button('Cancel'));
    if (action === 'replace') await user.upload(input(), new File(['next'], 'next.csv'));
    if (action === 'period') changeRange();
    if (action === 'logout') act(() => useAuthStore.getState().clearAuth());
    if (action === 'pagehide') fireEvent(window, new Event('pagehide'));
    if (action === 'unmount') unmount();
    expect(worker.terminated).toBe(true);
    worker.ready();
    expect(screen.queryByRole('table')).toBeNull();
    if (action !== 'unmount' && action !== 'replace') expect(input()).toHaveValue('');
    if (action === 'cancel') expect(input()).toHaveFocus();
  },
);

it('rejects partial results and localizes safe record errors', async () => {
  const { compare } = mount();
  const worker = await compare();
  worker.send({ type: 'error', runId: worker.runId, code: 'AMOUNT', record: 7 });
  expect(screen.getByRole('alert')).toHaveTextContent(/record 7/i);
  expect(screen.getByRole('alert')).toHaveTextContent(/amount/i);
  worker.ready();
  expect(screen.queryByRole('table')).toBeNull();
  expect(worker.terminated).toBe(true);
});

it('retains a usable report and safe message if the browser cannot create the worker', async () => {
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        throw new Error('private');
      }
    },
  );
  const { input, button, user } = mount();
  await user.upload(input(), file);
  await user.click(button('Compare'));
  expect(await screen.findByRole('alert')).not.toHaveTextContent('private');
  expect(button('Clear')).toBeEnabled();
});

it('preserves the debit sign below one unit and explains each exclusion', async () => {
  const { compare } = mount();
  const worker = await compare();
  const excluded = { ...candidate, status: 'EXCLUDED' as const, receipt: undefined };
  worker.ready([
    { ...excluded, amount: '-0.01', exclusion: 'DEBIT' },
    { ...excluded, bookedOn: '2026-01-31', record: 3, exclusion: 'OUT_OF_RANGE' },
  ]);
  const rows = screen.getAllByRole('row');
  expect(rows[1]).toHaveTextContent('−€0.01');
  expect(rows[1]).toHaveTextContent(/debit/i);
  expect(rows[2]).toHaveTextContent(/outside the selected period/i);
  expect(screen.queryAllByRole('link')).toHaveLength(0);
});

it('partitions receipts by ID, preserves the original currency and shows reversal warnings separately', async () => {
  const { compare, user, button, fetchReport } = mount();
  const worker = await compare();
  worker.ready([candidate], { ...counts, receipts: { PAIRED: 1, REVIEW: 1, NO_LINE: 1 } });
  await user.click(button('Receipt coverage'));
  const coverage = worker.messages[1];
  if (coverage.type !== 'page') throw new Error('Expected receipt page');
  expect(coverage).toMatchObject({ filter: 'ALL', view: 'receipts', page: 0 });
  const missing = {
    ...receipt,
    paymentId: 'missing-id',
    invoiceNumber: 'INV-02',
    amount: '60.00',
    status: 'NO_LINE' as const,
    lineCount: 0,
  };
  worker.send({
    type: 'page',
    runId: worker.runId,
    requestId: coverage.requestId,
    slice: {
      view: 'receipts',
      filter: 'ALL',
      page: 0,
      rows: [
        { ...receipt, status: 'PAIRED', lineCount: 1, record: 2 },
        {
          ...receipt,
          paymentId: 'review-id',
          currency: 'USD',
          hasReversal: true,
          status: 'REVIEW',
          lineCount: 2,
        },
        missing,
      ],
    },
  });
  const table = screen.getByRole('table', { name: 'Receipt coverage' });
  expect(table).toHaveTextContent('Paired');
  expect(table).toHaveTextContent('Record 2');
  expect(table).toHaveTextContent('Has a reversal');
  expect(table).toHaveTextContent('$100.00');
  expect(table).toHaveTextContent('€60.00');
  for (const id of [receipt.paymentId, 'review-id', 'missing-id'])
    expect(screen.getAllByText(id)).toHaveLength(1);
  expect(screen.getAllByRole('link')).toHaveLength(3);
  await user.selectOptions(screen.getByLabelText('Review status'), 'NO_LINE');
  const filtered = worker.messages[2];
  if (filtered.type !== 'page') throw new Error('Expected filtered receipts');
  expect(filtered).toMatchObject({ view: 'receipts', filter: 'NO_LINE', page: 0 });
  worker.send({
    type: 'page',
    runId: worker.runId,
    requestId: filtered.requestId,
    slice: { view: 'receipts', filter: 'NO_LINE', page: 0, rows: [missing] },
  });
  expect(table).toHaveTextContent('No line');
  expect(table).not.toHaveTextContent('review-id');
  await user.click(button('Statement rows'));
  expect(worker.messages[3]).toMatchObject({ view: 'statement', filter: 'ALL', page: 0 });
  expect(fetchReport).toHaveBeenCalledTimes(1);
});
