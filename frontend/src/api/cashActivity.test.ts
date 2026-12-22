import { afterEach, expect, it, vi } from 'vitest';
import { api } from './client';
import { getCashActivity } from './cashActivity';

const period = { from: '2026-02-01', to: '2026-02-28' };
const event = {
  eventId: '35387526-af2e-4fa6-92a8-ec2441207d85',
  paymentId: '35387526-af2e-4fa6-92a8-ec2441207d85',
  invoiceId: '18b54335-ef3e-4e36-8397-0634b826806d',
  invoiceNumber: 'B-2026-0001',
  kind: 'RECEIPT',
  method: 'BANK_TRANSFER',
  occurredOn: '2026-02-28',
  currency: 'EUR',
  amount: '1.01',
  hasReversal: false,
};
const totals = { currency: 'EUR', received: '1.01', reversed: '0.00', net: '1.01' };
const snapshot = { ...period, readAt: '2026-03-01T20:00:00Z', events: [event], totals: [totals] };
const signal = new AbortController().signal;
function read(data: unknown) {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { data } });
  return getCashActivity(period, signal);
}
afterEach(() => vi.restoreAllMocks());

it('requests a file-independent snapshot and passes cancellation', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { data: snapshot } });
  await expect(getCashActivity(period, signal)).resolves.toEqual(snapshot);
  expect(get).toHaveBeenCalledWith('/api/v1/reports/cash-activity', { params: period, signal });
});

it.each([
  { amount: 1.01 },
  { amount: '1.019' },
  { amount: '0.00' },
  { amount: '-0.01' },
  { amount: '10000000000000.01' },
  { currency: 'eur' },
  { hasReversal: undefined },
  { method: 'UNKNOWN' },
  { occurredOn: '2026-02-29' },
  { occurredOn: '2026-03-01' },
  { paymentId: event.invoiceId },
  { kind: 'REVERSAL' },
])('rejects invalid event %j', async (change) => {
  await expect(read({ ...snapshot, events: [{ ...event, ...change }] })).rejects.toThrow();
});

it.each([
  { from: '2026-02-02' },
  { readAt: 'yesterday' },
  { readAt: '2026-02-03T12:45:10+99:99' },
  { events: undefined },
  { events: [event, event] },
  { totals: [totals, totals] },
  { totals: [] },
  { totals: [{ ...totals, net: '1.00' }] },
  { totals: [{ ...totals, net: 1.01 }] },
  { totals: [{ ...totals, received: '1.01', currency: 'USD' }] },
])('rejects a wrong scope, duplicate or incomplete snapshot %j', async (change) => {
  await expect(read({ ...snapshot, ...change })).rejects.toThrow();
});

it('rejects an oversized snapshot', async () => {
  await expect(read({ ...snapshot, events: Array(10001).fill(event) })).rejects.toThrow();
});
it('keeps aggregate precision above 13 integer digits', async () => {
  const events = Array.from({ length: 11 }, (_, i) => {
    const id = event.eventId.slice(0, -2) + String(i).padStart(2, '0');
    return { ...event, eventId: id, paymentId: id, amount: i === 10 ? '0.09' : '9999999999999.99' };
  });
  const net = '99999999999999.99';
  const data = { ...snapshot, events, totals: [{ ...totals, net, received: net }] };
  await expect(read(data)).resolves.toEqual(data);
});

it('a change of UUID case cannot conceal a reversal from its receipt', async () => {
  const reversal = {
    ...event,
    kind: 'REVERSAL',
    eventId: event.invoiceId,
    paymentId: event.paymentId.toUpperCase(),
    hasReversal: true,
  };
  await expect(
    read({
      ...snapshot,
      events: [event, reversal],
      totals: [{ ...totals, reversed: '1.01', net: '0.00' }],
    }),
  ).rejects.toThrow();
});
