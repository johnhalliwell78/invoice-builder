import { describe, expect, it } from 'vitest';
import { classify } from './match';
import { parseStatement } from './parse';
import { projectReceipts, type BankRow, type Receipt } from './protocol';

const range = { from: '2026-02-01', to: '2026-02-28' };
const sample = parseStatement(`transaction_id,booked_on,reference,amount,currency
T1,2026-02-02,INV-2026-0001,100.00,EUR
T2,2026-02-03,INV-2026-0002,50.00,EUR
T3,2026-02-04,INV-2026-0003,25.00,EUR
T3,2026-02-04,INV-2026-0003,25.00,EUR
T4,2026-02-05,INV-2026-0004,75.00,EUR
T5,2026-02-06,INV-2026-0005,40.00,USD
T6,2026-02-07,INV-2026-0099,99.00,EUR
T7,2026-02-07,INV-2026-0006,60.00,USD
T8,2026-02-01,INV-2026-0098,-30.00,EUR`);

function payment(row: BankRow, paymentId: string): Receipt {
  return {
    paymentId,
    invoiceId: 'id-' + row.reference,
    invoiceNumber: row.reference,
    occurredOn: row.bookedOn,
    amount: row.amount,
    currency: row.currency,
    hasReversal: false,
  };
}

const receipts = [
  payment(sample[0], 'a'),
  payment(sample[1], 'b'),
  payment(sample[1], 'c'),
  payment(sample[2], 'd'),
  { ...payment(sample[4], 'e'), hasReversal: true },
  payment(sample[5], 'f'),
  { ...payment(sample[7], 'g'), currency: 'EUR' },
];
const all = { view: 'statement', filter: 'ALL', page: 0 } as const;

describe('statement review', () => {
  it('explains all nine outcomes, linking only unique reciprocal pairs', () => {
    const index = classify(sample, receipts, range);
    expect(index.counts.statement).toEqual({
      CANDIDATE: 2,
      AMBIGUOUS: 1,
      DUPLICATE: 2,
      REVIEW_REVERSED: 1,
      UNMATCHED: 2,
      EXCLUDED: 1,
    });
    const { rows } = index.slice(all);
    expect(rows.map((row) => row.status)).toEqual([
      'CANDIDATE',
      'AMBIGUOUS',
      'DUPLICATE',
      'DUPLICATE',
      'REVIEW_REVERSED',
      'CANDIDATE',
      'UNMATCHED',
      'UNMATCHED',
      'EXCLUDED',
    ]);
    expect(rows[0]).toMatchObject({ receipt: receipts[0], lineCount: 1, receiptCount: 1 });
    expect(rows[1]).toMatchObject({ receiptCount: 2 });
    expect(rows[1]).not.toHaveProperty('receipt');
    expect(rows[4]).toMatchObject({ receipt: receipts[4] });
    expect(rows[8]).toMatchObject({ exclusion: 'DEBIT' });
  });

  it('keeps both competitors ambiguous instead of claiming the first hit', () => {
    const rows = [sample[0], { ...sample[0], record: 3, transactionId: 't1' }];
    const index = classify(rows, [receipts[0]], range);
    expect(index.counts.statement.AMBIGUOUS).toBe(2);
    expect(index.slice(all).rows[1]).toMatchObject({ lineCount: 2, receiptCount: 1 });
  });

  it('counts conflicting duplicate IDs across excluded rows and blocks the competing line', () => {
    const rows = [
      sample[0],
      { ...sample[0], record: 3, transactionId: 'other' },
      { ...sample[8], transactionId: 'other' },
    ];
    const { rows: result } = classify(rows, [receipts[0]], range).slice(all);
    expect(result.map((row) => row.status)).toEqual(['AMBIGUOUS', 'DUPLICATE', 'DUPLICATE']);
  });

  it('includes the window endpoints, rejects outside dates and compares whole exact text', () => {
    const rows = [range.from, range.to, '2026-01-31', '2026-03-01'].map((bookedOn, i) => ({
      ...sample[0],
      record: i + 2,
      transactionId: String(i),
      bookedOn,
    }));
    const payments = [
      payment(rows[0], '1'),
      { ...payment(rows[1], '2'), invoiceNumber: 'INV-2026-00010' },
    ];
    const { rows: result } = classify(rows, payments, range).slice(all);
    expect(result.map((row) => row.status)).toEqual([
      'CANDIDATE',
      'UNMATCHED',
      'EXCLUDED',
      'EXCLUDED',
    ]);
    expect(result[2]).toMatchObject({ exclusion: 'OUT_OF_RANGE' });
  });

  it('projects bank receipts only and strips unrelated fields', () => {
    const receipt = { ...receipts[0], kind: 'RECEIPT', method: 'BANK_TRANSFER', eventId: 'unused' };
    expect(
      projectReceipts([
        receipt,
        { ...receipt, kind: 'REVERSAL' },
        ...['CARD', 'CASH', 'PAYPAL', 'OTHER'].map((method) => ({ ...receipt, method })),
      ]),
    ).toEqual([receipts[0]]);
  });

  it('filters before taking a page, preserving the original record numbers', () => {
    const rows = Array.from({ length: 53 }, (_, i) => ({
      ...sample[0],
      record: i + 2,
      transactionId: String(i),
      amount: i % 2 ? '-0.01' : '0.01',
    }));
    const index = classify(rows, [], range);
    expect(index.slice(all).rows).toHaveLength(25);
    expect(index.slice({ ...all, filter: 'UNMATCHED', page: 1 }).rows.map((r) => r.record)).toEqual(
      [52, 54],
    );
    expect(index.slice({ ...all, filter: 'EXCLUDED', page: 1 }).rows.map((r) => r.record)).toEqual([
      53,
    ]);
    expect(index.slice({ ...all, page: 3 }).rows).toEqual([]);
  });

  it('keeps 10k colliding lines and receipts bounded', () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => ({
      ...sample[0],
      record: i + 2,
      transactionId: String(i),
    }));
    const payments = rows.map((row) => payment(row, row.transactionId));
    const index = classify(rows, payments, range);
    expect(index.counts.statement.AMBIGUOUS).toBe(10_000);
    const slice = index.slice({ ...all, page: 399 });
    expect(slice.rows).toHaveLength(25);
    expect(slice.rows[24]).toMatchObject({ lineCount: 10000, receiptCount: 10000 });
    expect(slice.rows[24]).not.toHaveProperty('receipt');
  });
});

