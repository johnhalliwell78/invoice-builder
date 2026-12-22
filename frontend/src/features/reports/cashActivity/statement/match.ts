import {
  PAGE_SIZE,
  receiptStatuses,
  statementStatuses,
  type BankRow,
  type Counts,
  type Page,
  type Range,
  type Receipt,
  type Slice,
  type StatementRow,
  type CoverageRow,
} from './protocol';

export interface ReviewIndex {
  counts: Counts;
  slice(page: Page): Slice;
}

interface Group {
  lineCount: number;
  receiptCount: number;
  receipt?: Receipt;
  pairedRecord?: number;
}

function exclusion(row: BankRow, range: Range) {
  if (row.amount.startsWith('-')) return 'DEBIT';
  if (row.bookedOn < range.from || row.bookedOn > range.to) return 'OUT_OF_RANGE';
}

function explain(
  line: BankRow,
  duplicate: boolean,
  group: Group | undefined,
  range: Range,
): StatementRow {
  const row = {
    ...line,
    lineCount: group?.lineCount ?? 0,
    receiptCount: group?.receiptCount ?? 0,
  };
  if (duplicate) return { ...row, status: 'DUPLICATE' };
  if (!group) return { ...row, status: 'EXCLUDED', exclusion: exclusion(line, range) };
  if (!group.receipt) return { ...row, status: 'UNMATCHED' };
  if (group.receiptCount !== 1 || group.lineCount !== 1) return { ...row, status: 'AMBIGUOUS' };
  const receipt = group.receipt;
  return { ...row, status: receipt.hasReversal ? 'REVIEW_REVERSED' : 'CANDIDATE', receipt };
}

// Each filtered page is a bounded slice, even for 10,000 identical tuples.
function indexRows<Status extends string, Row extends { status: Status }>(
  rows: Row[],
  statuses: readonly Status[],
) {
  const buckets = new Map<string, Row[]>();
  for (const row of rows) {
    const bucket = buckets.get(row.status);
    if (bucket) bucket.push(row);
    else buckets.set(row.status, [row]);
  }
  const counts = Object.fromEntries(
    statuses.map((status) => [status, buckets.get(status)?.length ?? 0]),
  ) as Record<Status, number>;
  return {
    counts,
    slice(filter: Status | 'ALL', page: number) {
      const start = page * PAGE_SIZE;
      const selected = filter === 'ALL' ? rows : (buckets.get(filter) ?? []);
      return selected.slice(start, start + PAGE_SIZE);
    },
  };
}

// Receipts are projected from the complete, validated report for this range.
// Retain just one example per key. Tied groups never expose an arbitrary receipt.
export function classify(rows: BankRow[], receipts: Receipt[], range: Range): ReviewIndex {
  const ids = new Map<string, number>();
  const groups = new Map<string, Group>();
  function groupFor(reference: string, day: string, currency: string, amount: string) {
    const key = JSON.stringify([reference, day, currency, amount]);
    let group = groups.get(key);
    if (!group) {
      group = { lineCount: 0, receiptCount: 0 };
      groups.set(key, group);
    }
    return group;
  }

  const lineGroups = rows.map((row) => {
    ids.set(row.transactionId, (ids.get(row.transactionId) ?? 0) + 1);
    if (exclusion(row, range)) return;
    const group = groupFor(row.reference, row.bookedOn, row.currency, row.amount);
    // Even a duplicate ID must block a competing row from claiming a receipt.
    group.lineCount++;
    return group;
  });
  const receiptGroups = receipts.map((receipt) => {
    const group = groupFor(
      receipt.invoiceNumber,
      receipt.occurredOn,
      receipt.currency,
      receipt.amount,
    );
    group.receiptCount++;
    group.receipt = receipt;
    return group;
  });

  const lines = rows.map((line, i) => {
    const group = lineGroups[i];
    const result = explain(line, ids.get(line.transactionId) !== 1, group, range);
    if (group && result.status === 'CANDIDATE') group.pairedRecord = line.record;
    return result;
  });
  const coverage = receipts.map((receipt, i): CoverageRow => {
    const { lineCount, pairedRecord } = receiptGroups[i];
    if (pairedRecord !== undefined)
      return { ...receipt, status: 'PAIRED', lineCount, record: pairedRecord };
    return { ...receipt, status: lineCount ? 'REVIEW' : 'NO_LINE', lineCount };
  });
  const statement = indexRows(lines, statementStatuses);
  const transfers = indexRows(coverage, receiptStatuses);
  return {
    counts: { statement: statement.counts, receipts: transfers.counts },
    slice(page) {
      if (page.view === 'statement')
        return { ...page, rows: statement.slice(page.filter, page.page) };
      return { ...page, rows: transfers.slice(page.filter, page.page) };
    },
  };
}
