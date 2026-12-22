import { afterEach, expect, it, vi } from 'vitest';
import axios from 'axios';
import { api } from './client';
import { getInvoice, getPublicInvoice, listInvoices, listPayments, listReversals, previewTotals, updateInvoice } from './invoices';

afterEach(() => vi.restoreAllMocks());

it('fails closed on missing, numeric or over-precise balances, including a broken list row', async () => {
  const broken = { amountPaid: 0, total: 10, amountDue: 0, creditedAmount: '0.00', overpayment: '0.00' };
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce({ data: { data: broken } })
    .mockResolvedValueOnce({ data: { data: { content: [{ ...broken, amountDue: '0.001' }] } } });
  vi.spyOn(axios, 'get').mockResolvedValue({ data: { data: {} } });
  await expect(getInvoice('1')).rejects.toThrow();
  await expect(listInvoices({})).rejects.toThrow();
  await expect(getPublicInvoice('token')).rejects.toThrow();
});

it('preserves other fields and rejects malformed server preview totals', async () => {
  const row = { draftRevision: '0', id: '1', total: '20', amountPaid: '0', amountDue: '0.00', creditedAmount: '20.00', overpayment: '0.00' };
  vi.spyOn(api, 'get').mockResolvedValueOnce({ data: { data: row } });
  await expect(getInvoice('1')).resolves.toEqual(row);
  vi.spyOn(api, 'post').mockResolvedValueOnce({ data: { data: { total: 0.12 } } });
  await expect(previewTotals({ lineItems: [] }, new AbortController().signal)).rejects.toThrow();
});

it('accepts a discount line with signed subtotal and tax but forbids a negative total', async () => {
  const preview = { subtotal: '-1.00', taxTotal: '-0.10', discountAmount: '0.00', total: '0.00' };
  vi.spyOn(api, 'post')
    .mockResolvedValueOnce({ data: { data: preview } })
    .mockResolvedValueOnce({ data: { data: { ...preview, total: '-0.01' } } });
  const signal = new AbortController().signal;
  await expect(previewTotals({ lineItems: [] }, signal)).resolves.toEqual(preview);
  await expect(previewTotals({ lineItems: [] }, signal)).rejects.toThrow();
});

it('rejects amounts outside NUMERIC(15,2) before display or payment', async () => {
  const row = { amountPaid: 0, total: 0, amountDue: '9999999999999999.01', creditedAmount: '0.00', overpayment: '0.00' };
  vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: { data: row } });
  await expect(getPublicInvoice('token')).rejects.toThrow();
});

it('keeps numeric legacy money and quantity fields consistent with the client model', async () => {
  const row = {
    draftRevision: '0', amountDue: '99.99', creditedAmount: '0.00', overpayment: '0.00',
    amountPaid: 0.01, total: 100, subtotal: 100, taxTotal: 0, discountAmount: 0,
    lineItems: [{ quantity: 0.001, unitPrice: 100000, taxRate: 0, discountPercent: 0, amount: 100 }],
  };
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce({ data: { data: { content: [row] } } })
    .mockResolvedValueOnce({ data: { data: row } });
  vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: { data: row } });
  const list = await listInvoices({});
  const detail = await getInvoice('id');
  const recipient = await getPublicInvoice('token');
  for (const item of [list.content[0], detail, recipient]) {
    expect(item.amountPaid).toBe('0.01');
    expect(item.total).toBe('100');
  }
  for (const item of [detail, recipient]) {
    expect(item.lineItems[0]).toMatchObject({ quantity: '0.001', unitPrice: '100000' });
  }
});

it('normalizes ledger entries and rejects fractional cents before refund arithmetic', async () => {
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce({ data: { data: [{ amount: 0.01 }] } })
    .mockResolvedValueOnce({ data: { data: [{ amount: '0.003' }] } });
  await expect(listPayments('id')).resolves.toEqual([{ amount: '0.01' }]);
  await expect(listReversals('id')).rejects.toThrow();
});

it.each([undefined, null, 0, '01', '+1', '-1', '1.0', '0,0', '9223372036854775808'])(
  'blocks editing a malformed draft revision %s', async (draftRevision) => {
    const row = { draftRevision, total: 10, amountPaid: 0, amountDue: '10.00', creditedAmount: '0.00', overpayment: '0.00' };
    vi.spyOn(api, 'get').mockResolvedValueOnce({ data: { data: row } });
    await expect(getInvoice('1')).rejects.toThrow();
  },
);

it('sends the captured revision exactly, including above the safe integer limit', async () => {
  const row = { id: 'i1', draftRevision: '9007199254740994', total: '0', amountPaid: 0, amountDue: '0.00',
    creditedAmount: '0.00', overpayment: '0.00' };
  const put = vi.spyOn(api, 'put').mockResolvedValue({ data: { data: row } });
  const values = { customerId: 'cust', currency: 'EUR', issueDate: '2026-01-01', dueDate: '2026-02-01', lineItems: [] };
  await updateInvoice('i1', '9007199254740993', values);
  expect(put).toHaveBeenCalledWith('/api/v1/invoices/i1', values, {
    timeout: 30_000, headers: { 'X-Draft-Revision': '9007199254740993' },
  });
});

it.each(['taxRate', 'discountPercent', 'notes', 'terms'])(
  'never invents a replacement for an omitted private draft field %s', async field => {
    const { draft } = await import('@/test/drafts');
    const data = draft('1');
    const row = { ...data.lineItems[0], amount: '100.00' };
    data.lineItems = [row];
    if (field in row) Reflect.deleteProperty(row, field);
    else Reflect.deleteProperty(data, field);
    vi.spyOn(api, 'get').mockResolvedValueOnce({ data: { data } });
    await expect(getInvoice('i1')).rejects.toThrow();
  },
);
