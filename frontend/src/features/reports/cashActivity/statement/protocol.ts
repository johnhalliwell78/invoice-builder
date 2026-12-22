export const PAGE_SIZE = 25;
export const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 10_000;

export const fields = ['transaction_id', 'booked_on', 'reference', 'amount', 'currency'] as const;
export type Field = (typeof fields)[number];
export type Delimiter = ',' | ';';
export interface Mapping {
  delimiter: Delimiter;
  columns: Record<Field, number>;
}

export interface Range {
  from: string;
  to: string;
}
export interface BankRow {
  record: number; // logical CSV record, header = 1
  transactionId: string;
  bookedOn: string;
  reference: string;
  amount: string;
  currency: string;
}
export interface Receipt {
  paymentId: string;
  invoiceId: string;
  invoiceNumber: string;
  occurredOn: string;
  amount: string;
  currency: string;
  hasReversal: boolean;
}

export const statementStatuses = [
  'CANDIDATE',
  'AMBIGUOUS',
  'DUPLICATE',
  'REVIEW_REVERSED',
  'UNMATCHED',
  'EXCLUDED',
] as const;
export const receiptStatuses = ['PAIRED', 'REVIEW', 'NO_LINE'] as const;
export type StatementStatus = (typeof statementStatuses)[number];
export type ReceiptStatus = (typeof receiptStatuses)[number];

export interface StatementRow extends BankRow {
  status: StatementStatus;
  exclusion?: 'DEBIT' | 'OUT_OF_RANGE';
  receipt?: Receipt; // only CANDIDATE and REVIEW_REVERSED
  lineCount: number;
  receiptCount: number;
}
export interface CoverageRow extends Receipt {
  status: ReceiptStatus;
  lineCount: number;
  record?: number; // paired statement record
}
export interface Counts {
  statement: Record<StatementStatus, number>;
  receipts: Record<ReceiptStatus, number>;
}
export type Page =
  | { view: 'statement'; filter: StatementStatus | 'ALL'; page: number }
  | { view: 'receipts'; filter: ReceiptStatus | 'ALL'; page: number };
export type Slice =
  | (Extract<Page, { view: 'statement' }> & { rows: StatementRow[] })
  | (Extract<Page, { view: 'receipts' }> & { rows: CoverageRow[] });

export const errorCodes = [
  'FILE_SIZE',
  'READ',
  'ENCODING',
  'EMPTY',
  'HEADER',
  'MAPPING',
  'CSV',
  'RECORD_SIZE',
  'ROW_LIMIT',
  'COLUMNS',
  'ID',
  'DATE',
  'REFERENCE',
  'AMOUNT',
  'CURRENCY',
  'WORKER',
] as const;
export type ErrorCode = (typeof errorCodes)[number];
export type WorkerRequest = { runId: number } & (
  | { type: 'preview'; file: File; delimiter: Delimiter }
  | { type: 'start'; file: File; range: Range; receipts: Receipt[]; mapping?: Mapping }
  | ({ type: 'page'; requestId: number } & Page)
);
export type WorkerReply = { runId: number } & (
  | { type: 'preview'; headers: string[] }
  | { type: 'ready'; counts: Counts; slice: Slice; parseMs: number; matchMs: number }
  | { type: 'page'; requestId: number; slice: Slice }
  | { type: 'error'; code: ErrorCode; record?: number }
);

// Never send the complete report, tenant data or provider metadata to the worker.
export function projectReceipts(
  events: readonly (Receipt & { kind: string; method: string })[],
): Receipt[] {
  return events
    .filter((event) => event.kind === 'RECEIPT' && event.method === 'BANK_TRANSFER')
    .map(({ paymentId, invoiceId, invoiceNumber, occurredOn, amount, currency, hasReversal }) => ({
      paymentId,
      invoiceId,
      invoiceNumber,
      occurredOn,
      amount,
      currency,
      hasReversal,
    }));
}
