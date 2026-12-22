import { z } from 'zod';
import { aggregate, isQueueCurrency } from '@/lib/receivableFormat';
import type { ApiEnvelope } from '@/types/api';
import type { components } from '@/types/invoices.generated';
import { api } from './client';

export type Range = { from: string; to: string };
export type CashActivity = components['schemas']['CashActivityResponse'];
export type CashEvent = CashActivity['events'][number];
const day = z.string().date();
const id = z.string().uuid().toLowerCase();
const currency = z.string().refine(isQueueCurrency);
const snapshot: z.ZodType<CashActivity> = z.object({
  from: day,
  to: day,
  readAt: z
    .string()
    .datetime()
    .refine((value) => Number.isFinite(Date.parse(value))),
  events: z
    .array(
      z.object({
        eventId: id,
        paymentId: id,
        invoiceId: id,
        invoiceNumber: z.string().refine((value) => value.trim().length > 0),
        kind: z.enum(['RECEIPT', 'REVERSAL']),
        method: z.enum(['BANK_TRANSFER', 'CARD', 'CASH', 'PAYPAL', 'OTHER']),
        occurredOn: day,
        hasReversal: z.boolean(),
        currency,
        amount: z.string().regex(/^(?!0\.00$)(0|[1-9]\d{0,12})\.\d{2}$/),
      }),
    )
    .max(10000),
  totals: z.array(
    z.object({
      currency,
      received: aggregate,
      reversed: aggregate,
      net: z.string().regex(/^(?!-0\.00$)-?(0|[1-9]\d*)\.\d{2}$/),
    }),
  ),
});

function cents(value: string) {
  return BigInt(value.replace('.', ''));
}

// A partial read can turn a tie into a false suggestion. Verify the whole report before sharing it.
function consistent({ events, totals }: CashActivity, range: Range) {
  const seen = new Set<string>();
  const payments = new Map<string, CashEvent>();
  const sums = new Map<string, { received: bigint; reversed: bigint }>();
  for (const event of events) {
    const key = event.kind + event.eventId;
    if (seen.has(key) || event.occurredOn < range.from || event.occurredOn > range.to) return false;
    seen.add(key);
    const receipt = event.kind === 'RECEIPT';
    if (receipt ? event.eventId !== event.paymentId : !event.hasReversal) return false;
    const other = payments.get(event.paymentId);
    if (
      other &&
      (event.invoiceId !== other.invoiceId ||
        event.invoiceNumber !== other.invoiceNumber ||
        event.currency !== other.currency ||
        event.method !== other.method ||
        event.hasReversal !== other.hasReversal)
    )
      return false;
    payments.set(event.paymentId, event);
    const sum = sums.get(event.currency) ?? { received: 0n, reversed: 0n };
    sum[receipt ? 'received' : 'reversed'] += cents(event.amount);
    sums.set(event.currency, sum);
  }
  for (const total of totals) {
    const sum = sums.get(total.currency);
    if (
      !sum ||
      cents(total.received) !== sum.received ||
      cents(total.reversed) !== sum.reversed ||
      cents(total.net) !== sum.received - sum.reversed
    )
      return false;
    sums.delete(total.currency);
  }
  return sums.size === 0;
}

export async function getCashActivity(
  { from, to }: Range,
  signal: AbortSignal,
): Promise<CashActivity> {
  const { data } = await api.get<ApiEnvelope<unknown>>('/api/v1/reports/cash-activity', {
    params: { from, to },
    signal,
  });
  const report = snapshot.safeParse(data.data);
  if (
    !report.success ||
    report.data.from !== from ||
    report.data.to !== to ||
    !consistent(report.data, { from, to })
  ) {
    throw new Error('Inconsistent cash activity');
  }
  return report.data;
}