const coverage = { view: 'receipts', filter: 'ALL', page: 0 } as const;

describe('recorded transfer coverage', () => {
  // fast-check seed 20261219, path 0:0:1:1, shrunk to one receipt.
  it('retains a lone receipt when no statement lines are eligible', () => {
    const receipt = {
      invoiceNumber: 'i',
      invoiceId: 'i',
      paymentId: 'p0',
      amount: '0.01',
      currency: 'USD',
      occurredOn: '2026-02-01',
      hasReversal: false,
    };
    expect(classify([], [receipt], range).slice(coverage).rows).toEqual([
      { ...receipt, status: 'NO_LINE', lineCount: 0 },
    ]);
  });

  it('partitions the sample, including both equal partials, duplicates and the reversed payment', () => {
    const index = classify(sample, receipts, range);
    expect(index.counts.receipts).toEqual({ PAIRED: 2, REVIEW: 4, NO_LINE: 1 });
    const { rows } = index.slice(coverage);
    expect(rows.map((row) => row.status)).toEqual([
      'PAIRED',
      'REVIEW',
      'REVIEW',
      'REVIEW',
      'REVIEW',
      'PAIRED',
      'NO_LINE',
    ]);
    expect(rows[0]).toMatchObject({ record: 2, lineCount: 1 });
    expect(rows[3]).toMatchObject({ lineCount: 2 });
    expect(rows[4]).toMatchObject({ hasReversal: true, lineCount: 1 });
    expect(rows[4]).not.toHaveProperty('record');
    expect(index.slice({ ...coverage, filter: 'NO_LINE' }).rows).toEqual([
      { ...receipts[6], status: 'NO_LINE', lineCount: 0 },
    ]);
  });

  it('retains a duplicate-only conflict and treats a debit as absent', () => {
    const rows = [sample[0], { ...sample[8], transactionId: 'T1' }];
    const index = classify(
      rows,
      [receipts[0], payment({ ...sample[8], amount: '30.00' }, 'debit')],
      range,
    );
    expect(index.slice(coverage).rows.map((row) => row.status)).toEqual(['REVIEW', 'NO_LINE']);
  });

  it('paginates only bank receipts, once per payment', () => {
    const transfers = Array.from({ length: 51 }, (_, i) => ({
      ...receipts[0],
      paymentId: 'p' + i,
      kind: 'RECEIPT',
      method: 'BANK_TRANSFER',
    }));
    const projected = projectReceipts([...transfers, { ...transfers[0], method: 'CARD' }]);
    const index = classify([], projected, range);
    expect(index.counts.receipts).toEqual({ PAIRED: 0, REVIEW: 0, NO_LINE: 51 });
    expect(index.slice({ ...coverage, page: 2, filter: 'NO_LINE' }).rows).toEqual([
      { ...projected[50], status: 'NO_LINE', lineCount: 0 },
    ]);
  });
});
