import { z } from 'zod';
import { aggregate, isQueueCurrency } from '@/lib/receivableFormat';
import type { ApiEnvelope } from '@/types/api';
import type { components } from '@/types/invoices.generated';
import { api } from './client';

export const agingBands = ['CURRENT', 'D1_30', 'D31_60', 'D61_90', 'D91_PLUS'] as const;
export const buckets = ['ALL', 'PAST_DUE', ...agingBands] as const;
export interface ReceivablesFilters {
  currency?: string;
  customerId?: string;
  bucket: (typeof buckets)[number];
  sort: 'OLDEST' | 'NEWEST';
  page: number;
  size: 25 | 50;
}

const currency = z.string().refine(isQueueCurrency);
const count = z.number().int().safe().nonnegative();
const amount = z.string().regex(/^(0|[1-9]\d{0,12})\.\d{2}$/);
const snapshot: z.ZodType<Receivables> = z.object({
  businessDate: z.string().date(),
  currency,
  // Legacy codes are disclosed in a warning. Selected currency and rows stay strict.
  summaries: z.array(
    z.object({
      currency: z.string().refine((code) => Array.from(code).length <= 3),
      open: aggregate,
      pastDue: aggregate,
    }),
  ),
  buckets: z
    .array(z.object({ key: z.enum(agingBands), count, amount: aggregate }))
    .length(agingBands.length)
    .refine((items) => new Set(items.map((item) => item.key)).size === agingBands.length),
  page: count,
  size: count,
  totalElements: count,
  rows: z.array(
    z.object({
      id: z.string().uuid(),
      number: z.string(),
      customerName: z.string(),
      dueDate: z.string().date(),
      daysPastDue: count,
      bucket: z.enum(agingBands),
      currency,
      total: amount,
      amountPaid: amount,
      creditedAmount: amount,
      amountDue: amount,
    }),
  ),
});

export type Receivables = components['schemas']['ReceivablesResponse'];
export type Receivable = Receivables['rows'][number];

export async function getReceivables(params: ReceivablesFilters, signal: AbortSignal) {
  const { data } = await api.get<ApiEnvelope<unknown>>('/api/v1/receivables', { params, signal });
  const result = snapshot.parse(data.data);
  if (
    (params.currency && result.currency !== params.currency) ||
    result.page !== params.page ||
    result.size !== params.size ||
    result.rows.some((row) => row.currency !== result.currency)
  ) {
    throw new Error('Inconsistent receivables snapshot');
  }
  return result;
}
