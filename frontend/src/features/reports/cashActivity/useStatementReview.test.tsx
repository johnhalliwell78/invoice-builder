import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { CashActivity } from '@/api/cashActivity';
import { useAuthStore } from '@/store/authStore';
import {
  candidate,
  event,
  file,
  owner,
  range,
  receipt,
  reportFixture,
  snapshot,
  workers,
} from './reviewTestUtils';
import { useStatementReview } from './useStatementReview';

function mount() {
  const fixture = reportFixture();
  const hook = renderHook(() => useStatementReview(range, fixture.useReport()), {
    wrapper: fixture.wrapper,
  });
  return { ...fixture, ...hook };
}

it('compares once with the fresh transfer projection, even if a token rotates', async () => {
  const { result, fetchReport } = mount();
  fetchReport.mockResolvedValueOnce({
    ...snapshot,
    events: [
      { ...event, hasReversal: true },
      { ...event, method: 'CASH' },
      { ...event, kind: 'REVERSAL' },
    ],
  });
  act(() => {
    result.current.start(file);
    useAuthStore.getState().setAuth('renewed', owner);
  });
  await waitFor(() => expect(workers).toHaveLength(1));
  expect(workers[0].messages).toEqual([
    {
      type: 'start',
      runId: workers[0].runId,
      file,
      range,
      receipts: [{ ...receipt, hasReversal: true }],
    },
  ]);
  expect(fetchReport).toHaveBeenCalledTimes(1);
});

it('refuses a wrong scope and never substitutes the cached report on failure', async () => {
  const { result, fetchReport } = mount();
  fetchReport
    .mockResolvedValueOnce({ ...snapshot, from: '2026-01-30' })
    .mockRejectedValueOnce(new Error('private'));
  for (let i = 0; i < 2; ++i) {
    act(() => result.current.start(file));
    await waitFor(() =>
      expect(result.current.state).toMatchObject({ status: 'error', code: 'REPORT' }),
    );
  }
  expect(workers).toHaveLength(0);
  expect(fetchReport).toHaveBeenCalledTimes(2);
});

it('aborts the outstanding read on cancel, even if the delayed body eventually arrives', async () => {
  const { result, fetchReport } = mount();
  let finish!: (data: CashActivity) => void;
  fetchReport.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  act(() => result.current.start(file));
  act(() => result.current.cancel());
  expect(fetchReport.mock.calls[0][0].aborted).toBe(true);
  await act(() => Promise.resolve(finish(snapshot)));
  expect(workers).toHaveLength(0);
  expect(result.current.state.status).toBe('idle');
});

it('drops late replies, including a stale page and a failure from the previous run', async () => {
  const { result } = mount();
  act(() => result.current.start(file));
  await waitFor(() => expect(workers).toHaveLength(1));
  const first = workers[0];
  act(() => result.current.start(file));
  expect(first.terminated).toBe(true);
  await waitFor(() => expect(workers).toHaveLength(2));
  const current = workers[1];
  expect(current.runId).toBeGreaterThan(first.runId);
  current.ready();
  act(() => {
    result.current.requestPage({ view: 'statement', filter: 'CANDIDATE', page: 0 });
    result.current.requestPage({ view: 'statement', filter: 'DUPLICATE', page: 0 });
  });
  const [old, latest] = current.messages.slice(1);
  if (old.type !== 'page' || latest.type !== 'page') throw new Error('Expected page requests');
  current.send({
    type: 'page',
    runId: current.runId,
    requestId: latest.requestId,
    slice: { view: 'statement', filter: 'DUPLICATE', page: 0, rows: [] },
  });
  current.send({
    type: 'page',
    runId: current.runId,
    requestId: old.requestId,
    slice: { view: 'statement', filter: 'CANDIDATE', page: 0, rows: [candidate] },
  });
  first.send({ type: 'error', runId: first.runId, code: 'READ' });
  current.send({ type: 'error', runId: first.runId, code: 'READ' });
  act(() => first.onerror?.(new ErrorEvent('error')));
  expect(result.current.state).toMatchObject({
    status: 'ready',
    slice: { filter: 'DUPLICATE', rows: [] },
  });
});

