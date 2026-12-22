import { describe, expect, it, vi } from 'vitest';
import type { Mapping } from './protocol';
import { parseStatement, readHeaders, readStatement } from './parse';

const header = 'transaction_id,booked_on,reference,amount,currency';
const row = '001,2024-02-29,INV-α-001,0.01,EUR';

function expectFailure(run: () => unknown, code: string, record: number) {
  try {
    run();
  } catch (error) {
    expect(error).toMatchObject({ code, record, message: code });
    return;
  }
  expect.fail('Accepted an invalid statement');
}

describe('statement parsing', () => {
  it('keeps literal IDs, custom prefixes, escaped quotes and embedded separators', () => {
    const csv =
      '\uFEFF' +
      header +
      '\r\n' +
      row +
      '\r\n' +
      '"2","0001-01-01","2026, ""été""",-9999999999999.99,USD\r\n';
    expect(parseStatement(csv)).toEqual([
      {
        record: 2,
        transactionId: '001',
        bookedOn: '2024-02-29',
        reference: 'INV-α-001',
        amount: '0.01',
        currency: 'EUR',
      },
      {
        record: 3,
        transactionId: '2',
        bookedOn: '0001-01-01',
        reference: '2026, "été"',
        amount: '-9999999999999.99',
        currency: 'USD',
      },
    ]);
  });

  it.each([
    ['', 'EMPTY', 1],
    [header + '\n', 'EMPTY', 2],
    [header.replace('amount', 'reference'), 'HEADER', 1],
    ['booked_on,transaction_id,reference,amount,currency', 'HEADER', 1],
    [header + ',other', 'HEADER', 1],
    [header.slice(0, -9), 'HEADER', 1],
    [header + '\n' + row + ',more', 'COLUMNS', 2],
    [header + '\n' + row.slice(0, -4), 'COLUMNS', 2],
    [header + '\n' + row + '\n\n', 'COLUMNS', 3],
    [header + '\n' + row + '\n"broken', 'CSV', 3],
    [header + '\n' + row.replace('001', 'x"z'), 'CSV', 2],
    [header + '\n' + row.replace('001', '"T1"\0trailing'), 'CSV', 2],
    [header + '\n' + row.replace('001', 'T\0x'), 'CSV', 2],
    [header + '\n' + row.replace('INV-α-001', '"ab\0c"'), 'CSV', 2],
    [header.replace('currency', '"currency"\0trailing') + '\n' + row, 'CSV', 1],
    [header + '\n' + 'x'.repeat(4097), 'RECORD_SIZE', 2],
    [header + '\n' + ','.repeat(100_000), 'COLUMNS', 2],
  ])('reports only the failure code and logical record (#%#)', (csv, code, record) => {
    expectFailure(() => parseStatement(csv), code, record);
  });

  it.each([
    ['001', '', 'ID'],
    ['001', ' ', 'ID'],
    ['001', '0'.repeat(129), 'ID'],
    ['001', ' 01', 'ID'],
    ['2024-02-29', '2026-02-29', 'DATE'],
    ['2024-02-29', '2024-4-30', 'DATE'],
    ['2024-02-29', '2024-04-31', 'DATE'],
    ['2024-02-29', '0000-01-01', 'DATE'],
    ['2024-02-29', '2024-13-01', 'DATE'],
    ['INV-α-001', 'A'.repeat(51), 'REFERENCE'],
    ['INV-α-001', '', 'REFERENCE'],
    ['INV-α-001', 'xyz ', 'REFERENCE'],
    ['EUR', 'eur', 'CURRENCY'],
    ['EUR', 'EU', 'CURRENCY'],
    ['EUR', 'ÆBC', 'CURRENCY'],
    ...[
      '',
      '0',
      '0.00',
      '-0.00',
      '00.01',
      '01.23',
      '1e2',
      '1.999',
      '10000000000000.00',
      '+1.00',
      '.01',
      '"1,00"',
      '1.00 ',
    ].map((value) => ['0.01', value, 'AMOUNT']),
  ])('rejects invalid %s replacements (#%#)', (field, invalid, code) => {
    const csv = [header, row, row.replace(field, invalid), '"broken'].join('\n');
    expectFailure(() => parseStatement(csv), code, 3);
  });

  it('counts logical records after multiline quoted fields and never leaks parser details', () => {
    const secret = 'private-marker';
    const csv = [header, row.replace('001', '"abc\n123"'), secret + '"'].join('\n');
    expectFailure(() => parseStatement(csv), 'CSV', 3);
    expect(() => parseStatement(csv)).not.toThrow(secret);
  });

  it('accepts 10,000 data rows and rejects the next one without returning a prefix', () => {
    const valid = header + ('\n' + row).repeat(10_000);
    expect(parseStatement(valid)).toHaveLength(10_000);
    expectFailure(() => parseStatement(valid + '\n' + row), 'ROW_LIMIT', 10_002);
  });

  it('rejects a file over 5 MiB before attempting to read it', async () => {
    const arrayBuffer = vi.fn();
    await expect(readStatement({ size: 5 * 1024 * 1024 + 1, arrayBuffer })).rejects.toMatchObject({
      code: 'FILE_SIZE',
    });
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it('strictly decodes UTF-8, including a bad sequence after a valid prefix', async () => {
    const bytes = new TextEncoder().encode(header + '\n' + row);
    const broken = Uint8Array.from([...bytes, 0xc3]);
    await expect(
      readStatement({ size: broken.length, arrayBuffer: () => Promise.resolve(broken.buffer) }),
    ).rejects.toMatchObject({ code: 'ENCODING', record: 2 });
  });

  it('reports malformed UTF-8 in an ignored field at the correct logical record', async () => {
    const prefix = new TextEncoder().encode(
      header + ',memo\r\n' + row + ',"😀\nline"\r\n' + row + ',',
    );
    const bytes = Uint8Array.from([...prefix, 0xff]);
    const mapping: Mapping = {
      delimiter: ',',
      columns: { transaction_id: 0, booked_on: 1, reference: 2, amount: 3, currency: 4 },
    };
    await expect(
      readStatement(
        { size: bytes.length, arrayBuffer: () => Promise.resolve(bytes.buffer) },
        mapping,
      ),
    ).rejects.toMatchObject({ code: 'ENCODING', record: 3 });
  });

  it('keeps a genuine Unicode replacement character distinct from a decoder error', async () => {
    const reference = 'INV-\uFFFD';
    const bytes = Uint8Array.from(
      new TextEncoder().encode(header + '\n' + row.replace('INV-α-001', reference)),
    );
    await expect(
      readStatement({ size: bytes.length, arrayBuffer: () => Promise.resolve(bytes.buffer) }),
    ).resolves.toMatchObject([{ reference }]);
  });

  it('rejects a short read even when the returned prefix is a complete CSV record', async () => {
    const bytes = new TextEncoder().encode(header + '\n' + row);
    const size = new TextEncoder().encode(header + '\n' + row + '\n' + row).byteLength;
    await expect(
      readStatement({ size, arrayBuffer: () => Promise.resolve(bytes.buffer) }),
    ).rejects.toMatchObject({
      code: 'READ',
    });
  });

  it('suppresses a read failure containing a file name', async () => {
    const arrayBuffer = () => Promise.reject(new Error('private.csv'));
    await expect(readStatement({ size: 42, arrayBuffer })).rejects.toMatchObject({
      code: 'READ',
      message: 'READ',
    });
  });
});

describe('explicit column assignment', () => {
  const heading = 'id;price;date;"invoice;number";code;ignore';
  const value = '0007;0.01;2024-02-29;"A;B";EUR;';
  const csv = heading + '\n' + value;
  const columns = { transaction_id: 0, booked_on: 2, reference: 3, amount: 1, currency: 4 };
  const mapping: Mapping = { delimiter: ';', columns };
  function file(text: string) {
    const data = Uint8Array.from(new TextEncoder().encode(text));
    return {
      size: data.length,
      arrayBuffer: () => Promise.resolve(data.buffer),
      slice: (start: number, end: number) => ({
        arrayBuffer: () => Promise.resolve(data.slice(start, end).buffer),
      }),
    };
  }

  it('rejects a NUL after a closing quote in an ignored field', async () => {
    await expect(readStatement(file(csv + '"test"\0malformed'), mapping)).rejects.toMatchObject({
      code: 'CSV',
      record: 2,
    });
  });

  it('rejects a NUL in a heading before preview or comparison', async () => {
    const input = file(csv.replace('ignore', '"ignore"\0title'));
    await expect(readHeaders(input, ';')).rejects.toMatchObject({ code: 'CSV', record: 1 });
    await expect(readStatement(input, mapping)).rejects.toMatchObject({ code: 'CSV', record: 1 });
  });

  it('previews only the header and rejects a malformed body at confirmation', async () => {
    const input = file('\uFEFF' + heading + '\r\n"bad');
    await expect(readHeaders(input, ';')).resolves.toEqual([
      'id',
      'price',
      'date',
      'invoice;number',
      'code',
      'ignore',
    ]);
    await expect(readStatement(input, mapping)).rejects.toMatchObject({ code: 'CSV', record: 2 });
  });

  it('requires explicit assignment for alternate files and ignores only unassigned columns', async () => {
    const text = csv + '"x;""y""\nz"';
    await expect(readStatement(file(text), mapping)).resolves.toEqual([
      {
        record: 2,
        transactionId: '0007',
        bookedOn: '2024-02-29',
        reference: 'A;B',
        amount: '0.01',
        currency: 'EUR',
      },
    ]);
    expect(() => parseStatement(text)).toThrow();
    expectFailure(() => parseStatement(csv + ';extra', mapping), 'COLUMNS', 2);
    expectFailure(() => parseStatement(csv.slice(0, -1), mapping), 'COLUMNS', 2);
    expectFailure(() => parseStatement(csv.replace('0.01', '0,01'), mapping), 'AMOUNT', 2);
    expectFailure(
      () => parseStatement(csv.replace('2024-02-29', '29.02.2024'), mapping),
      'DATE',
      2,
    );
  });

  it('can explicitly reorder a comma-separated file while preserving the strict default', () => {
    const text = 'price,day,transaction,invoice,code\n0.01,2024-02-29,001,INV-α-001,EUR';
    const layout: Mapping = {
      delimiter: ',',
      columns: { amount: 0, booked_on: 1, transaction_id: 2, reference: 3, currency: 4 },
    };
    expect(parseStatement(text, layout)).toEqual(parseStatement(header + '\n' + row));
    expectFailure(() => parseStatement(text), 'HEADER', 1);
  });

  it.each([
    'id;id;date;invoice;code',
    'id;price;date;invoice;',
    'id;price;date;invoice',
    'id;price;date;invoice;code;   ',
  ])('rejects invalid headings (#%#)', async (text) => {
    await expect(readHeaders(file(text), ';')).rejects.toMatchObject({ code: 'HEADER', record: 1 });
    expectFailure(() => parseStatement(text, mapping), 'HEADER', 1);
  });

  it.each([undefined, 1, 6, -1, 1.5])(
    'rejects absent, reused or out-of-bounds assignments (#%#)',
    (index) => {
      const bad = { ...mapping, columns: { ...columns, currency: index } } as Mapping;
      expectFailure(() => parseStatement(csv, bad), 'MAPPING', 1);
    },
  );

  it('permits at most 32 columns, including ignored columns', async () => {
    const headings = Array.from({ length: 32 }, (_, i) => 'c' + i).join(';');
    await expect(readHeaders(file(headings), ';')).resolves.toHaveLength(32);
    expect(parseStatement(headings + '\n' + value + ';'.repeat(26), mapping)).toHaveLength(1);
    await expect(readHeaders(file(headings + ';excess'), ';')).rejects.toMatchObject({
      code: 'HEADER',
      record: 1,
    });
    expectFailure(
      () => parseStatement(headings + ';excess\n' + value + ';'.repeat(27), mapping),
      'HEADER',
      1,
    );
  });

  it('counts Unicode code points, quotes and delimiters at both record boundaries', () => {
    const ignored = '"' + '😀'.repeat(4096 - value.length - 4) + '"""';
    expect(parseStatement(csv + ignored + '\r\n', mapping)).toHaveLength(1);
    expectFailure(
      () => parseStatement(csv + ignored.replace('"', '"x'), mapping),
      'RECORD_SIZE',
      2,
    );
    expectFailure(() => parseStatement(csv + 'x'.repeat(20_000), mapping), 'RECORD_SIZE', 2);
  });

  it('accepts exactly 5 MiB and rejects one more byte', async () => {
    const line = value.padEnd(4095, 'x') + '\n';
    const exact = heading + '\n' + line.repeat(1279) + value.padEnd(4096 - heading.length - 1, 'x');
    expect(exact).toHaveLength(5 * 1024 * 1024);
    await expect(readStatement(file(exact), mapping)).resolves.toHaveLength(1280);
    await expect(readHeaders(file(exact + 'x'), ';')).rejects.toMatchObject({ code: 'FILE_SIZE' });
  });
});
