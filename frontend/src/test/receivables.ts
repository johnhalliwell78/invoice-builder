export const row = {
  id: '00000000-0000-4000-8000-000000000101',
  number: 'INV-101',
  customerName: 'Acme',
  dueDate: '2026-11-17',
  daysPastDue: 31,
  bucket: 'D31_60',
  currency: 'EUR',
  total: '100.00',
  amountPaid: '30.00',
  creditedAmount: '20.00',
  amountDue: '50.00',
} as const;

export const current = {
  ...row,
  id: '00000000-0000-4000-8000-000000000102',
  number: 'INV-102',
  customerName: 'Studio',
  dueDate: '2026-12-18',
  daysPastDue: 0,
  bucket: 'CURRENT',
  total: '40.00',
  amountPaid: '0.00',
  creditedAmount: '0.00',
  amountDue: '40.00',
} as const;

export const queue = {
  businessDate: '2026-12-18',
  currency: 'EUR',
  summaries: [
    { currency: 'EUR', open: '90.00', pastDue: '50.00' },
    { currency: 'USD', open: '70.00', pastDue: '70.00' },
  ],
  buckets: [
    { key: 'CURRENT' as const, count: 1, amount: '40.00' },
    { key: 'D1_30' as const, count: 0, amount: '0.00' },
    { key: 'D31_60' as const, count: 1, amount: '50.00' },
    { key: 'D61_90' as const, count: 0, amount: '0.00' },
    { key: 'D91_PLUS' as const, count: 0, amount: '0.00' },
  ],
  page: 0,
  size: 25,
  totalElements: 2,
  rows: [row, current],
};

export const emptyQueue = {
  ...queue,
  summaries: [],
  rows: [],
  totalElements: 0,
  buckets: queue.buckets.map((bucket) => ({ ...bucket, count: 0, amount: '0.00' })),
};

export const defaults = { bucket: 'ALL', page: 0, size: 25, sort: 'OLDEST' } as const;
