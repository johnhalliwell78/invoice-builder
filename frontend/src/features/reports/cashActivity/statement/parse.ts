import { CsvError, parse } from 'csv-parse/browser/esm/sync';
import {
  fields,
  MAX_BYTES,
  MAX_ROWS,
  type BankRow,
  type ErrorCode,
  type Mapping,
  type Delimiter,
} from './protocol';

const MAX_RECORD = 4096;
type Input = Pick<File, 'size' | 'arrayBuffer'>;

// Only these codes and logical positions may cross the worker boundary.
export class StatementError extends Error {
  readonly code: ErrorCode;
  readonly record?: number;

  constructor(code: ErrorCode, record?: number) {
    super(code);
    this.code = code;
    this.record = record;
  }
}

async function readBytes(file: Pick<Input, 'arrayBuffer'>) {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new StatementError('READ');
  }
}

export async function readStatement(file: Input, mapping?: Mapping) {
  if (file.size > MAX_BYTES) throw new StatementError('FILE_SIZE');
  const bytes = await readBytes(file);
  // A short read could hide a competing row and make a match look unique.
  if (bytes.byteLength !== file.size) throw new StatementError('READ');
  return tokenize(bytes, mapping).rows;
}

interface PreviewFile {
  size: number;
  slice(start: number, end: number): Pick<Blob, 'arrayBuffer'>;
}

export async function readHeaders(file: PreviewFile, delimiter: Delimiter) {
  if (file.size > MAX_BYTES) throw new StatementError('FILE_SIZE');
  // Four UTF-8 bytes per character, optional BOM and a CRLF terminator.
  const bytes = await readBytes(file.slice(0, 4 * MAX_RECORD + 5));
  return tokenize(bytes, { preview: true, delimiter }).headers;
}

function validDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function bankRow(record: number, values: string[]): BankRow {
  const [transactionId, bookedOn, reference, amount, currency] = values;
  if (!transactionId || transactionId.trim() !== transactionId || [...transactionId].length > 128)
    throw new StatementError('ID', record);
  if (!validDay(bookedOn)) throw new StatementError('DATE', record);
  if (!reference || reference.trim() !== reference || [...reference].length > 50)
    throw new StatementError('REFERENCE', record);
  if (!/^-?(?:0|[1-9]\d{0,12})\.\d{2}$/.test(amount) || amount === '0.00' || amount === '-0.00')
    throw new StatementError('AMOUNT', record);
  if (!/^[A-Z]{3}$/.test(currency)) throw new StatementError('CURRENCY', record);
  return { record, transactionId, bookedOn, reference, amount, currency };
}

export function parseStatement(text: string, mapping?: Mapping): BankRow[] {
  if (text.length > MAX_BYTES) throw new StatementError('FILE_SIZE');
  return tokenize(new TextEncoder().encode(text), mapping).rows;
}

type Layout = Mapping | { preview: true; delimiter: Delimiter };

function validateHeaders(headers: string[], layout?: Layout) {
  if (!layout) {
    if (fields.some((field, i) => field !== headers[i])) throw new StatementError('HEADER', 1);
    return;
  }
  if (
    headers.length < fields.length ||
    headers.some((h) => !h || h.trim() !== h) ||
    new Set(headers).size !== headers.length
  )
    throw new StatementError('HEADER', 1);
  if ('preview' in layout) return;
  const indices = fields.map((field) => layout.columns?.[field]);
  if (
    indices.some((index) => !Number.isInteger(index) || index < 0 || index >= headers.length) ||
    new Set(indices).size !== fields.length
  )
    throw new StatementError('MAPPING', 1);
  return indices;
}

function tokenize(bytes: Uint8Array, layout?: Layout) {
  if (bytes.length > MAX_BYTES) throw new StatementError('FILE_SIZE');
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const data = bom ? bytes.subarray(3) : bytes;
  const preview = layout && 'preview' in layout;
  const delimiter = layout ? layout.delimiter : ',';
  if (delimiter !== ',' && delimiter !== ';') throw new StatementError('MAPPING', 1);
  const rows: BankRow[] = [];
  let headers: string[] = [];
  let indices: number[] | undefined;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let offset = 0;
  let record = 1;
  let width = 0;
  let maxColumns = layout ? 32 : fields.length;
  try {
    parse(data, {
      delimiter,
      ...(preview ? { to: 1 } : {}),
      record_delimiter: ['\r\n', '\n'],
      // Limit the tokenizer's buffer first, then enforce the exact Unicode limit
      // including separators and escaped quotes, excluding the record terminator.
      max_record_size: 4 * MAX_RECORD,
      cast(value, context) {
        // The tokenizer decodes malformed data with replacement characters.
        // Check the original bytes, including ignored fields, while the logical
        // record number is still known. Field boundaries are ASCII delimiters.
        const raw = data.subarray(offset, context.bytes);
        // A NUL after a closing quote can mask invalid CSV syntax.
        if (raw.includes(0)) throw new StatementError('CSV', record);
        try {
          decoder.decode(raw);
        } catch {
          throw new StatementError('ENCODING', record);
        }
        offset = context.bytes;
        if (context.index >= maxColumns)
          throw new StatementError(record === 1 ? 'HEADER' : 'COLUMNS', record);
        if (/\r(?!\n)/.test(value)) throw new StatementError('CSV', record);
        if (context.index) width++; // delimiter
        if (context.quoting) width += 2;
        for (const character of value) width += character === '"' ? 2 : 1;
        if (width > MAX_RECORD) throw new StatementError('RECORD_SIZE', record);
        return value;
      },
      on_record(values) {
        width = 0;
        if (record === 1) {
          indices = validateHeaders(values, layout);
          headers = values;
          maxColumns = headers.length;
        } else {
          if (record > MAX_ROWS + 1) throw new StatementError('ROW_LIMIT', record);
          rows.push(bankRow(record, indices ? indices.map((i) => values[i]) : values));
        }
        record++;
        return null;
      },
    });
  } catch (error) {
    if (error instanceof StatementError) throw error;
    if (error instanceof CsvError) {
      if (error.code === 'CSV_MAX_RECORD_SIZE') throw new StatementError('RECORD_SIZE', record);
      if (error.code === 'CSV_RECORD_INCONSISTENT_FIELDS_LENGTH')
        throw new StatementError('COLUMNS', record);
    }
    throw new StatementError('CSV', record);
  }
  if (!headers.length || (!preview && !rows.length)) throw new StatementError('EMPTY', record);
  return { headers, rows };
}
