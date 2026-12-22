import { afterEach, expect, it, vi } from 'vitest';
import { defaults, queue, row } from '@/test/receivables';
import { api } from './client';
import { getReceivables } from './receivables';

afterEach(() => vi.restoreAllMocks());

function fetchQueue(data: unknown, currency = 'EUR') {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { data } });
  return getReceivables({ ...defaults, currency }, new AbortController().signal);
}

it.each([
  { amountDue: undefined },
  { amountDue: 50 },
  { total: '100.005' },
  { creditedAmount: '-1.00' },
  { amountPaid: '99999999999999.99' },
  { currency: 'USD' },
  { dueDate: '2026-02-31' },
])('rejects an invalid invoice projection %j', async (change) => {
  await expect(fetchQueue({ ...queue, rows: [{ ...row, ...change }] })).rejects.toThrow();
});

it('rejects a response in another currency even if its rows agree', async () => {
  await expect(fetchQueue(queue, 'USD')).rejects.toThrow();
});

it.each([99, '2.003', '12.1', '-10.00', '1e3'])('rejects non-ledger aggregate %j', async (open) => {
  await expect(
    fetchQueue({ ...queue, summaries: [{ ...queue.summaries[0], open }] }),
  ).rejects.toThrow();
});

it('keeps wider aggregates as decimal strings', async () => {
  const data = { ...queue, summaries: [{ ...queue.summaries[0], open: '99999999999999.99' }] };
  await expect(fetchQueue(data)).resolves.toEqual(data);
});
