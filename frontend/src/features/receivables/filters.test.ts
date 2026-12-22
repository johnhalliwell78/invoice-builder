import { expect, it } from 'vitest';
import { defaults } from '@/test/receivables';
import { readFilters, writeFilters } from './filters';

it.each([
  'currency=1?!&sort=ascending&bucket=PAID&customerId=user&page=-1&size=100',
  'currency=EUR&currency=USD&customerId=not-a-uuid&page=10001&size=25.0&name=private',
  'page=1.5&sort=desc&bucket=__proto__',
  'page=1e3&size=0&customerId=00000000-0000-4000-8000-000000000101X',
])('normalizes unsupported and ambiguous params %s', (query) => {
  const filters = readFilters(new URLSearchParams(query));
  expect(filters).toEqual(defaults);
  expect(writeFilters(filters).toString()).toBe('');
});

it('retains valid filters but never carries a name, email or other URL data forward', () => {
  const id = '00000000-0000-4000-8000-000000000101';
  const query = `currency=EUR&customerId=${id}&bucket=D31_60&sort=NEWEST&page=10000&size=50`;
  const filters = readFilters(new URLSearchParams(query + '&name=private&token=abc'));
  expect(filters).toEqual({
    currency: 'EUR',
    customerId: id,
    bucket: 'D31_60',
    sort: 'NEWEST',
    page: 10000,
    size: 50,
  });
  expect(writeFilters(filters).toString()).toBe(query);
});