it('retires suggestions synchronously on refresh, rematches the new snapshot and fails closed', async () => {
  const { client, fetchReport, result } = mount();
  act(() => result.current.start(file));
  await waitFor(() => expect(workers).toHaveLength(1));
  workers[0].ready();
  expect(result.current.state.status).toBe('ready');
  let finish!: (data: CashActivity) => void;
  fetchReport.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  act(() => {
    void client.invalidateQueries({ queryKey: ['reports'] });
  });
  expect(workers[0].terminated).toBe(true);
  expect(result.current.state.status).toBe('loading');
  workers[0].ready();
  expect(result.current.state.status).toBe('loading');
  await act(() =>
    Promise.resolve(finish({ ...snapshot, events: [{ ...event, hasReversal: true }] })),
  );
  expect(workers[1].messages[0]).toMatchObject({ file, receipts: [{ hasReversal: true }] });
  workers[1].ready([{ ...candidate, status: 'REVIEW_REVERSED' }]);
  expect(result.current.state).toMatchObject({
    status: 'ready',
    slice: { rows: [{ status: 'REVIEW_REVERSED' }] },
  });
  fetchReport.mockRejectedValueOnce(new Error('private'));
  await act(() => client.refetchQueries());
  expect(workers[1].terminated).toBe(true);
  expect(result.current.state).toMatchObject({ status: 'error', code: 'REPORT' });
  expect(fetchReport).toHaveBeenCalledTimes(3);
});

it('fences disconnected callbacks and a queued error across a tenant switch', async () => {
  const { result, fetchReport } = mount();
  const stale = result.current;
  act(() => stale.start(file));
  await waitFor(() => expect(workers).toHaveLength(1));
  act(() => useAuthStore.getState().setAuth('other', { ...owner, tenantId: 'B' }));
  expect(workers[0].terminated).toBe(true);
  workers[0].send({ type: 'error', runId: workers[0].runId, code: 'EMPTY' });
  act(() => stale.start(file));
  expect(fetchReport).toHaveBeenCalledTimes(1);
  expect(result.current.state.status).toBe('idle');
});

it('uses only the post-wake snapshot when a wake interrupts the comparison read', async () => {
  const { client, fetchReport, result } = mount();
  let finish!: (data: CashActivity) => void;
  fetchReport
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({ ...snapshot, events: [{ ...event, hasReversal: true }] });
  act(() => result.current.start(file));
  act(() => {
    void client.cancelQueries();
    void client.refetchQueries();
  });
  await waitFor(() => expect(workers).toHaveLength(1));
  await act(() => Promise.resolve(finish(snapshot)));
  expect(fetchReport.mock.calls[0][0].aborted).toBe(true);
  expect(workers).toHaveLength(1);
  expect(workers[0].messages[0]).toMatchObject({ file, receipts: [{ hasReversal: true }] });
  expect(fetchReport).toHaveBeenCalledTimes(2);
});

it('ignores a page action from the old table before and after a refreshed worker becomes ready', async () => {
  const { client, result } = mount();
  act(() => result.current.start(file));
  await waitFor(() => expect(workers).toHaveLength(1));
  workers[0].ready();
  const oldTable = result.current;
  const next = { view: 'receipts', filter: 'ALL', page: 0 } as const;
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['reports'] });
    oldTable.requestPage(next);
  });
  expect(workers[1].messages.map((m) => m.type)).toEqual(['start']);
  workers[1].ready();
  expect(result.current.state.status).toBe('ready');
  act(() => oldTable.requestPage(next));
  expect(workers[1].messages).toHaveLength(1);
  act(() => result.current.requestPage(next));
  expect(workers[1].messages[1]).toMatchObject({ type: 'page', requestId: 1, ...next });
});
