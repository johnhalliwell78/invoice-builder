import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { classify } from './match';
import type { BankRow, Receipt, StatementStatus } from './protocol';

const options = { numRuns: 500, seed: 20261219 };
const range = { from: '2026-02-01', to: '2026-02-28' };
const page = { view: 'statement', filter: 'ALL', page: 0 } as const;

// Keep the key space small enough to regularly generate both directions of a tie.
const facts = fc.record({
  reference: fc.constantFrom('i', 'i', 'I', 'Ａ,"β'),
  amount: fc.constantFrom('0.01', '0.01', '9999999999999.99'),
  currency: fc.constantFrom('USD', 'EUR'),
  bookedOn: fc.constantFrom(range.from, range.to),
});
const lines = fc
  .array(
    fc.tuple(
      facts,
      fc.constantFrom('001', '1', '02', 't', 'T', 'a', 'b'),
      fc.integer({ min: 0, max: 8 }),
    ),
    { maxLength: 10 },
  )
  .map((input) =>
    input.map(
      ([key, transactionId, special], i): BankRow => ({
        ...key,
        record: i + 2,
        transactionId,
        amount: special === 0 ? '-' + key.amount : key.amount,
        bookedOn: special === 1 ? '2026-01-31' : key.bookedOn,
      }),
    ),
  );
const payments = fc.array(fc.tuple(facts, fc.boolean()), { maxLength: 10 }).map((input) =>
  input.map(
    ([key, hasReversal], i): Receipt => ({
      invoiceNumber: key.reference,
      invoiceId: key.reference,
      paymentId: 'p' + i,
      amount: key.amount,
      currency: key.currency,
      occurredOn: key.bookedOn,
      hasReversal,
    }),
  ),
);

function review(rows: BankRow[], receipts: Receipt[]) {
  const result = classify(rows, receipts, range).slice(page);
  if (result.view !== 'statement') throw new Error('Incorrect result view');
  return result.rows;
}

// Intentionally exhaustive. No serialized keys, maps or production helpers.
function oracle(row: BankRow, rows: BankRow[], receipts: Receipt[]): StatementStatus {
  if (rows.some((other) => other !== row && other.transactionId === row.transactionId))
    return 'DUPLICATE';
  if (
    BigInt(row.amount.replace('.', '')) < 0n ||
    row.bookedOn < range.from ||
    row.bookedOn > range.to
  )
    return 'EXCLUDED';
  const fits = rows.filter(
    (other) =>
      other.reference === row.reference &&
      other.amount === row.amount &&
      other.currency === row.currency &&
      other.bookedOn === row.bookedOn,
  );
  const matches = receipts.filter(
    (other) =>
      other.invoiceNumber === row.reference &&
      other.amount === row.amount &&
      other.currency === row.currency &&
      other.occurredOn === row.bookedOn,
  );
  if (matches.length === 0) return 'UNMATCHED';
  if (fits.length > 1 || matches.length > 1) return 'AMBIGUOUS';
  return matches[0].hasReversal ? 'REVIEW_REVERSED' : 'CANDIDATE';
}

describe('indexed matcher invariants', () => {
  it('agrees with an exhaustive search for every classification', () => {
    fc.assert(
      fc.property(lines, payments, (rows, receipts) => {
        expect(review(rows, receipts).map((row) => row.status)).toEqual(
          rows.map((row) => oracle(row, rows, receipts)),
        );
      }),
      options,
    );
  });

  it('preserves classifications by logical record for shuffled statements and receipts', () => {
    const shuffled = fc
      .tuple(lines, payments)
      .chain(([rows, receipts]) =>
        fc.tuple(
          fc.constant(rows),
          fc.constant(receipts),
          fc.shuffledSubarray(rows, { minLength: rows.length }),
          fc.shuffledSubarray(receipts, { minLength: receipts.length }),
        ),
      );
    fc.assert(
      fc.property(shuffled, ([rows, receipts, shuffledRows, shuffledReceipts]) => {
        const result = review(shuffledRows, shuffledReceipts).sort((a, b) => a.record - b.record);
        expect(result).toEqual(review(rows, receipts));
      }),
      options,
    );
  });

  it('conserves the inputs and never grants two candidates the same receipt', () => {
    fc.assert(
      fc.property(lines, payments, (rows, receipts) => {
        const result = review(rows, receipts);
        expect(result.map((row) => row.record)).toEqual(rows.map((row) => row.record));
        const candidates = result
          .filter((row) => row.status === 'CANDIDATE')
          .map((row) => row.receipt?.paymentId);
        expect(candidates).not.toContain(undefined);
        expect(new Set(candidates).size).toBe(candidates.length);
      }),
      options,
    );
  });

  it('leaves every statement outcome unchanged for additional receipts in another currency', () => {
    fc.assert(
      fc.property(lines, payments, (rows, receipts) => {
        const unrelated = receipts.map((r) => ({
          ...r,
          currency: 'CAD',
          paymentId: 'other-' + r.paymentId,
        }));
        expect(review(rows, [...receipts, ...unrelated])).toEqual(review(rows, receipts));
      }),
      options,
    );
  });

  it('revokes a unique candidate when a different ID competes for its exact tuple', () => {
    fc.assert(
      fc.property(facts, fc.string({ minLength: 1, maxLength: 10 }), (key, id) => {
        const row = { ...key, record: 2, transactionId: id };
        const receipt = {
          invoiceId: 'a',
          invoiceNumber: key.reference,
          paymentId: 'p',
          occurredOn: key.bookedOn,
          currency: key.currency,
          amount: key.amount,
          hasReversal: false,
        };
        expect(review([row], [receipt])[0].status).toBe('CANDIDATE');
        const other = { ...row, record: 3, transactionId: id + '2' };
        expect(review([row, other], [receipt]).map((r) => r.status)).toEqual([
          'AMBIGUOUS',
          'AMBIGUOUS',
        ]);
      }),
      options,
    );
  });
});

it('accounts for every receipt once and requires a reciprocal candidate for every pair', () => {
  fc.assert(
    fc.property(lines, payments, (rows, receipts) => {
      const index = classify(rows, receipts, range);
      const result = index.slice({ view: 'receipts', page: 0, filter: 'ALL' });
      if (result.view !== 'receipts') throw new Error('Incorrect result view');
      expect(result.rows.map((r) => r.paymentId)).toEqual(receipts.map((r) => r.paymentId));
      for (const payment of result.rows) {
        const matches = rows.filter(
          (r) =>
            r.bookedOn === payment.occurredOn &&
            r.amount === payment.amount &&
            r.reference === payment.invoiceNumber &&
            r.currency === payment.currency,
        );
        const pair = matches.find((r) => oracle(r, rows, receipts) === 'CANDIDATE');
        expect(payment.status).toBe(pair ? 'PAIRED' : matches.length ? 'REVIEW' : 'NO_LINE');
        expect(payment.record).toBe(pair?.record);
        expect(payment.lineCount).toBe(matches.length);
      }
    }),
    options,
  );
});
