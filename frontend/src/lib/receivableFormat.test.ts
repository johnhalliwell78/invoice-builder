import { expect, it } from 'vitest';
import { addDaysIso, formatDate } from './format';
import { formatReceivable } from './receivableFormat';

it('keeps the UTC calendar date and leaves instants in local time', () => {
  expect(formatDate('2026-12-18', 'en-US')).toBe('Dec 18, 2026');
  const instant = '2026-12-18T02:00:00Z';
  expect(formatDate(instant, 'en-US')).toBe(
    new Date(instant).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }),
  );
  expect(addDaysIso('2026-03-08', 1)).toBe('2026-03-09');
});

it('preserves exact cents beyond the single-invoice width in every locale', () => {
  expect(formatReceivable('99999999999999.99', 'USD', 'en-US')).toBe('$99,999,999,999,999.99');
  expect(formatReceivable('123456789012345678901.04', 'EUR', 'de')).toBe(
    '123.456.789.012.345.678.901,04\u00a0€',
  );
  expect(formatReceivable('1234.50', 'EUR', 'fr')).toBe('1\u202f234,50\u00a0€');
});

it('keeps two ledger digits and names unknown currencies', () => {
  expect(formatReceivable('10.00', 'JPY', 'en')).toBe('¥10.00');
  expect(formatReceivable('10.01', 'ZZZ', 'en')).toContain('ZZZ');
  expect(formatReceivable('10.01', '1?!', 'de')).toBe('10,01 1?!');
});
