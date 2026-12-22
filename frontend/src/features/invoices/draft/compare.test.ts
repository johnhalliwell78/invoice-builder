import { describe, expect, it } from 'vitest';
import { draft } from '@/test/drafts';
import { fromInvoice } from './values';
import { compare, equivalent, resolve, type Choices } from './compare';

const base = fromInvoice(draft());
const item = base.lineItems[0];

describe('three-way comparison of editable values', () => {
  it('combines independent groups and preserves the corrected €142.80 line set', () => {
    const local = { ...base, notes: 'Mine' };
    const latest = { ...base, terms: 'Pay in 10 days', lineItems: [{ ...item, unitPrice: '60' }] };
    const result = compare(base, local, latest);
    expect(result).toEqual({ financial: 'latest', notes: 'mine', terms: 'latest', template: 'same' });
    expect(resolve(result, local, latest, {})).toEqual({ ...latest, notes: 'Mine' });
  });

  it('blocks each divergent text group until the user explicitly picks a side', () => {
    const local = { ...base, notes: 'First', terms: 'Tomorrow', template: 'modern' as const };
    const latest = { ...base, notes: 'Second', terms: 'Today' };
    const diff = compare(base, local, latest);
    expect(diff).toEqual({ financial: 'same', notes: 'conflict', terms: 'conflict', template: 'mine' });
    expect(resolve(diff, local, latest, { notes: 'mine' })).toBeNull();
    const chosen: Choices = { notes: 'mine', terms: 'latest', template: 'latest' };
    expect(resolve(diff, local, latest, chosen)).toEqual({ ...latest, notes: 'First' });
  });

  it('ignores optional blanks, decimal spelling, trimmed descriptions, IDs and derived fields', () => {
    const a = { ...base, discountAmount: '', lineItems: [
      { ...item, id: 'a', description: '   Fee ', quantity: '.5', unitPrice: '-0001.00', taxRate: '', discountPercent: undefined },
      { ...item, id: 'b', quantity: '1', unitPrice: '-0.00' },
    ] };
    const b = { ...base, notes: undefined, terms: undefined, lineItems: [
      { ...item, id: 'b', description: 'Fee', quantity: '0.500', unitPrice: '-1', taxRate: '0', discountPercent: '0.00', amount: '0.31' },
      { ...item, id: 'a', quantity: '1.00', unitPrice: '0' },
    ] };
    expect(equivalent(a, b)).toBe(true);
    expect(equivalent(a, { ...b, lineItems: b.lineItems.map(l => ({ ...l, quantity: '' })) })).toBe(false);
    expect(equivalent(base, { ...base, notes: ' ' })).toBe(false);
  });

  it('does not merge rows by position, even with duplicate descriptions and equal totals', () => {
    const rows = [item, { ...item, unitPrice: '10' }];
    const original = { ...base, lineItems: rows };
    const local = { ...original, lineItems: [...rows].reverse() };
    const latest = { ...original, lineItems: rows.map(row => ({ ...row, description: 'Consulting' })) };
    const diff = compare(original, local, latest);
    expect(diff.financial).toBe('conflict');
    expect(resolve(diff, local, latest, {})).toBeNull();
    expect(resolve(diff, local, latest, { financial: 'mine' })).toEqual(local);
    expect(resolve(diff, local, latest, { financial: 'latest' })).toEqual(latest);
  });

  it.each([
    { currency: 'USD' }, { customerId: 'b' }, { issueDate: '2026-06-30' },
    { dueDate: '2026-08-01' }, { discountAmount: '0.01' },
    ...['quantity', 'unitPrice', 'taxRate', 'discountPercent'].map(field => ({
      lineItems: [{ ...item, [field]: '.01' }],
    })),
  ])('treats a financial change as indivisible, including %j', change => {
    const local = { ...base, ...change };
    const latest = { ...base, lineItems: [{ ...item, description: 'New scope' }] };
    const diff = compare(base, local, latest);
    expect(diff.financial).toBe('conflict');
    expect(resolve(diff, local, latest, { financial: 'latest' })).toEqual(latest);
  });

  it('distinguishes large integer strings without losing precision', () => {
    expect(equivalent({ ...base, discountAmount: '9007199254740993' },
      { ...base, discountAmount: '9007199254740992' })).toBe(false);
  });
});
